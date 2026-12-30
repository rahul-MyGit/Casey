import postgres from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import { Pool } from "pg";
import type { Contract } from "./contract.d.js";
import contractJson from "./contract.json" with { type: "json" };

const contract = contractFromJson<Contract>(contractJson);
export function openStorage(connectionString: string) {
    const pool = new Pool({
        connectionString,
        max: 5,
        connectionTimeoutMillis: 1500,
        query_timeout: 1500,
    });
    pool.on("error", () => console.error("PostgreSQL idle connection lost"));
    return {
        pool,
        db: postgres({ contract, pg: pool }),
        ping: () => pool.query("SELECT 1"),
        close: () => pool.end(),
    };
}
export type Storage = ReturnType<typeof openStorage>;
export type { PoolClient } from "pg";
