import type { InstallationClient } from "@casey/github";
import type { Storage } from "@casey/storage";
import type { Target } from "./diff";
import { githubPublisher, publish } from "./publish";
import { type Revision, reviewRun } from "./run";

type Result = { status: "skipped" | "partial" | "published" | "superseded"; reason: string };
function moodGif(clean: boolean) {
    const url = clean ? process.env.CASEY_CELEBRATE_GIF : process.env.CASEY_FOCUS_GIF;
    return url && /^https:\/\/[\w./-]+\.gif$/.test(url) ? url : undefined;
}
export async function executeReview(
    storage: Storage,
    api: InstallationClient,
    target: Target,
    run: Revision,
    draft: boolean,
): Promise<Result> {
    const slug = process.env.GITHUB_APP_SLUG;
    if (!slug) throw new Error("GitHub App slug required");
    const link = new URL("/", process.env.STUDIO_ORIGIN || "http://localhost:3000");
    link.searchParams.set("repo", String(run.repositoryId));
    link.searchParams.set("run", run.id);
    const active = async (currentDraft = draft) =>
        Boolean(
            (
                await storage.pool.query(
                    `SELECT 1 FROM "ReviewSetting" s JOIN "ReviewRun" r USING ("repositoryId") JOIN "OutboxEvent" o ON r.id=o.id WHERE r.id=$1 AND s."installationId"=$2 AND r.status='running' AND o.attempts=$3 AND enabled AND (drafts OR NOT $4)`,
                    [run.id, run.installationId, run.attempts, currentDraft],
                )
            ).rowCount,
        );
    if (!(await active())) return { status: "skipped", reason: "reviews_disabled" };
    const { owner, repo } = target;
    const name = "Casey review";
    const checks = api.rest.checks;
    async function progress() {
        const runs = await api.paginate(checks.listForRef, {
            owner,
            repo,
            ref: run.head,
            check_name: name,
            filter: "all",
            per_page: 100,
        });
        const previous = runs.find(
            (row) =>
                row.external_id === run.id && String(row.app?.id) === process.env.GITHUB_APP_ID,
        );
        if (previous) return previous.id;
        const check = await checks.create({
            owner,
            repo,
            name,
            status: "in_progress",
            head_sha: run.head,
            details_url: link.href,
            external_id: run.id,
        });
        return check.data.id;
    }
    const checkId = await progress().catch(() => null);
    let result: Result = { status: "partial", reason: "analysis_failed" };
    try {
        const report = await reviewRun(storage, api, target, run, draft);
        if (report.status) result = report;
        else {
            const remote = githubPublisher(api, target, run, active);
            result = await publish(
                remote,
                report,
                slug,
                link.href,
                async (receipt) => {
                    await storage.pool.query('UPDATE "ReviewRun" SET receipt=$2 WHERE id=$1', [
                        run.id,
                        JSON.stringify(receipt),
                    ]);
                },
                report.gifs && !report.analysis.partial
                    ? moodGif(!report.analysis.findings.length)
                    : undefined,
            );
        }
    } catch (error) {
        const status = error instanceof Error && "status" in error ? error.status : null;
        if (
            (status === 403 && !/rate limit/i.test(String(error))) ||
            status === 404 ||
            status === 422
        )
            result = { status: "partial", reason: "github_write_unavailable" };
        else throw error;
    } finally {
        if (checkId)
            await checks
                .update({
                    owner,
                    repo,
                    check_run_id: checkId,
                    status: "completed",
                    conclusion: "neutral",
                    output: {
                        title: `Casey · ${result.status}`,
                        summary: result.reason.replaceAll("_", " "),
                    },
                })
                .catch(() => undefined);
    }
    return result;
}
