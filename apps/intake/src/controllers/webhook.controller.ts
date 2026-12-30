import { createHmac, timingSafeEqual } from "node:crypto";
import { deliveryId, type OutboxService, parseEvent } from "@casey/queue";
import { asyncHandler, CustomError } from "@casey/runtime";

export function githubWebhook(outbox: OutboxService, secret: string) {
    return asyncHandler(async (req, res) => {
        const signature = req.get("x-hub-signature-256");
        if (!Buffer.isBuffer(req.body) || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature))
            throw new CustomError(401, "Invalid signature");
        const expected = createHmac("sha256", secret).update(req.body).digest();
        if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex")))
            throw new CustomError(401, "Invalid signature");

        const event = req.get("x-github-event");
        if (!event) throw new CustomError(400, "Missing event");
        const delivery = parseEvent(event, JSON.parse(req.body.toString("utf8")));
        if (!delivery) {
            res.sendStatus(204);
            return;
        }
        const id = deliveryId.parse(req.get("x-github-delivery"));
        const accepted = await outbox.accept(id, delivery);
        res.sendStatus(accepted ? 202 : 204);
    });
}
