import { z } from "zod";

const port = z.coerce.number().int().min(1).max(65535);
const services = [
    ["Gateway", "Dashboard API", port.parse(process.env.GATEWAY_PORT ?? 4101)],
    ["Intake", "GitHub events", port.parse(process.env.INTAKE_PORT ?? 4102)],
    ["Runner", "Background jobs", port.parse(process.env.RUNNER_PORT ?? 4103)],
] as const;
export function probes() {
    return Promise.all(
        services.map(async ([name, role, port]) => {
            let ready = false;
            try {
                const response = await fetch(`http://127.0.0.1:${port}/ready`, {
                    cache: "no-store",
                    signal: AbortSignal.timeout(3200),
                });
                ready = response.ok && (await response.json()).service === name.toLowerCase();
            } catch {
                /* The service may still be starting. */
            }
            return { name, role, ready };
        }),
    );
}
export function health(ok: boolean) {
    return Response.json(
        { service: "studio", status: ok ? "ok" : "unavailable" },
        {
            status: ok ? 200 : 503,
            headers: { "cache-control": "no-store", "x-request-id": crypto.randomUUID() },
        },
    );
}
