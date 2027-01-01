import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type { Storage } from "@casey/storage";
import { type Credential, completion, credential, ProviderError, validateKey } from "./provider";

function secret() {
    const value = Buffer.from(process.env.CASEY_KEY_SECRET ?? "", "base64");
    if (value.length !== 32) throw new ProviderError("vault_unavailable");
    return value;
}

function keyMetadata(
    user: string,
    config: { provider: string; model: string; complexModel?: string | null },
) {
    const fields = [user, config.provider, config.model];
    if (config.complexModel) fields.push(config.complexModel);
    return Buffer.from(JSON.stringify(fields));
}
export class Billing {
    constructor(
        private storage: Storage,
        private user: string,
    ) {}
    async save(input: Credential, http: Parameters<typeof validateKey>[1] = fetch) {
        const config = credential.parse(input);
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", secret(), iv);
        cipher.setAAD(keyMetadata(this.user, config));
        await validateKey(config, http);
        if (
            config.provider === "anthropic" &&
            config.complexModel &&
            config.complexModel !== config.model
        )
            await validateKey({ ...config, model: config.complexModel }, http);
        const encrypted = Buffer.concat([
            iv,
            cipher.update(config.key, "utf8"),
            cipher.final(),
            cipher.getAuthTag(),
        ]).toString("base64");
        await this.storage.pool.query(
            'INSERT INTO "AiKey" ("userId",provider,model,suffix,encrypted,"complexModel") VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT ("userId") DO UPDATE SET provider=$2,model=$3,suffix=$4,encrypted=$5,"complexModel"=$6',
            [
                this.user,
                config.provider,
                config.model,
                config.key.slice(-4),
                encrypted,
                config.complexModel ?? null,
            ],
        );
    }
    async remove() {
        await this.storage.pool.query('DELETE FROM "AiKey" WHERE "userId"=$1', [this.user]);
    }
    async account() {
        const { rows } = await this.storage.pool.query<{
            remaining: number;
            key: {
                provider: string;
                model: string;
                complexModel: string | null;
                suffix: string;
            } | null;
        }>(
            `SELECT 5-count(*)::int AS remaining,(SELECT json_build_object('provider',provider,'model',model,'complexModel',"complexModel",'suffix',suffix) FROM "AiKey" WHERE "userId"=$1) AS key FROM "Credit" WHERE "userId"=$1 AND (settled OR "createdAt">now()-interval '1 hour')`,
            [this.user],
        );
        return { ...rows[0], platform: Boolean(process.env.ANTHROPIC_API_KEY) };
    }
    async reserve(run: string) {
        const db = await this.storage.pool.connect();
        try {
            await db.query("BEGIN");
            await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.user]);
            await db.query(
                `DELETE FROM "Credit" WHERE "userId"=$1 AND NOT settled AND "createdAt"<=now()-interval '1 hour'`,
                [this.user],
            );
            const result = await db.query(
                `INSERT INTO "Credit" ("runId","userId") SELECT $1,$2 WHERE (SELECT count(*) FROM "Credit" WHERE "userId"=$2)<5 OR EXISTS (SELECT 1 FROM "Credit" WHERE "runId"=$1 AND "userId"=$2) ON CONFLICT ("runId") DO UPDATE SET "createdAt"=now() WHERE "Credit"."userId"=$2`,
                [run, this.user],
            );
            if (!result.rowCount) throw new ProviderError("quota_exhausted");
            await db.query("COMMIT");
        } catch (error) {
            await db.query("ROLLBACK");
            throw error;
        } finally {
            db.release();
        }
    }
    async finish(run: string, success: boolean) {
        await this.storage.pool.query(
            (success ? 'UPDATE "Credit" SET settled=true' : 'DELETE FROM "Credit"') +
                ' WHERE "runId"=$1 AND "userId"=$2 AND NOT settled',
            [run, this.user],
        );
    }
    async start(run: string, beforeAttempt?: () => Promise<void>) {
        const {
            rows: [saved],
        } = await this.storage.pool.query<{
            encrypted: string;
            model: string;
            complexModel: string | null;
            provider: Credential["provider"];
        }>('SELECT encrypted,model,"complexModel",provider FROM "AiKey" WHERE "userId"=$1', [
            this.user,
        ]);
        let config: Credential;
        if (saved) {
            const data = Buffer.from(saved.encrypted, "base64");
            const cipher = createDecipheriv("aes-256-gcm", secret(), data.subarray(0, 12));
            cipher.setAAD(keyMetadata(this.user, saved));
            cipher.setAuthTag(data.subarray(-16));
            config = credential.parse({
                ...saved,
                complexModel: saved.complexModel ?? undefined,
                key: Buffer.concat([
                    cipher.update(data.subarray(12, -16)),
                    cipher.final(),
                ]).toString(),
            });
        } else {
            const key = process.env.ANTHROPIC_API_KEY;
            if (!key) throw new ProviderError("key_required");
            config = { key, provider: "anthropic", model: "claude-haiku-4-5" };
            await this.reserve(run);
        }
        return completion(
            config,
            async (usage, op, model) => {
                await this.storage.pool.query(
                    'INSERT INTO "ModelCall" (id,"runId","userId",provider,model,operation,input,output,cost,status,latency) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
                    [
                        randomUUID(),
                        run,
                        this.user,
                        config.provider,
                        model,
                        op,
                        usage.input,
                        usage.output,
                        usage.cost,
                        usage.status,
                        usage.latency,
                    ],
                );
            },
            fetch,
            beforeAttempt,
        );
    }
}
