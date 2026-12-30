import type { GitHubProvider, InstallationService } from "@casey/github";
import type { Outcome, Work } from "@casey/queue";

export function deliveryWorker(
    installations: Pick<InstallationService, "reconcile">,
    provider: Pick<GitHubProvider, "snapshot" | "currentPullRequest">,
    review?: (work: Work, fullName: string, draft: boolean) => Promise<Outcome>,
) {
    return async function processDelivery(work: Work): Promise<Outcome> {
        if (!work.repositoryId) {
            await installations.reconcile(work.installationId);
            return { status: "skipped", reason: "installation_synced" };
        }
        const snapshot = await provider.snapshot(work.installationId);
        const repo = snapshot?.repositories.find((row) => row.id === work.repositoryId);
        if (!repo || snapshot?.installation.suspended_at)
            return { status: "skipped", reason: "access_revoked" };

        const pr = await provider.currentPullRequest(
            work.installationId,
            repo.full_name,
            work.number,
        );
        if (!pr || pr.repositoryId !== work.repositoryId)
            return { status: "skipped", reason: "access_revoked" };
        if (pr.state !== "open" || (pr.draft && !review))
            return { status: "skipped", reason: "not_reviewable" };
        if (pr.head !== work.head || pr.base !== work.base)
            return { status: "superseded", reason: "revision_changed" };

        if (review) return review(work, repo.full_name, Boolean(pr.draft));
        return { status: "skipped", reason: "review_engine_pending" };
    };
}
