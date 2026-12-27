import type { InstallationService } from "@casey/github";
import { asyncHandler, CustomError } from "@casey/runtime";
import { verify } from "@octokit/webhooks-methods";
import { z } from "zod";

export function installationWebhook(service: InstallationService, secret: string) {
    return asyncHandler(async (req, res) => {
        const signature = req.get("x-hub-signature-256");
        const payload = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
        if (!signature || !payload || !(await verify(secret, payload, signature)))
            throw new CustomError(401, "Invalid signature");
        const event = req.get("x-github-event");
        if (
            event === "installation" ||
            event === "installation_repositories" ||
            event === "repository"
        ) {
            const data = z
                .object({ installation: z.object({ id: z.number().int().positive() }) })
                .parse(JSON.parse(payload));
            await service.reconcile(String(data.installation.id));
        }
        res.sendStatus(204);
    });
}
