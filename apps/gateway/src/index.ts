import { credentials, GitHubProvider } from "@casey/github";
import { start } from "@casey/runtime";
import { z } from "zod";
import { routes } from "./routes";
import { AuthService } from "./service/auth.service";

const settings = credentials.extend({
    GITHUB_CLIENT_ID: z.string().min(1),
    GITHUB_CLIENT_SECRET: z.string().min(1),
    GITHUB_APP_SLUG: z.string().regex(/^[\w-]+$/),
    STUDIO_ORIGIN: z.url({ protocol: /^https?$/ }).refine((url) => new URL(url).origin === url),
});

start("gateway", (app, resources) => {
    if (!process.env.GITHUB_APP_ID) {
        app.use("/api/v1", routes());
        return;
    }
    const config = settings.safeParse(process.env);
    if (!config.success) throw new Error("Check GitHub settings in .env");
    const {
        GITHUB_CLIENT_ID: clientId,
        GITHUB_CLIENT_SECRET: secret,
        GITHUB_APP_SLUG: slug,
        STUDIO_ORIGIN: origin,
    } = config.data;
    const provider = new GitHubProvider(config.data, {
        clientId,
        secret,
        callback: `${origin}/api/v1/auth/callback`,
    });
    app.use("/api/v1", routes(new AuthService(resources, provider, { origin, slug, clientId })));
});
