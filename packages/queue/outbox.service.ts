import type { PoolClient as Connection, Storage } from "@casey/storage";
import type { Delivery, Outcome, Review, Work } from "./events";

type Previous = { head: string; base: string; newer: boolean; reason: string | null };

async function recordReview(client: Connection, id: string, action: string, pr: Review) {
    const { repositoryId, number, head, base, updatedAt } = pr;
    const key = [repositoryId, number];
    const { rows } = await client.query<Previous>(
        `
        SELECT r.head,r.base,r.reason,r."updatedAt">$3 AS newer
        FROM "ReviewRun" r JOIN "WebhookDelivery" d USING(id)
        WHERE r."repositoryId"=$1 AND r.number=$2 AND r.reason IS DISTINCT FROM 'late_delivery'
        ORDER BY r."updatedAt" DESC,d."receivedAt" DESC LIMIT 1`,
        [...key, updatedAt],
    );
    const last = rows[0];
    let reason: string | null = null;
    if (last?.newer) reason = "late_delivery";
    else if (action === "closed") reason = "closed";
    else if (
        pr.draft &&
        !(
            await client.query(
                'SELECT 1 FROM "ReviewSetting" s JOIN "WebhookDelivery" d USING ("installationId") WHERE d.id=$1 AND s."repositoryId"=$2 AND enabled AND drafts',
                [id, repositoryId],
            )
        ).rowCount
    )
        reason = "draft";
    else if (
        action !== "manual" &&
        last &&
        last.head === head &&
        last.base === base &&
        last.reason !== "draft" &&
        last.reason !== "closed"
    )
        return false;

    if (!last?.newer) {
        await client.query(
            `WITH obsolete AS (
                UPDATE "OutboxEvent" SET status='completed',reason=$3
                WHERE status IN ('pending','processing') AND id IN (
                    SELECT id FROM "ReviewRun" WHERE "repositoryId"=$1 AND number=$2
                    AND status IN ('queued','running')
                ) RETURNING id
            ) UPDATE "ReviewRun" SET status='superseded',reason=$3,checkpoint=NULL WHERE id IN (SELECT id FROM obsolete)`,
            [...key, reason ?? "new_head"],
        );
    }
    await client.query(
        `INSERT INTO "ReviewRun" (id,"repositoryId",number,head,base,"updatedAt",status,reason)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, ...key, head, base, updatedAt, reason ? "skipped" : "queued", reason],
    );
    return !reason;
}

export class OutboxService {
    constructor(private storage: Storage) {}

    async accept(id: string, delivery: Delivery) {
        const client = await this.storage.pool.connect();
        try {
            await client.query("BEGIN");
            if (delivery.review) {
                const { repositoryId, number } = delivery.review;
                await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
                    `${repositoryId}/${number}`,
                ]);
            }
            const result = await client.query(
                `INSERT INTO "WebhookDelivery" (id,event,action,"installationId","receivedAt")
                VALUES ($1,$2,$3,$4,clock_timestamp()) ON CONFLICT DO NOTHING`,
                [id, delivery.event, delivery.action, delivery.installationId],
            );
            if (
                result.rowCount &&
                (!delivery.review ||
                    (await recordReview(client, id, delivery.action, delivery.review)))
            ) {
                await client.query(`INSERT INTO "OutboxEvent" (id,status) VALUES ($1,'pending')`, [
                    id,
                ]);
            }
            await client.query("COMMIT");
            return Boolean(result.rowCount);
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    // A lease expires even if the relay dies or Redis loses its entire queue.
    async due() {
        const result = await this.storage.pool.query<{ id: string }>(`
            WITH batch AS (
                SELECT id FROM "OutboxEvent" WHERE status IN ('pending','processing') AND "nextCheck"<=now()
                ORDER BY "nextCheck" LIMIT 32 FOR UPDATE SKIP LOCKED
            ) UPDATE "OutboxEvent" SET "nextCheck"=now()+interval '15 seconds'
            WHERE id IN (SELECT id FROM batch) RETURNING id`);
        return result.rows;
    }

    async begin(id: string) {
        const result = await this.storage.pool.query<Work>(
            `
            WITH claimed AS (
                UPDATE "OutboxEvent" SET status='processing', attempts=attempts+1
                WHERE id=$1 AND status IN ('pending','processing') RETURNING id,attempts
            ), running AS (
                UPDATE "ReviewRun" SET status='running' WHERE id IN (SELECT id FROM claimed)
                AND status IN ('queued','running') RETURNING *
            )
            SELECT c.id,c.attempts,d."installationId",r."repositoryId",r.number,r.head,r.base
            FROM claimed c JOIN "WebhookDelivery" d USING(id) LEFT JOIN running r USING(id)`,
            [id],
        );
        return result.rows[0];
    }

    async finish(
        id: string,
        result: Outcome | { status: "failed"; reason: string },
        attempt?: number,
    ) {
        await this.storage.pool.query(
            `
            WITH finished AS (
                UPDATE "OutboxEvent" SET status=$2,reason=$3 WHERE id=$1
                AND status IN ('processing','pending') AND ($5::int IS NULL OR attempts=$5)
                RETURNING id
            ) UPDATE "ReviewRun" SET status=$4,reason=$3,checkpoint=NULL WHERE id IN (SELECT id FROM finished)
            AND status IN ('queued','running')`,
            [
                id,
                result.status === "failed" ? "failed" : "completed",
                result.reason,
                result.status,
                attempt ?? null,
            ],
        );
    }

    async failures() {
        const { rows } = await this.storage.pool.query(`
            SELECT id,event,action,attempts,reason,"receivedAt" FROM "OutboxEvent"
            JOIN "WebhookDelivery" USING(id) WHERE status='failed' ORDER BY "receivedAt" DESC LIMIT 50`);
        return rows;
    }
}
