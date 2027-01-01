import { type Complete, type Prompt, ProviderError } from "@casey/ai";
import { z } from "zod";

export type Progress = {
    results: Record<string, unknown>;
    diagnostics: string[];
    stopped?: string;
};
export type Checkpoint = { progress: Progress; save: () => Promise<void> };
export function memoryCheckpoint(): Checkpoint {
    return { progress: { results: {}, diagnostics: [] }, save: async () => {} };
}

export class StageFailure extends Error {}
export function stages(complete: Complete, { progress, save }: Checkpoint) {
    return async function stage<T>(
        batch: number,
        prompt: Prompt,
        schema: z.ZodType<T>,
        validate?: (result: T) => boolean,
    ): Promise<T> {
        const key = prompt.operation + "_" + batch;
        if (Object.hasOwn(progress.results, key)) return schema.parse(progress.results[key]);
        const prefix = key + "_";
        if (progress.stopped?.startsWith(prefix)) throw new StageFailure(progress.stopped);
        const errors = progress.diagnostics.filter((d) => d.startsWith(prefix));
        let reason = errors.at(-1) ?? prefix + "invalid_response";
        for (let attempt = errors.length; attempt < 2; attempt++) {
            let retry = true;
            try {
                const raw = await complete({
                    ...prompt,
                    schema: z.toJSONSchema(schema),
                    system: attempt
                        ? prompt.system +
                          "\nCorrect the previous format error (" +
                          reason +
                          "). Return only the required JSON object."
                        : prompt.system,
                });
                const parsed = schema.safeParse(raw);
                if (parsed.success && (!validate || validate(parsed.data))) {
                    progress.results[key] = parsed.data;
                    await save();
                    return parsed.data;
                }
                const issue = parsed.error?.issues[0];
                reason =
                    prefix + (issue ? [issue.code, ...issue.path].join("_") : "invalid_indices");
            } catch (error) {
                if (
                    !(error instanceof ProviderError) ||
                    error.code === "review_inactive" ||
                    error.code === "key_rejected"
                )
                    throw error;
                retry = error.code === "invalid_response";
                reason = prefix + error.code;
            }
            if (!retry) progress.stopped = reason;
            progress.diagnostics.push(reason);
            await save();
            if (!retry) throw new StageFailure(reason);
        }
        throw new StageFailure(reason);
    };
}
