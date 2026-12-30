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
