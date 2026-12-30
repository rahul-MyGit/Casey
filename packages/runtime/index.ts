import { openStorage, type Storage } from "@casey/storage";
import { RedisClient } from "bun";
import express, { type Express } from "express";
import { z } from "zod";
import { handleError } from "./http";

export * from "./http";

type Service = "gateway" | "intake" | "runner";
export function config(service: Service, env: Record<string, string | undefined>) {
    const port = `${service.toUpperCase()}_PORT`;
    const result = z
        .object({
            DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
            REDIS_URL: z.url({ protocol: /^rediss?$/ }),
            port: z.coerce.number().int().min(1).max(65535),
        })
        .safeParse({ ...env, port: env[port] });
    if (!result.success)
        throw new Error(
            "Invalid configuration for " +
                service +
                ": " +
                result.error.issues
                    .map((i) => (i.path[0] === "port" ? port : i.path[0]))
                    .join(", "),
        );
    return result.data;
}

// Never log request bodies, headers, query strings or arbitrary error messages.
export function handler(
    service: Service,
    ready: () => Promise<unknown>,
    log = (line: string) => console.info(line),
) {
    return async (req: Request) => {
        const id = crypto.randomUUID();
        const path = new URL(req.url).pathname;
        const route = path === "/health" || path === "/ready" ? path : "unknown";
        let status = route === "unknown" ? 404 : req.method === "GET" ? 200 : 405;
        if (status === 200 && route === "/ready") {
            try {
                await ready();
            } catch {
                status = 503;
            }
        }
        log(JSON.stringify({ service, id, route, status }));
        return Response.json(
            { service, status: status === 200 ? "ok" : status === 503 ? "unavailable" : "error" },
            { status, headers: { "x-request-id": id, "cache-control": "no-store" } },
        );
    };
}

export type Resources = { storage: Storage; redis: RedisClient; redisUrl: string };

export function start(
    service: Service,
    mount?: (app: Express, resources: Resources) => void | (() => Promise<void>),
) {
    const env = config(service, process.env);
    const storage = openStorage(env.DATABASE_URL);
    const redis = new RedisClient(env.REDIS_URL, { connectionTimeout: 1500, autoReconnect: true });
    const app = express();
    app.disable("x-powered-by");
    app.use((_req, res, next) => {
        res.set({
            "x-request-id": crypto.randomUUID(),
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
        });
        next();
    });

    const probe = handler(service, async () => {
        await Promise.race([
            Promise.all([storage.ping(), redis.send("PING", [])]),
            Bun.sleep(2500).then(() => {
                throw new Error("Probe timed out");
            }),
        ]);
    });
    app.all(["/health", "/ready"], async (req, res) => {
        const result = await probe(
            new Request(`http://localhost${req.path}`, { method: req.method }),
        );
        res.set("x-request-id", result.headers.get("x-request-id") ?? crypto.randomUUID());
        res.status(result.status).json(await result.json());
    });
    const stop = mount?.(app, { storage, redis, redisUrl: env.REDIS_URL });
    app.use((_req, res) => {
        res.status(404).json({ status: 404, message: "Not found", data: null });
    });
    app.use(handleError);
    const server = app.listen(
        env.port,
        service === "intake" && process.env.CASEY_CONTAINER_INTAKE === "1"
            ? "0.0.0.0"
            : "127.0.0.1",
        () => console.info(`${service} listening on ${env.port}`),
    );
    let closing = false;
    async function shutdown() {
        if (closing) return;
        closing = true;
        const deadline = setTimeout(() => process.exit(1), 8000);
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await stop?.();
        redis.close();
        await storage.close();
        clearTimeout(deadline);
        process.exit(0);
    }
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}
