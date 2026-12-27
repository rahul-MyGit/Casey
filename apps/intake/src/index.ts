import { credentials, GitHubProvider, InstallationService } from "@casey/github";
import { start } from "@casey/runtime";
import { z } from "zod";
import { routes } from "./routes";

start("intake", (app, { storage }) => {
    if (!process.env.GITHUB_APP_ID) return;
    const keys = credentials
        .extend({ GITHUB_WEBHOOK_SECRET: z.string().min(1) })
        .safeParse(process.env);
    if (!keys.success) throw new Error("Check GitHub webhook settings in .env");
    const installations = new InstallationService(storage, new GitHubProvider(keys.data));
    app.use("/api/v1/webhooks", routes(installations, keys.data.GITHUB_WEBHOOK_SECRET));
});
