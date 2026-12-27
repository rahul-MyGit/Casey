import { openStorage } from "@casey/storage";
import { RedisClient } from "bun";
import { z } from "zod";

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
        result.error.issues.map((i) => (i.path[0] === "port" ? port : i.path[0])).join(", "),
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

export function start(service: Service) {
  const env = config(service, process.env);
  const storage = openStorage(env.DATABASE_URL);
  const redis = new RedisClient(env.REDIS_URL, { connectionTimeout: 1500, autoReconnect: true });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: env.port,
    fetch: handler(service, async () => {
      const timeout = AbortSignal.timeout(2500);
      await Promise.race([
        Promise.all([storage.ping(), redis.send("PING", [])]),
        new Promise((_, reject) =>
          timeout.addEventListener("abort", () => reject(new Error("timeout")), { once: true }),
        ),
      ]);
    }),
  });
  console.info(`${service} listening on ${server.url}`);
  let closing = false;
  async function shutdown() {
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => process.exit(1), 8000);
    await server.stop();
    redis.close();
    await storage.close();
    clearTimeout(deadline);
    process.exit(0);
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
