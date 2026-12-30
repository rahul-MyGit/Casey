import { credentials, GitHubProvider, InstallationService } from "@casey/github";
import { createTransport, OutboxService } from "@casey/queue";
import { reviewRun } from "@casey/review-engine";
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
            const input = await reviewRun(
                storage,
                client,
                { owner, repo, pull_number: work.number },
                work,
                draft,
            );
            if (input.status) return input;
            return { status: "partial", reason: "publication_pending" };
        },
    );
    return createTransport(redisUrl, new OutboxService(storage), processWork);
});
