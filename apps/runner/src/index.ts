import { credentials, GitHubProvider, InstallationService } from "@casey/github";
import { createTransport, OutboxService } from "@casey/queue";
import { prepareRun } from "@casey/review-engine";
import { start } from "@casey/runtime";
import { deliveryWorker } from "./workers/delivery.worker";

start("runner", (_app, { storage, redisUrl }) => {
    if (!process.env.GITHUB_APP_ID) return;
    const keys = credentials.safeParse(process.env);
    if (!keys.success) throw new Error("Check GitHub App credentials");
    const provider = new GitHubProvider(keys.data);
    const processWork = deliveryWorker(
        new InstallationService(storage, provider),
        provider,
        async (work, fullName) => {
            const [owner, repo] = fullName.split("/");
            if (!owner || !repo) throw new Error("Missing repository");
            const client = await provider.installationClient(work.installationId);
            const input = await prepareRun(
                storage,
                client,
                { owner, repo, pull_number: work.number },
                work,
            );
            if (!input) return { status: "superseded", reason: "revision_changed" };
            return {
                status: "skipped",
                reason: input.chunks.length ? "review_engine_pending" : "no_reviewable_changes",
            };
        },
    );
    return createTransport(redisUrl, new OutboxService(storage), processWork);
});
