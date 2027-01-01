import { expect, test } from "bun:test";
import { completion, type Usage, validateKey } from "./provider";

const prompt = { system: "rules", input: "change", operation: "review", maxTokens: 1024 } as const;
for (const provider of ["anthropic", "openrouter"] as const) {
    const config = { provider, key: "secret-for-test-only", model: "claude-haiku-4-5" };
    test(`${provider} accounts for retries and tokens`, async () => {
        const usage: Usage[] = [];
        const complete = completion(
            config,
            async (row) => {
                usage.push(row);
            },
            async (_url, options) => {
                expect(options.body).not.toContain(config.key);
                if (!usage.length) return new Response("busy", { status: 429 });
                return Response.json(
                    provider === "anthropic"
                        ? {
                              content: [{ text: "{}" }],
                              usage: { input_tokens: 10, output_tokens: 2 },
                          }
                        : {
                              choices: [{ message: { content: "{}" } }],
                              usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.00002 },
                          },
                );
            },
        );
        expect(await complete(prompt)).toEqual({});
        expect(usage.map((row) => row.status)).toEqual(["rate_limited", "ok"]);
        expect(usage[1]).toMatchObject({ input: 10, output: 2, cost: 0.00002 });
    });
    test(`${provider} rejects malformed output and revoked keys without echoing secrets`, async () => {
        const complete = completion(
            config,
            async () => {},
            async () => Response.json({ error: config.key }),
        );
        await expect(complete(prompt)).rejects.toThrow("invalid_response");
        await expect(
            validateKey(config, async () => new Response(config.key, { status: 401 })),
        ).rejects.toThrow("key_rejected");
    });
}
test("complex requests meter the selected model while classification uses the default", async () => {
    const models: string[] = [];
    const sent: string[] = [];
    const complete = completion(
        {
            provider: "anthropic",
            key: "secret-for-test-only",
            model: "claude-haiku-4-5",
            complexModel: "strong",
        },
        async (usage, _op, model) => {
            models.push(model);
            expect(usage.cost === null).toBe(model === "strong");
        },
        async (_url, options) => {
            sent.push(JSON.parse(String(options.body)).model);
            return Response.json({
                content: [{ text: "{}" }],
                usage: { input_tokens: 5, output_tokens: 1 },
            });
        },
    );
    await complete(prompt);
    for (const operation of ["classify", "review", "verify"] as const)
        await complete({ ...prompt, complex: true, operation });
    expect(models).toEqual(["claude-haiku-4-5", "claude-haiku-4-5", "strong", "strong"]);
    expect(sent).toEqual(models);
});
test("stop before retrying if review access changes", async () => {
    let requests = 0;
    const complete = completion(
        { provider: "anthropic", model: "test", key: "secret-for-test-only" },
        async () => {},
        async () => {
            requests++;
            return new Response("busy", { status: 429 });
        },
        async () => {
            if (requests) throw Error("review_inactive");
        },
    );
    await expect(complete(prompt)).rejects.toThrow("review_inactive");
    expect(requests).toBe(1);
});

for (const provider of ["anthropic", "openrouter"] as const) {
    test(provider + " uses constrained JSON and falls back on unsupported schemas", async () => {
        const bodies: Record<string, unknown>[] = [];
        const complete = completion(
            { provider, model: "claude-haiku-4-5", key: "fixture" },
            async () => {},
            async (_url, opts) => {
                bodies.push(JSON.parse(String(opts.body)));
                if (bodies.length === 1) return new Response(null, { status: 400 });
                return Response.json(
                    provider === "anthropic"
                        ? {
                              content: [{ text: "{}" }],
                              usage: { input_tokens: 2, output_tokens: 1 },
                          }
                        : {
                              choices: [{ message: { content: "{}" } }],
                              usage: { prompt_tokens: 2, completion_tokens: 1 },
                          },
                );
            },
        );
        await complete({
            ...prompt,
            schema: {
                type: "object",
                properties: { value: { type: "string", maxLength: 300 } },
                required: ["value"],
                additionalProperties: false,
            },
        });
        expect(JSON.stringify(bodies[0])).toContain("json_schema");
        expect(JSON.stringify(bodies[0])).not.toContain("maxLength");
        expect(JSON.stringify(bodies[1])).not.toContain("json_schema");
    });
}
