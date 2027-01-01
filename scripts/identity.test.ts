import { afterAll, expect, test } from "bun:test";
import { createHash, randomInt } from "node:crypto";
import type { Provider, Snapshot, userClient } from "@casey/github";
import { config, handleError } from "@casey/runtime";
import { openStorage } from "@casey/storage";
import { RedisClient } from "bun";
import express from "express";
import { routes as gateway } from "../apps/gateway/src/routes";
import { AuthService } from "../apps/gateway/src/service/auth.service";
import { DashboardService } from "../apps/gateway/src/service/dashboard.service";

const env = config("gateway", process.env);
const database = new URL(env.DATABASE_URL);
if (!["127.0.0.1", "localhost"].includes(database.hostname) || database.pathname !== "/casey")
    throw new Error("Run integration tests against the local Casey database");
const storage = openStorage(env.DATABASE_URL);
const redis = new RedisClient(env.REDIS_URL);
const origin = "http://localhost:3000";

const base = randomInt(1000000000000, 2000000000000);
const id = (offset: number) => String(base + offset);
function fixture(n: number, login: string): Snapshot {
    return {
        installation: {
            id: id(n),
            account: { id: id(n + 1), login, type: "Organization" },
            suspended_at: null,
        },
        repositories: [{ id: id(n + 2), full_name: `${login}/private`, private: true }],
    };
}
const team = fixture(10, "team");
const other = fixture(20, "other");
const extra = { id: id(13), full_name: "team/restricted", private: true };
const installed = new Map([
    [id(10), team],
    [id(20), other],
]);
let revoked = false;
let challenge = "";
const provider: Provider = {
    async exchange(code, verifier) {
        expect(createHash("sha256").update(verifier).digest("base64url")).toBe(challenge);
        return {
            user: { id: id(code === "alice" ? 1 : 2), login: code },
            token: `token-${code}`,
            ttl: 120,
        };
    },
    async accessible(token) {
        if (token === "token-alice") return revoked ? [] : [team];
        return [
            other,
            { ...team, repositories: team.repositories.filter((row) => row.id !== extra.id) },
        ];
    },
    async snapshot(key) {
        return installed.get(key) ?? null;
    },
};
const auth = new AuthService({ storage, redis }, provider, {
    origin,
    slug: "test",
    clientId: "test",
});
const app = express();
app.use("/api/v1", gateway(auth));

app.use(handleError);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Failed to bind");
const host = `http://127.0.0.1:${address.port}`;
const sessions: string[] = [];

afterAll(async () => {
    server.close();
    for (const session of sessions) await auth.logout(session);
    redis.close();
    const ids = [id(1), id(2)];
    await storage.pool.query('DELETE FROM "Membership" WHERE "userId"=ANY($1::text[])', [ids]);
    await storage.pool.query('DELETE FROM "User" WHERE id=ANY($1::text[])', [ids]);
    for (const table of ["Repository", "Installation", "Workspace"]) {
        await storage.pool.query(`DELETE FROM "${table}" WHERE id=ANY($1::text[])`, [
            [10, 11, 12, 13, 20, 21, 22].map(id),
        ]);
    }
    await storage.close();
});

async function login(code: string) {
    const start = await fetch(`${host}/api/v1/auth/login`, { redirect: "manual" });
    const params = new URL(start.headers.get("location") ?? "").searchParams;
    challenge = params.get("code_challenge") ?? "";
    const cookie = start.headers.get("set-cookie")?.split(";")[0] ?? "";
    const url = `${host}/api/v1/auth/callback?code=${code}&state=${params.get("state")}`;
    const callback = () => fetch(url, { headers: { cookie }, redirect: "manual" });
    const wrong = await fetch(url, { redirect: "manual" });
    expect(wrong.headers.get("location")).toContain("login=failed");
    const result = await callback();
    expect(result.headers.get("location")).toBe(`${origin}/`);
    expect((await callback()).headers.get("location")).toContain("login=failed");
    const session =
        result.headers.getSetCookie().find((value) => value.startsWith("casey_session=")) ?? "";
    expect(session).toContain("HttpOnly");
    const value = session.split(";")[0] ?? "";
    sessions.push(value.slice("casey_session=".length));
    return value;
}
function request(cookie: string, path: string) {
    return fetch(`${host}/api/v1${path}`, { headers: { cookie } });
}

test("OAuth state is browser-bound and single-use, sessions are private and logout revokes access", async () => {
    expect((await request("", "/repositories")).status).toBe(401);
    const cookie = await login("bob");
    const session = await request(cookie, "/auth/session");
    expect(await session.text()).not.toContain("token-bob");
    const logout = (from: string) =>
        fetch(`${host}/api/v1/auth/logout`, { method: "POST", headers: { origin: from, cookie } });
    expect((await logout("https://example.org")).status).toBe(403);
    expect((await logout(origin)).status).toBe(200);
    expect((await request(cookie, "/repositories")).status).toBe(401);
});

