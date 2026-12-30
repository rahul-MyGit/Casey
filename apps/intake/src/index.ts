import { OutboxService } from "@casey/queue";
import { start } from "@casey/runtime";
import { routes } from "./routes";

start("intake", (app, { storage }) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) {
        if (process.env.GITHUB_APP_ID) throw new Error("Missing GitHub webhook secret");
        return;
    }
    app.use("/api/v1/webhooks", routes(new OutboxService(storage), secret));
});
