import { expect, spyOn, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { GitHubProvider } from "@casey/github";
import { deliveryWorker } from "../apps/runner/src/workers/delivery.worker";

test("Octokit separates user access from the installation inventory", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const installation = {
        id: 909,
        account: { id: 505, login: "team", type: "Organization" },
        suspended_at: null,
    };
    const repo = { id: 202, full_name: "team/app", private: true };
    const calls = new Map<string, string>();
    const network = spyOn(globalThis, "fetch").mockImplementation(
        Object.assign(
            async (input: RequestInfo | URL, options?: RequestInit) => {
                const request = new Request(input, options);
                const json = (data: unknown) =>
                    Object.defineProperty(Response.json(data), "url", { value: request.url });
                const path = new URL(request.url).pathname;
                calls.set(path, request.headers.get("authorization") ?? "");
                switch (path) {
                    case "/login/oauth/access_token":
                        return json({ access_token: "example-user", expires_in: 1800 });
                    case "/repos/team/app/pulls/7":
                        return json({
                            base: { repo, sha: "base" },
                            head: { sha: "head" },
                            state: "open",
                            draft: false,
                        });
                    case "/user":
                        return json({ id: 123, login: "alice" });
                    case "/user/installations":
                        return json({ total_count: 1, installations: [installation] });
                    case "/user/installations/909/repositories":
                        return json({ total_count: 1, repositories: [repo] });
                    case "/app/installations/909":
                        return json(installation);
                    case "/app/installations/909/access_tokens":
                        return json({
                            token: "example-install",
                            expires_at: new Date(Date.now() + 3600000).toISOString(),
                            permissions: { metadata: "read" },
                            repository_selection: "selected",
                        });
                    case "/installation/repositories":
                        return json({ total_count: 1, repositories: [repo] });
                    default:
                        throw new Error("Unexpected endpoint");
                }
            },
            { preconnect: fetch.preconnect },
        ),
    );
    try {
        const provider = new GitHubProvider(
            {
                GITHUB_APP_ID: "123",
                GITHUB_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
            },
            {
                clientId: "test",
                secret: "fixture",
                callback: "http://localhost:3000/api/v1/auth/callback",
            },
        );
        const session = await provider.exchange("code", "verifier");
        expect(session.user.id).toBe("123");
        expect(session.ttl).toBe(1800);
        const visible = await provider.accessible(session.token);
        expect(visible[0]?.repositories[0]?.id).toBe("202");
        const snapshot = await provider.snapshot("909");
        expect(snapshot?.installation.account.id).toBe("505");
        expect(calls.get("/user/installations/909/repositories")).toContain("example-user");
        expect(calls.get("/installation/repositories")).toContain("example-install");

        const worker = deliveryWorker(
            {
                async reconcile() {
                    throw new Error("Unexpected sync");
                },
            },
            provider,
        );
        const work = {
            id: crypto.randomUUID(),
            attempts: 1,
            installationId: "909",
            repositoryId: "202",
            number: 7,
            base: "base",
            head: "head",
        };
        expect((await worker(work)).reason).toBe("review_engine_pending");
        expect((await worker({ ...work, head: "stale" })).status).toBe("superseded");
        expect((await worker({ ...work, repositoryId: "900" })).reason).toBe("access_revoked");
        expect(calls.get("/repos/team/app/pulls/7")).toContain("example-install");
    } finally {
        network.mockRestore();
    }
});
