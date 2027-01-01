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

test("release rehearsal reconciles delivery, publication and spending across revisions", async () => {
    const sponsor = crypto.randomUUID();
    const slug = process.env.GITHUB_APP_SLUG,
        key = process.env.ANTHROPIC_API_KEY;
    process.env.GITHUB_APP_SLUG = "fixture";
    process.env.ANTHROPIC_API_KEY = "fixture";
    const user = { login: "fixture[bot]" };
    type Comment = { id: number; body: string; user: typeof user };
    const summaries: Comment[] = [],
        threads: Comment[] = [];
    const target = { owner: "sample", repo: "fixture", pull_number: 72 };
    try {
        await storage.pool.query(
            `INSERT INTO "ReviewSetting" ("repositoryId","installationId","userId",enabled,drafts,confidence,gifs) VALUES ('51','43',$1,true,false,0.75,false) ON CONFLICT ("repositoryId") DO UPDATE SET "userId"=$1`,
            [sponsor],
        );
        for (const revision of [1, 2, 3]) {
            const id = crypto.randomUUID();
            const event = pull(
                revision === 1 ? "opened" : "synchronize",
                revision === 1 ? "a" : revision === 2 ? "b" : "c",
                72,
                revision,
            );
            expect(await send(id, event)).toBe(202);
            expect(await send(id, event)).toBe(204);
            const work = await outbox.begin(id);
            if (!work) throw new Error("Expected run");
            const current = {
                ...event.pull_request,
                state: "open",
                user: { login: "test" },
                title: "Average",
                changed_files: 1,
                base: { sha: work.base, repo: { id: 51 } },
            };
            const listComments = () => {},
                listReviewComments = () => {};
            const api = {
                request: async (path: string) => ({
                    data: path.includes("contents") ? { size: 2, content: "e30=" } : current,
                }),
                paginate: async (method: unknown) => {
                    if (method === listComments) return summaries;
                    if (method === listReviewComments) return threads;
                    if (typeof method !== "string") return [];
                    return [
                        {
                            filename: "avg.ts",
                            status: "modified",
                            patch: "@@ -0,0 +1 @@\n+return total / n",
                            additions: 1,
                            deletions: 0,
                        },
                    ];
                },
                rest: {
                    checks: { create: async () => ({ data: { id: 42 } }), update: async () => {} },
                    issues: {
                        listComments,
                        createComment: async ({ body }: { body: string }) => {
                            summaries.push({ body, id: 1, user });
                            return { data: { id: 1 } };
                        },
                        updateComment: async ({
                            body,
                            comment_id,
                        }: {
                            body: string;
                            comment_id: number;
                        }) => {
                            const row = summaries.find((x) => x.id === comment_id);
                            if (!row) throw new Error("Missing summary");
                            row.body = body;
                            return { data: row };
                        },
                    },
                    pulls: {
                        listReviewComments,
                        get: async () => ({ data: current }),
                        createReview: async ({
                            comments,
                        }: {
                            comments: { line: number; path: string; body: string }[];
                        }) => {
                            for (const comment of comments) {
                                expect(comment).toMatchObject({ path: "avg.ts", line: 1 });
                                threads.push({ user, id: threads.length + 1, body: comment.body });
                            }
                        },
                    },
                },
            } as unknown as import("@casey/github").InstallationClient;
            const answer = (value: unknown) =>
                Response.json({
                    content: [{ text: JSON.stringify(value) }],
                    usage: { input_tokens: 10, output_tokens: 2 },
                });
            const http = spyOn(globalThis, "fetch")
                .mockResolvedValueOnce(answer({ type: "feature" }))
                .mockResolvedValueOnce(
                    answer({
                        summary: "Check division",
                        findings: [
                            {
                                path: "avg.ts",
                                line: 1,
                                confidence: 1,
                                severity: "high",
                                category: "correctness",
                                problem: "Zero divisor",
                                evidence: "total / n",
                                consequence: "Nonfinite result",
                                fix: "Guard zero",
                            },
                        ],
                    }),
                )
                .mockResolvedValueOnce(
                    answer({
                        decisions:
                            revision === 3
                                ? []
                                : [{ index: 0, confirmed: true, reason: "No guard" }],
                    }),
                )
                .mockResolvedValueOnce(answer({ decisions: [] }))
                .mockRejectedValue(new Error("Unexpected call"));
            try {
                let active = work;
                if (revision === 1) {
                    const original = Billing.prototype.start;
                    const interrupted = spyOn(Billing.prototype, "start").mockImplementationOnce(
                        async function (this: Billing, ...args: Parameters<typeof original>) {
                            const complete = await original.apply(this, args);
                            return async (prompt) => {
                                if (prompt.operation === "verify")
                                    throw new Error("worker interrupted");
                                return complete(prompt);
                            };
                        },
                    );
                    try {
                        await expect(reviewRun(storage, api, target, work, false)).rejects.toThrow(
                            "worker interrupted",
                        );
                    } finally {
                        interrupted.mockRestore();
                    }
                    expect(http).toHaveBeenCalledTimes(2);
                    const next = await outbox.begin(id);
                    if (!next) throw Error("missing retry");
                    active = next;
                }
                const result = await executeReview(storage, api, target, active, false);
                expect(result.status).toBe(revision === 3 ? "partial" : "published");
                expect(await executeReview(storage, api, target, active, false)).toEqual(result);
                expect(http).toHaveBeenCalledTimes(revision === 3 ? 4 : 3);
                if (revision === 3) {
                    expect(summaries[0]?.body).toContain("Score withheld");
                    expect(result.reason).toBe("verify_1_invalid_indices");
                    const credits = await storage.pool.query(
                        'SELECT 1 FROM "Credit" WHERE "runId"=$1',
                        [id],
                    );
                    expect(credits.rowCount).toBe(0);
                }
                const {
                    rows: [record],
                } = await storage.pool.query('SELECT checkpoint FROM "ReviewRun" WHERE id=$1', [
                    id,
                ]);
                expect(record.checkpoint).toBeNull();
                await outbox.finish(id, result, active.attempts);
            } finally {
                http.mockRestore();
            }
            expect(summaries).toHaveLength(1);
            expect(summaries[0]?.body).toContain(id);
            expect(threads).toHaveLength(1);
        }
        const { rows } = await storage.pool.query(
            `SELECT r.head,count(*)::int AS calls,sum(c.input+c.output)::int AS tokens FROM "ReviewRun" r JOIN "Credit" q ON q."runId"=r.id JOIN "ModelCall" c ON c."runId"=r.id WHERE q."userId"=$1 AND q.settled AND r.status='published' GROUP BY r.head`,
            [sponsor],
        );
        expect(rows).toHaveLength(2);
        for (const row of rows) expect(row).toMatchObject({ calls: 3, tokens: 36 });
    } finally {
        if (slug === undefined) delete process.env.GITHUB_APP_SLUG;
        else process.env.GITHUB_APP_SLUG = slug;
        if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
        else process.env.ANTHROPIC_API_KEY = key;
    }
});

