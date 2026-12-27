import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

// Share only local service ports with Studio.
const file = resolve(__dirname, "../../.env");
if (existsSync(file)) {
  const local = parseEnv(readFileSync(file, "utf8"));
  for (const key of ["GATEWAY_PORT", "INTAKE_PORT", "RUNNER_PORT"]) {
    if (local[key]) process.env[key] ??= local[key];
  }
}
const config: NextConfig = { logging: { incomingRequests: false }, poweredByHeader: false };
export default config;
