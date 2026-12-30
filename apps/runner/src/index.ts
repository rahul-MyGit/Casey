import { credentials, GitHubProvider, InstallationService } from "@casey/github";
import { createTransport, OutboxService } from "@casey/queue";
import { start } from "@casey/runtime";
import { deliveryWorker } from "./workers/delivery.worker";

start("runner", (_app, { storage, redisUrl }) => {
    if (!process.env.GITHUB_APP_ID) return;
    const keys = credentials.safeParse(process.env);
    if (!keys.success) throw new Error("Check GitHub App credentials");
    const provider = new GitHubProvider(keys.data);
    const processWork = deliveryWorker(new InstallationService(storage, provider), provider);
    return createTransport(redisUrl, new OutboxService(storage), processWork);
});
