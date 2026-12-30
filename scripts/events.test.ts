import { afterAll, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { GitHubProvider } from "@casey/github";
import { createTransport, OutboxService } from "@casey/queue";
import { executeReview, prepareRun, reviewRun } from "@casey/review-engine";
import { config, handleError } from "@casey/runtime";
import { openStorage } from "@casey/storage";
import express from "express";
import { routes } from "../apps/intake/src/routes";
import { Billing } from "../packages/ai";

const url = new URL(config("runner", process.env).DATABASE_URL);
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/casey")
    throw new Error("Expected local Casey database");
const schema = `events_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = openStorage(url.href);
await admin.pool.query(`CREATE SCHEMA ${schema}`);
for (const table of [
    "WebhookDelivery",
    "OutboxEvent",
    "ReviewRun",
    "ReviewSetting",
    "AiKey",
    "Credit",
    "ModelCall",
]) {
    await admin.pool.query(
        `CREATE TABLE ${schema}."${table}" (LIKE public."${table}" INCLUDING ALL)`,
    );
}
url.searchParams.set("options", `-c search_path=${schema}`);
const storage = openStorage(url.href);
const outbox = new OutboxService(storage);
const secret = crypto.randomUUID();
const app = express();
app.use(routes(outbox, secret));
app.use(handleError);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Missing test port");
const endpoint = `http://127.0.0.1:${address.port}/github`;

afterAll(async () => {
    server.close();
    await storage.close();
    await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.close();
});

function pull(action: string, sha = "a", number = 1, second = 1) {
    return {
        installation: { id: 43 },
        repository: { id: 51 },
        action,
        number,
        pull_request: {
            draft: action === "converted_to_draft",
            updated_at: `2026-01-01T00:00:0${second}Z`,
            head: { sha: sha.repeat(40) },
            base: { sha: "f".repeat(40) },
        },
    };
}
async function send(id: string, payload: unknown, event = "pull_request", key: string = secret) {
    const body = JSON.stringify(payload);
    const signature = createHmac("sha256", key).update(body).digest("hex");
    const result = await fetch(endpoint, {
        method: "POST",
        body,
        headers: {
            "content-type": "application/json",
            "x-github-event": event,
            "x-github-delivery": id,
            "x-hub-signature-256": `sha256=${signature}`,
        },
    });
    return result.status;
}
async function run(id: string) {
    return (await storage.pool.query('SELECT status,reason FROM "ReviewRun" WHERE id=$1', [id]))
        .rows[0];
}

test("verify signature, validate payload, deduplicate concurrent deliveries and ignore unrelated events", async () => {
    const id = crypto.randomUUID();
    const event = pull("opened");
    expect(await send(id, event, "pull_request", "wrong")).toBe(401);
    expect(await send(id, {})).toBe(400);
    expect(await send("invalid", event)).toBe(400);
    expect(await send(id, event, "ping")).toBe(204);
    expect((await Promise.all([send(id, event), send(id, event)])).sort()).toEqual([202, 204]);
    const repeat = crypto.randomUUID();
    expect(await send(repeat, event)).toBe(202);
    expect(await run(repeat)).toBeUndefined();
    expect(await run(id)).toMatchObject({ status: "queued" });
    const work = await outbox.begin(id);
    expect(work?.head).toBe("a".repeat(40));
    expect(await run(id)).toMatchObject({ status: "running" });
    await outbox.finish(id, { status: "partial", reason: "fixture" });
    expect(await run(id)).toMatchObject({ status: "partial" });
    expect(await outbox.begin(id)).toBeUndefined();
});

test("an outbox insert failure rolls back the receipt and allows redelivery", async () => {
    const id = crypto.randomUUID();
    await storage.pool.query(
        `ALTER TABLE "OutboxEvent" ADD CONSTRAINT reject_fixture CHECK (id <> '${id}')`,
    );
    try {
        expect(await send(id, pull("opened", "a", 9))).toBe(500);
        expect(await run(id)).toBeUndefined();
    } finally {
        await storage.pool.query('ALTER TABLE "OutboxEvent" DROP CONSTRAINT reject_fixture');
    }
    expect(await send(id, pull("opened", "a", 9))).toBe(202);
    await outbox.finish(id, { status: "skipped", reason: "fixture" });
});

test("draft, ready, rapid push, late event, close and reopen protect terminal states", async () => {
    async function deliver(action: string, sha: string, time: number) {
        const id = crypto.randomUUID();
        expect(await send(id, pull(action, sha, 2, time))).toBe(202);
        return id;
    }
    const draft = await deliver("converted_to_draft", "a", 1);
    expect(await run(draft)).toEqual({ status: "skipped", reason: "draft" });
    const ready = await deliver("ready_for_review", "a", 2);
    await outbox.begin(ready);
    const latest = await deliver("synchronize", "b", 4);
    await outbox.finish(ready, { status: "published", reason: "fixture" });
    expect((await run(ready)).status).toBe("superseded");
    const late = await deliver("synchronize", "a", 3);
    expect((await run(late)).reason).toBe("late_delivery");
    expect((await run(latest)).status).toBe("queued");
    await deliver("closed", "b", 5);
    expect(await outbox.begin(latest)).toBeUndefined();
    const reopened = await deliver("reopened", "b", 6);
    expect((await run(reopened)).status).toBe("queued");
    await outbox.finish(reopened, { status: "failed", reason: "fixture" });
    expect(await outbox.failures()).toHaveLength(1);
});

async function waitUntil(check: () => Promise<boolean>) {
    for (let i = 0; i < 150; i++) {
        if (await check()) return;
        await Bun.sleep(100);
    }
    throw new Error("Timed out waiting for worker");
}

test("a worker crash and empty Redis restart recover the same durable job", async () => {
    const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();
    const container = docker(
        "run",
        "-d",
        "-p",
        "127.0.0.1::6379",
        "redis:7-alpine",
        "redis-server",
        "--save",
        "",
        "--appendonly",
        "no",
    );
    const id = crypto.randomUUID();
    const installation = crypto.randomUUID();
    let close: (() => Promise<void>) | undefined;
    try {
        const redisUrl = () => `redis://${docker("port", container, "6379/tcp")}`;
        const worker = Bun.spawn(["bun", "scripts/crash-worker.ts"], {
            env: {
                ...process.env,
                TEST_DATABASE: url.href,
                TEST_REDIS: redisUrl(),
                TEST_QUEUE: schema,
            },
            stdout: "ignore",
            stderr: "inherit",
        });
        try {
            expect(await send(id, pull("opened", "c", 3))).toBe(202);
            await waitUntil(async () => (await run(id))?.status === "running");
        } finally {
            worker.kill("SIGKILL");
            await worker.exited;
        }
        docker("stop", "-t", "2", container);
        expect(
            await send(
                installation,
                { installation: { id: 43 }, action: "created" },
                "installation",
            ),
        ).toBe(202);
        docker("start", container);
        await storage.pool.query('UPDATE "OutboxEvent" SET "nextCheck"=now()');
        const processed: string[] = [];
        close = createTransport(
            redisUrl(),
            outbox,
            async (work) => {
                if (work.id === installation && work.attempts === 1)
                    throw new Error("Transient fixture failure");
                processed.push(work.id);
                return { status: "published", reason: "fixture" };
            },
            schema,
        );
        await waitUntil(
            async () => processed.length >= 2 && (await run(id))?.status === "published",
        );
        expect(processed.sort()).toEqual([id, installation].sort());
        expect((await run(id)).status).toBe("published");
        expect(await send(id, pull("opened", "c", 3))).toBe(204);
        expect(await outbox.due()).toHaveLength(0);
    } finally {
        await close?.();
        docker("rm", "-f", container);
    }
}, 45000);

test("paginated patches use the pinned policy and only persist coverage for the current run", async () => {
    const id = crypto.randomUUID();
    expect(await send(id, pull("opened", "a", 11))).toBe(202);
    const work = await outbox.begin(id);
    if (!work) throw new Error("Expected active work");
    const client = new GitHubProvider({
        GITHUB_APP_ID: "44",
        GITHUB_PRIVATE_KEY: "fixture",
    }).installationClient("43");
    const api = await client;
    const target = { owner: "test", repo: "demo", pull_number: 11 };
    const file = {
        filename: "file.ts",
        status: "modified",
        changes: 1,
        additions: 1,
        deletions: 0,
        patch: "@@ -0,0 +1 @@\n+const value = 42",
    };
    const files = spyOn(api, "paginate").mockResolvedValue([
        file,
        { ...file, filename: "ignore.ts" },
    ]);
    const get = spyOn(api, "request");
    const current = {
        head: { sha: work.head },
        base: { sha: work.base },
        state: "open",
        changed_files: 2,
        title: "Fixture",
        user: { login: "test" },
    };
    const reply = (data: unknown) => ({ url: "", status: 200, headers: {}, data });
    get.mockResolvedValueOnce(reply(current)).mockResolvedValueOnce(
        reply({
            size: 32,
            content: Buffer.from('{"exclusions":["ignore.ts"]}').toString("base64"),
        }),
    );
    const input = await prepareRun(storage, api, target, work);
    expect(input?.chunks.map((c) => c.path)).toEqual(["file.ts"]);
    expect(files.mock.calls[0]?.[1]).toMatchObject({ per_page: 100 });
    const { rows } = await storage.pool.query('SELECT coverage FROM "ReviewRun" WHERE id=$1', [id]);
    expect(JSON.parse(rows[0].coverage).skipped).toEqual([
        { path: "ignore.ts", reason: "excluded" },
    ]);
    expect(rows[0].coverage).not.toContain("const value");

    expect(await reviewRun(storage, api, target, work, false)).toMatchObject({
        reason: "reviews_disabled",
    });
    await storage.pool.query(
        'INSERT INTO "ReviewSetting" ("repositoryId","installationId","userId",enabled,drafts,confidence,gifs) VALUES ($1,$2,$3,true,false,0.75,false)',
        [work.repositoryId, work.installationId, id],
    );
    get.mockResolvedValueOnce(reply(current)).mockResolvedValueOnce(
        reply({ size: 2, content: "e30=" }),
    );
    const start = spyOn(Billing.prototype, "start").mockImplementation(async function (
        this: Billing,
        runId: string,
    ) {
        await this.reserve(runId);
        return async () => ({ summary: "No defect", findings: [] });
    });
    try {
        const report = await reviewRun(storage, api, target, work, false);
        expect(report).toMatchObject({ analysis: { score: 100 } });
        expect(await reviewRun(storage, api, target, work, false)).toEqual(report);
        const slug = process.env.GITHUB_APP_SLUG;
        process.env.GITHUB_APP_SLUG = "fixture";
        let conclusion = "";
        const publisher = {
            paginate: async () => [],
            rest: {
                checks: {
                    create: async () => reply({ id: 23 }),
                    update: async (input: { conclusion: string }) => {
                        conclusion = input.conclusion;
                    },
                },
                issues: { createComment: async () => reply({ id: 42 }) },
                pulls: {
                    get: async () =>
                        reply({
                            ...current,
                            base: { ...current.base, repo: { id: Number(work.repositoryId) } },
                        }),
                },
            },
        } as unknown as typeof api;
        try {
            expect((await executeReview(storage, publisher, target, work, false)).status).toBe(
                "published",
            );
            expect(conclusion).toBe("neutral");
            expect(
                JSON.parse(
                    (await storage.pool.query('SELECT receipt FROM "ReviewRun" WHERE id=$1', [id]))
                        .rows[0].receipt,
                ),
            ).toEqual({ summary: 42, threads: [] });
        } finally {
            if (slug === undefined) delete process.env.GITHUB_APP_SLUG;
            else process.env.GITHUB_APP_SLUG = slug;
        }
        expect(start).toHaveBeenCalledTimes(1);
        expect(
            (await storage.pool.query('SELECT settled FROM "Credit" WHERE "runId"=$1', [id]))
                .rows[0].settled,
        ).toBe(true);
    } finally {
        start.mockRestore();
    }
    get.mockResolvedValueOnce(reply({ ...current, state: "closed" }));
    expect(await prepareRun(storage, api, target, work)).toBeNull();
    await outbox.finish(id, { status: "skipped", reason: "fixture" });
});
