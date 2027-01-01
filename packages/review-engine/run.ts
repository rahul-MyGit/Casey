import { createHash } from "node:crypto";
import { Billing, ProviderError } from "@casey/ai";
import type { InstallationClient } from "@casey/github";
import type { Storage } from "@casey/storage";
import { type Analysis, analyze, version } from "./analyze";
import type { Target } from "./diff";
import type { prepare } from "./policy";
import { prepareRun } from "./prepare";
import type { Progress } from "./stages";

export type Settings = {
    userId: string;
    confidence: number;
    drafts: boolean;
    gifs: boolean;
    enabled: boolean;
};
export type Report = {
    analysis: Analysis;
    coverage: ReturnType<typeof prepare>["coverage"];
    gifs: boolean;
};
export type Revision = {
    id: string;
    head: string;
    base: string;
    installationId: string;
    repositoryId: string | null;
    attempts: number;
};
export async function reviewRun(
    storage: Storage,
    client: InstallationClient,
    target: Target,
    run: Revision,
    draft: boolean,
) {
    const {
        rows: [row],
    } = await storage.pool.query<
        Settings & { checkpoint: string | null; analysis: string | null; coverage: string }
    >(
        `SELECT s.*,r.analysis,r.coverage,r.checkpoint FROM "ReviewSetting" s JOIN "ReviewRun" r USING ("repositoryId") WHERE r.id=$1 AND s."installationId"=$2 AND r.status='running' AND s.enabled`,
        [run.id, run.installationId],
    );
    if (!row || (draft && !row.drafts))
        return { status: "skipped", reason: "reviews_disabled" } as const;
    if (row.analysis)
        return {
            analysis: JSON.parse(row.analysis) as Analysis,
            coverage: JSON.parse(row.coverage) as Report["coverage"],
            gifs: row.gifs,
        };
    const input = await prepareRun(storage, client, target, run);
    const stale = { status: "superseded", reason: "revision_changed" } as const;
    if (!input) return stale;
    if (!input.chunks.length)
        return { status: "skipped", reason: "no_reviewable_changes" } as const;
    const scope = createHash("sha256")
        .update(
            JSON.stringify([
                version,
                run.head,
                run.base,
                row.userId,
                row.confidence,
                input.rules,
                input.chunks,
            ]),
        )
        .digest("hex");
    const state: { scope: string; progress: Progress } = row.checkpoint
        ? JSON.parse(row.checkpoint)
        : { scope, progress: { results: {}, diagnostics: [] } };
    if (state.scope !== scope)
        return { status: "partial", reason: "review_inputs_changed" } as const;
    const billing = new Billing(storage, row.userId);
    let saved = false;
    try {
        const analysis = await analyze(
            input,
            await billing.start(run.id, async () => {
                const active = await storage.pool.query(
                    `SELECT 1 FROM "ReviewSetting" s JOIN "ReviewRun" r USING ("repositoryId")
 JOIN "OutboxEvent" o ON r.id=o.id WHERE r.id=$1 AND s."installationId"=$2 AND r.status='running'
 AND o.attempts=$3 AND s.enabled AND (s.drafts OR NOT $4) AND s."userId"=$5 AND r.analysis IS NULL`,
                    [run.id, run.installationId, run.attempts, draft, row.userId],
                );
                if (!active.rowCount) throw new ProviderError("review_inactive");
            }),
            row.confidence,
            input.context,
            {
                progress: state.progress,
                save: async () => {
                    const saved = await storage.pool.query(
                        `UPDATE "ReviewRun" SET checkpoint=$2 WHERE id=$1 AND status='running' AND analysis IS NULL AND EXISTS(SELECT 1 FROM "OutboxEvent" WHERE id=$1 AND attempts=$3 AND status='processing')`,
                        [run.id, JSON.stringify(state), run.attempts],
                    );
                    if (!saved.rowCount) throw new ProviderError("review_inactive");
                },
            },
        );
        const result = await storage.pool.query(
            `WITH saved AS (UPDATE "ReviewRun" r SET analysis=$2,checkpoint=NULL WHERE id=$1 AND status='running' AND analysis IS NULL
 AND EXISTS (SELECT 1 FROM "OutboxEvent" WHERE id=$1 AND attempts=$4)
 AND EXISTS (SELECT 1 FROM "ReviewSetting" WHERE "repositoryId"=r."repositoryId" AND enabled AND "userId"=$3 AND "installationId"=$5) RETURNING id),
 released AS (DELETE FROM "Credit" WHERE $6 AND "runId" IN (SELECT id FROM saved) AND "userId"=$3 AND NOT settled),
 charged AS (UPDATE "Credit" SET settled=true WHERE NOT $6 AND "runId" IN (SELECT id FROM saved) AND "userId"=$3)
 SELECT id FROM saved`,
            [
                run.id,
                JSON.stringify(analysis),
                row.userId,
                run.attempts,
                run.installationId,
                Boolean(analysis.failure),
            ],
        );
        saved = Boolean(result.rowCount);
        if (!saved) return stale;
        return { analysis, coverage: input.coverage, gifs: row.gifs };
    } catch (error) {
        if (error instanceof ProviderError && !error.retryable)
            return { status: "skipped", reason: error.code } as const;
        throw error;
    } finally {
        if (!saved)
            await storage.pool.query(
                `DELETE FROM "Credit" WHERE "runId"=$1 AND "userId"=$2 AND NOT settled AND EXISTS (SELECT 1 FROM "OutboxEvent" WHERE id=$1 AND attempts=$3)`,
                [run.id, row.userId, run.attempts],
            );
    }
}
