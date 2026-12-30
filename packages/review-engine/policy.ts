import type { InstallationClient } from "@casey/github";
import { Glob } from "bun";
import { z } from "zod";
import { type Chunk, type FileChange, hunks, skipReason, type Target } from "./diff";

const list = z.array(z.string().min(1).max(300)).max(20).default([]);
const schema = z.strictObject({
    code_style: list,
    architecture: list,
    security: list,
    performance: list,
    exclusions: list,
    ci: z.strictObject({ install_directory: z.string().max(200) }).optional(),
});
export async function policyAt(
    client: InstallationClient,
    target: Pick<Target, "owner" | "repo">,
    ref: string,
) {
    const defaults = schema.parse({});
    try {
        const { data } = await client.request("GET /repos/{owner}/{repo}/contents/{path}", {
            owner: target.owner,
            repo: target.repo,
            path: ".reviewrc.json",
            ref,
        });
        if ("content" in data && data.size <= 8192) {
            const text = Buffer.from(data.content, "base64").toString();
            const result = schema.safeParse(JSON.parse(text));
            if (result.success) return { rules: result.data, warning: null };
        }
    } catch (error) {
        if (error instanceof Error && "status" in error && error.status === 404)
            return { rules: defaults, warning: null };
        if (!(error instanceof SyntaxError)) throw error;
    }
    return {
        rules: defaults,
        warning: "Invalid or oversized .reviewrc.json. Default rules applied.",
    };
}

type Skip = { path: string; reason: string; from?: number; to?: number };
export function prepare(
    files: FileChange[],
    total: number,
    policy: Awaited<ReturnType<typeof policyAt>>,
    budget = 120000,
    limit = 12000,
) {
    const chunks: Chunk[] = [];
    const skipped: Skip[] = [];
    const patterns = policy.rules.exclusions.map((pattern) => new Glob(pattern));
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    for (const file of files) {
        const path = file.filename;
        const reason = patterns.some(
            (g) =>
                g.match(path) || Boolean(file.previous_filename && g.match(file.previous_filename)),
        )
            ? "excluded"
            : skipReason(file);
        if (reason) {
            skipped.push({ path, reason });
            continue;
        }
        const groups = hunks(file);
        if (!groups.length) {
            skipped.push({ path, reason: "incomplete patch" });
            continue;
        }
        for (const group of groups) {
            let chunk: Chunk = { path, lines: [] };
            const overhead = bytes(chunk);
            let size = overhead;
            for (const row of group) {
                const cost = bytes(row) + 1;
                if (size + cost > limit && chunk.lines.length) {
                    chunks.push(chunk);
                    chunk = { path, lines: [] };
                    size = overhead;
                }
                const charge = cost + (chunk.lines.length ? 0 : overhead);
                if (size + cost > limit || budget < charge || chunks.length >= 20) {
                    const n = row.line ?? row.old ?? 0;
                    const last = skipped.at(-1);
                    if (
                        last?.path === path &&
                        last.reason === "budget" &&
                        last.to !== undefined &&
                        last.to + 1 === n
                    )
                        last.to = n;
                    else skipped.push({ path, reason: "budget", from: n, to: n });
                    continue;
                }
                budget -= charge;
                size += cost;
                chunk.lines.push(row);
            }
            if (chunk.lines.length) chunks.push(chunk);
        }
    }
    if (total > files.length)
        skipped.push({ path: "GitHub", reason: `${total - files.length} files omitted by API` });
    return {
        chunks,
        rules: policy.rules,
        coverage: {
            total,
            skipped,
            warning: policy.warning,
            reviewable: new Set(chunks.map((c) => c.path)).size,
        },
    };
}
