import type { InstallationClient } from "@casey/github";
import type { Finding } from "./analyze";
import type { Target } from "./diff";
import type { Report, Revision } from "./run";

const marker = "<!-- casey:summary:v1 -->";
const tag = (issue: Finding) => `<!-- casey:${issue.fingerprint} -->`;
function safe(value: string) {
    return value
        .replace(/[\r\n]+/g, " ")
        .replaceAll("@", "@\u200b")
        .replace(/[<>[\]*_`~\\|]/g, (c) => `\\${c}`);
}
function comment(issue: Finding) {
    return [
        `**${issue.severity} · ${safe(issue.problem)}**`,
        `${safe(issue.evidence)} — ${safe(issue.consequence)}`,
        `**Suggested fix** ${safe(issue.fix)}`,
        tag(issue),
    ].join("\n\n");
}
export function summary(report: Report, link: string, fallback: Finding[], gif?: string) {
    const { analysis: a, coverage: c } = report;
    const counts = ["high", "medium", "low"].map(
        (level) => `${a.findings.filter((x) => x.severity === level).length} ${level}`,
    );
    return [
        marker,
        a.partial || a.score === null
            ? "## Casey · Incomplete review · Score withheld"
            : `## Casey · ${a.score}/100`,
        counts.join(" · "),
        safe(a.summary),
        `${c.reviewable} of ${c.total} files included · ${c.skipped.length} omissions`,
        c.warning,
        fallback.length > 30
            ? "Showing the first 30 fallback findings. See the full review below."
            : null,
        ...fallback
            .slice(0, 30)
            .map(
                (x) =>
                    "- " +
                    safe(x.path).slice(0, 200) +
                    " L" +
                    x.line +
                    " — " +
                    safe(x.problem).slice(0, 500) +
                    " → " +
                    safe(x.fix).slice(0, 500),
            ),
        `[View review and coverage](${link})`,
        gif ? `![Review complete](${gif})` : null,
    ]
        .filter(Boolean)
        .join("\n\n");
}
type Remote = { id: number; body?: string | null; user: { login: string } | null };
export type Receipt = { summary: number; threads: number[] };
export type Publisher = {
    current: () => Promise<boolean>;
    list: () => Promise<{ summaries: Remote[]; threads: Remote[] }>;
    post: (batch: Finding[]) => Promise<void>;
    write: (body: string, id?: number) => Promise<number>;
};
export function githubPublisher(
    api: InstallationClient,
    target: Target,
    run: Revision,
    active: (draft: boolean) => Promise<boolean>,
): Publisher {
    const { owner, repo, pull_number: issue_number } = target;
    return {
        async current() {
            const { data } = await api.rest.pulls.get(target);
            return (
                data.state === "open" &&
                data.head.sha === run.head &&
                data.base.sha === run.base &&
                String(data.base.repo.id) === run.repositoryId &&
                (await active(Boolean(data.draft)))
            );
        },
        async list() {
            const [summaries, threads] = await Promise.all([
                api.paginate(api.rest.issues.listComments, {
                    owner,
                    repo,
                    issue_number,
                    per_page: 100,
                }),
                api.paginate(api.rest.pulls.listReviewComments, { ...target, per_page: 100 }),
            ]);
            return { summaries, threads };
        },
        async post(batch) {
            await api.rest.pulls.createReview({
                ...target,
                event: "COMMENT",
                commit_id: run.head,
                comments: batch.map((x) => ({
                    path: x.path,
                    line: x.line,
                    side: "RIGHT",
                    body: comment(x),
                })),
            });
        },
        async write(body, id) {
            const response = id
                ? await api.rest.issues.updateComment({ owner, repo, comment_id: id, body })
                : await api.rest.issues.createComment({ owner, repo, issue_number, body });
            return response.data.id;
        },
    };
}
export async function publish(
    remote: Publisher,
    report: Report,
    slug: string,
    link: string,
    save: (receipt: Receipt) => Promise<void>,
    gif?: string,
) {
    const own = (row: Remote) => row.user?.login === `${slug}[bot]`;
    const stale = { status: "superseded", reason: "revision_changed" } as const;
    const listed = await remote.list();
    const previous = listed.summaries.find((row) => own(row) && row.body?.startsWith(marker));
    const matches = (x: Finding) =>
        listed.threads.find((row) => own(row) && row.body?.trimEnd().endsWith(tag(x)));
    const pending = report.analysis.findings.filter((x) => !matches(x));
    const fallback: Finding[] = [];
    for (let i = 0; i < pending.length; i += 10) {
        if (!(await remote.current())) return stale;
        const batch = pending.slice(i, i + 10);
        try {
            await remote.post(batch);
        } catch (error) {
            if (!(error instanceof Error && "status" in error && error.status === 422)) throw error;
            fallback.push(...batch);
        }
    }
    if (pending.length) listed.threads = (await remote.list()).threads;
    const body = summary(report, link, fallback, gif);
    if (!(await remote.current())) return stale;
    const id = previous?.body === body ? previous.id : await remote.write(body, previous?.id);
    const threads = report.analysis.findings.flatMap((x) => matches(x)?.id ?? []);
    await save({ summary: id, threads });
    if (fallback.length || threads.length < report.analysis.findings.length)
        return { status: "partial", reason: "inline_unavailable" } as const;
    return report.analysis.partial
        ? ({ status: "partial", reason: report.analysis.failure ?? "limited_coverage" } as const)
        : ({ status: "published", reason: "review_complete" } as const);
}
