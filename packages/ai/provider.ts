import { z } from "zod";
export const provider = z.enum(["anthropic", "openrouter"]);
const modelId = z
    .string()
    .trim()
    .regex(/^[\w./:-]{1,160}$/);
export const credential = z.object({
    provider,
    model: modelId,
    complexModel: modelId.optional(),
    key: z.string().trim().min(16).max(512).regex(/^\S+$/),
});
export type Credential = z.infer<typeof credential>;
export type Prompt = {
    system: string;
    input: string;
    maxTokens: number;
    complex?: boolean;
    schema?: Record<string, unknown>;
    operation: "classify" | "review" | "verify";
};
export type Usage = {
    input: number;
    output: number;
    cost: number | null;
    latency: number;
    status: string;
};
export type Complete = (prompt: Prompt) => Promise<unknown>;
export class ProviderError extends Error {
    constructor(
        public code: string,
        public retryable = false,
    ) {
        super(code);
    }
}

const count = z.number().int().nonnegative();
const anthropic = z.object({
    content: z.array(z.object({ text: z.string() })).min(1),
    usage: z.object({ input_tokens: count, output_tokens: count }),
});
const router = z.object({
    choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
    usage: z.object({
        prompt_tokens: count,
        completion_tokens: count,
        cost: z.number().nonnegative().optional(),
    }),
});
const origins = {
    anthropic: "https://api.anthropic.com/v1",
    openrouter: "https://openrouter.ai/api/v1",
};
type Http = (url: string, options: RequestInit) => Promise<Response>;

async function request(config: Credential, path: string, body: unknown, http: Http) {
    const headers: Record<string, string> =
        config.provider === "anthropic"
            ? { "x-api-key": config.key, "anthropic-version": "2023-06-01" }
            : { Authorization: `Bearer ${config.key}` };
    try {
        const result = await http(origins[config.provider] + path, {
            headers: { ...headers, "Content-Type": "application/json" },
            redirect: "error",
            method: body ? "POST" : "GET",
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(45000),
        });
        if (result.status === 401 || result.status === 403) throw new ProviderError("key_rejected");
        if (result.status === 429) throw new ProviderError("rate_limited", true);
        if (!result.ok) throw new ProviderError(`provider_${result.status}`, result.status >= 500);
        return (await result.json()) as unknown;
    } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw new ProviderError(
            error instanceof SyntaxError ? "invalid_response" : "connection_failed",
            !(error instanceof SyntaxError),
        );
    }
}
export async function validateKey(config: Credential, http: Http = fetch) {
    await request(
        config,
        config.provider === "anthropic" ? `/models/${encodeURIComponent(config.model)}` : "/key",
        null,
        http,
    );
}
// Keep constraints unsupported by provider grammars in local Zod validation.
function grammar(schema: Record<string, unknown>) {
    const local = new Set([
        "$schema",
        "minLength",
        "maxLength",
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
        "minItems",
        "maxItems",
    ]);
    return JSON.parse(JSON.stringify(schema, (key, value) => (local.has(key) ? undefined : value)));
}
function haikuCost(model: string, input: number, output: number) {
    return /^claude-haiku-4-5(-\d+)?$/.test(model) ? (input + 5 * output) / 1e6 : null;
}
export function completion(
    config: Credential,
    record: (usage: Usage, op: Prompt["operation"], model: string, id?: string) => Promise<void>,
    http: Http = fetch,
    beforeAttempt?: (
        op: Prompt["operation"],
        model: string,
        estimate: { tokens: number; cost: number | null },
    ) => Promise<void | string>,
): Complete {
    return async (prompt) => {
        const user = { role: "user", content: prompt.input };
        const model =
            prompt.complex && prompt.operation !== "classify" && config.complexModel
                ? config.complexModel
                : config.model;
        const shared = { model, max_tokens: prompt.maxTokens };
        const claude = config.provider === "anthropic";
        const schema = prompt.schema && grammar(prompt.schema);
        const structured = schema && (!claude || /^claude-(haiku|sonnet|opus)-4-[5-9]/.test(model));
        const body = claude
            ? { ...shared, system: prompt.system, messages: [user] }
            : {
                  ...shared,
                  messages: [{ role: "system", content: prompt.system }, user],
                  response_format: { type: "json_object" },
              };
        let fallback = false;
        for (let attempt = 0; attempt < 3; attempt++) {
            const payload =
                !structured || fallback
                    ? body
                    : claude
                      ? { ...body, output_config: { format: { type: "json_schema", schema } } }
                      : {
                            ...body,
                            response_format: {
                                type: "json_schema",
                                json_schema: { name: prompt.operation, strict: true, schema },
                            },
                        };
            // Conservative estimate for the next request, including schema and framing.
            const bytes = Buffer.byteLength(JSON.stringify(payload)) + 256;
            const id = await beforeAttempt?.(prompt.operation, model, {
                tokens: bytes + prompt.maxTokens,
                cost: claude ? haikuCost(model, bytes, prompt.maxTokens) : null,
            });
            const start = Date.now();
            const usage: Usage = { input: 0, output: 0, latency: 0, status: "ok", cost: null };
            let retry = false;
            try {
                const raw = await request(
                    config,
                    claude ? "/messages" : "/chat/completions",
                    payload,
                    http,
                );
                let text: string | undefined;
                if (claude) {
                    const response = anthropic.parse(raw);
                    text = response.content[0]?.text;
                    usage.input = response.usage.input_tokens;
                    usage.output = response.usage.output_tokens;
                    usage.cost = haikuCost(model, usage.input, usage.output);
                } else {
                    const response = router.parse(raw);
                    text = response.choices[0]?.message.content;
                    usage.input = response.usage.prompt_tokens;
                    usage.output = response.usage.completion_tokens;
                    usage.cost = response.usage.cost ?? null;
                }
                return JSON.parse(
                    (text ?? "").trim().replace(/^\x60{3}(json)?\s*|\x60{3}$/g, ""),
                ) as unknown;
            } catch (error) {
                const failure =
                    error instanceof ProviderError ? error : new ProviderError("invalid_response");
                usage.status = failure.code;
                if (attempt === 2) throw failure;
                if (
                    structured &&
                    !fallback &&
                    (failure.code === "provider_400" ||
                        (!claude && failure.code === "provider_404"))
                )
                    fallback = true;
                else if (!failure.retryable) throw failure;
                retry = true;
            } finally {
                usage.latency = Date.now() - start;
                await record(usage, prompt.operation, model, id || undefined);
            }
            if (retry) await Bun.sleep(500 * 2 ** attempt);
        }
        throw new ProviderError("provider_unavailable");
    };
}