test("installation changes, scoped access and revocation before delayed work", async () => {
    await auth.installations.reconcile(id(10));
    const alice = await login("alice");
    const bob = await login("bob");
    const read = (cookie: string, n: number) => request(cookie, `/repositories/${id(n)}`);
    expect((await read(alice, 12)).status).toBe(200);
    expect((await read(bob, 22)).status).toBe(200);
    expect((await read(alice, 22)).status).toBe(403);
    expect((await request(alice, `/dashboard/${id(22)}`)).status).toBe(403);
    expect(
        (
            await fetch(`${host}/api/v1/dashboard/key`, {
                method: "DELETE",
                headers: { cookie: alice, origin: "https://example.org" },
            })
        ).status,
    ).toBe(403);
    team.repositories.push(extra);
    const page = await request(alice, "/repositories?page=1&limit=1");
    expect(page.headers.get("x-total-count")).toBe("2");
    expect((await page.json()).data).toHaveLength(1);
    // A missed webhook must not hide new grants on refresh.
    expect((await read(alice, 13)).status).toBe(200);
    expect((await read(bob, 13)).status).toBe(403);
    expect(await (await request(bob, "/repositories")).text()).not.toContain(extra.full_name);
    extra.full_name = "team/renamed";

    expect(await (await read(alice, 13)).text()).toContain("team/renamed");
    team.repositories.pop();
    await auth.installations.reconcile(id(10));
    expect((await read(alice, 13)).status).toBe(403);
    team.installation.suspended_at = new Date().toISOString();
    await auth.installations.reconcile(id(10));
    expect((await read(alice, 12)).status).toBe(403);
    team.installation.suspended_at = null;
    await auth.installations.reconcile(id(10));
    expect((await read(alice, 12)).status).toBe(200);
    const actor = await auth.getPrincipal(alice.split("=")[1]);
    if (!actor) throw new Error("Missing session");
    const api = {
        rest: {
            repos: {
                get: async () => ({
                    data: {
                        id: Number(id(12)),
                        default_branch: "main",
                        permissions: { admin: false },
                    },
                }),
            },
        },
        request: async () => {
            throw Object.assign(new Error(), { status: 404 });
        },
    } as unknown as ReturnType<typeof userClient>;
    const dashboard = new DashboardService(auth, () => api);
    expect(await dashboard.overview(actor, id(12), 1, 30)).toMatchObject({
        admin: false,
        metrics: { total: 0 },
        account: { remaining: 5 },
        runs: [],
    });
    await expect(dashboard.rerun(actor, id(12), 1)).rejects.toThrow("administrator required");
    const pending = () => auth.installations.authorizeRepository(actor, id(12));
    revoked = true;
    await expect(pending()).rejects.toThrow("Repository access denied");
    expect((await read(alice, 12)).status).toBe(403);
    installed.delete(id(10));
    await auth.installations.reconcile(id(10));
    expect((await read(bob, 12)).status).toBe(403);
});

import { Billing } from "../packages/ai";

test("five concurrent credits, idempotent settlement and encrypted rotation", async () => {
    const user = id(909);
    const billing = new Billing(storage, user);
    const previous = process.env.CASEY_KEY_SECRET;
    process.env.CASEY_KEY_SECRET = Buffer.alloc(32, 5).toString("base64");
    try {
        const runs = Array.from({ length: 8 }, () => crypto.randomUUID());
        const claims = await Promise.allSettled(runs.map((run) => billing.reserve(run)));
        expect(claims.filter((r) => r.status === "fulfilled")).toHaveLength(5);
        const [first = "", other = ""] = runs.filter((_, i) => claims[i]?.status === "fulfilled");
        await billing.reserve(first);
        await billing.finish(first, true);
        await billing.finish(first, false);
        expect((await billing.account()).remaining).toBe(0);
        await billing.finish(other, false);
        expect((await billing.account()).remaining).toBe(1);
        for (const key of ["mock-key-for-test-1234", "mock-key-for-test-5678"]) {
            const complexModel = key.endsWith("5678") ? "strong" : undefined;
            await billing.save(
                { key, complexModel, model: "test", provider: "openrouter" },
                async () => Response.json({}),
            );
            expect((await billing.account()).key?.complexModel).toBe(complexModel ?? null);
            expect((await billing.account()).key?.suffix).toBe(key.slice(-4));
            expect(
                JSON.stringify(
                    (await storage.pool.query('SELECT * FROM "AiKey" WHERE "userId"=$1', [user]))
                        .rows,
                ),
            ).not.toContain(key);
            expect(typeof (await billing.start(other))).toBe("function");
        }
        await billing.remove();
        expect((await billing.account()).key).toBeNull();
    } finally {
        if (previous === undefined) delete process.env.CASEY_KEY_SECRET;
        else process.env.CASEY_KEY_SECRET = previous;
        await billing.remove();
        await storage.pool.query('DELETE FROM "Credit" WHERE "userId"=$1', [user]);
    }
});
