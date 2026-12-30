import { credentials, GitHubProvider, InstallationService } from "@casey/github";
import { createTransport, OutboxService } from "@casey/queue";
import { executeReview } from "@casey/review-engine";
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
        async (work, fullName, draft) => {
            const [owner, repo] = fullName.split("/");
            if (!owner || !repo) throw new Error("Missing repository");
            const client = await provider.installationClient(work.installationId);
            return executeReview(
                storage,
                client,
                { owner, repo, pull_number: work.number },
                work,
                draft,
            );
        },
    );
    return createTransport(redisUrl, new OutboxService(storage), processWork);
});