test("run limits survive a new billing instance and cover retries before dispatch", async () => {
    const user = crypto.randomUUID(),
        id = crypto.randomUUID();
    const limits = ["CASEY_MAX_CALLS", "CASEY_MAX_TOKENS", "CASEY_MAX_USD", "ANTHROPIC_API_KEY"];
    const previous = limits.map((k) => process.env[k]);
    const http = spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response(null, { status: 429 }))
        .mockRejectedValue(new Error("unexpected call"));
    const prompt = {
        operation: "review",
        input: "change",
        system: "review",
        maxTokens: 512,
    } as const;
    try {
        process.env.ANTHROPIC_API_KEY = "fixture";
        process.env.CASEY_MAX_CALLS = "1";
        process.env.CASEY_MAX_TOKENS = "100";
        process.env.CASEY_MAX_USD = "1";
        const complete = await new Billing(storage, user).start(id);
        await expect(complete(prompt)).rejects.toThrow("token_limit");
        process.env.CASEY_MAX_TOKENS = "50000";
        process.env.CASEY_MAX_USD = "0.0001";
        await expect(complete(prompt)).rejects.toThrow("spend_limit");
        expect(http).toHaveBeenCalledTimes(0);
        process.env.CASEY_MAX_USD = "1";
        await expect(complete(prompt)).rejects.toThrow("call_limit");
        const resumed = await new Billing(storage, user).start(id);
        await expect(resumed(prompt)).rejects.toThrow("call_limit");
        expect(http).toHaveBeenCalledTimes(1);
    } finally {
        http.mockRestore();
        limits.forEach((name, i) => {
            const old = previous[i];
            if (old === undefined) delete process.env[name];
            else process.env[name] = old;
        });
    }
});
