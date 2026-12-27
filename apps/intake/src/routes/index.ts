import type { InstallationService } from "@casey/github";
import { Router, raw } from "express";
import { installationWebhook } from "../controllers/installation.controller";

export function routes(service: InstallationService, secret: string) {
    const router = Router();
    router.post(
        "/github",
        raw({ type: "application/json", inflate: false, limit: "25mb" }),
        installationWebhook(service, secret),
    );
    return router;
}
