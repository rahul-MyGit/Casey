import type { OutboxService } from "@casey/queue";
import { Router, raw } from "express";
import { githubWebhook } from "../controllers/webhook.controller";

export function routes(service: OutboxService, secret: string) {
    const router = Router();
    router.post(
        "/github",
        raw({ type: "application/json", inflate: false, limit: "25mb" }),
        githubWebhook(service, secret),
    );
    return router;
}
