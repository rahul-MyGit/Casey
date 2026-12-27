import { expect, test } from "bun:test";
import { config, handler } from "./index";

test("ports are service specific and errors omit secrets", () => {
    const env = {
        DATABASE_URL: "postgres://localhost/test",
        REDIS_URL: "redis://localhost",
        RUNNER_PORT: "4103",
    };
    expect(config("runner", env).port).toBe(4103);
    expect(() => config("gateway", env)).toThrow("GATEWAY_PORT");
    expect(() => config("runner", { ...env, DATABASE_URL: "secret" })).toThrow(
        /^Invalid configuration for runner: DATABASE_URL$/,
    );
});
test("liveness survives dependency failure and logs omit user data", async () => {
    const logs: string[] = [];
    const fetch = handler(
        "gateway",
        async () => {
            throw new Error("secret");
        },
        (line) => logs.push(line),
    );
    for (const [path, status] of [
        ["health", 200],
        ["ready", 503],
        ["secret", 404],
    ] as const) {
        const response = await fetch(
            new Request(`http://localhost/${path}?token=secret`, {
                headers: { Authorization: "secret" },
            }),
        );
        expect(response.status).toBe(status);
        expect(response.headers.get("x-request-id")).toBeTruthy();
        expect(await response.text()).not.toContain("secret");
    }
    expect(logs.join("")).not.toContain("secret");
});
test("successful probes report readiness", async () => {
    const fetch = handler(
        "runner",
        async () => true,
        () => {},
    );
    expect((await fetch(new Request("http://localhost/ready"))).status).toBe(200);
});
