import type { InstallationClient } from "@casey/github";

export type Target = { owner: string; repo: string; pull_number: number };
export type FileChange = {
    filename: string;
    previous_filename?: string;
    status: string;
    patch?: string;
    additions: number;
    deletions: number;
};
export type Line = { old: number | null; line: number | null; kind: string; text: string };
export type Chunk = { path: string; lines: Line[] };

export async function fetchDiff(
    client: InstallationClient,
    target: Target,
    head: string,
    base: string,
) {
    const files = await client.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", {
        ...target,
        per_page: 100,
    });
    const { data } = await client.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", target);
    if (data.head.sha !== head || data.base.sha !== base || data.state !== "open")
        throw new Error("Revision changed");
    return { files, total: data.changed_files, title: data.title, author: data.user.login };
}

export function hunks(file: FileChange) {
    const groups: Line[][] = [];
    let old = 0,
        line = 0,
        removed = 0,
        added = 0,
        remainingOld = 0,
        remainingNew = 0;
    for (const raw of file.patch?.replace(/\n$/, "").split("\n") ?? []) {
        const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
        if (header) {
            if (remainingNew || remainingOld) return [];
            old = Number(header[1]);
            line = Number(header[3]);
            remainingOld = Number(header[2] ?? 1);
            remainingNew = Number(header[4] ?? 1);
            groups.push([]);
            continue;
        }
        if (raw.startsWith("\\ No newline")) continue;
        const group = groups.at(-1);
        const kind = raw.charAt(0);
        if (!group || ![" ", "+", "-"].includes(kind)) return [];
        if (kind === "+") added++;
        if (kind === "-") removed++;
        if (kind !== "+" && --remainingOld < 0) return [];
        if (kind !== "-" && --remainingNew < 0) return [];
        group.push({
            kind,
            old: kind === "+" ? null : old++,
            line: kind === "-" ? null : line++,
            text: raw.slice(1),
        });
    }
    return remainingOld || remainingNew || added !== file.additions || removed !== file.deletions
        ? []
        : groups;
}

export function skipReason(file: FileChange) {
    if (file.status === "removed") return "deleted";
    if (
        /(^|\/)(package-lock.json|yarn.lock|pnpm-lock.yaml|bun.lockb?|Cargo.lock)$/.test(
            file.filename,
        )
    )
        return "lockfile";
    if (
        /(^|\/)(vendor|dist|generated|node_modules)\/|\.(min\.(js|css)|map|generated\.\w+)$/.test(
            file.filename,
        )
    )
        return "generated";
    if (!file.patch)
        return file.status === "renamed" && !file.additions && !file.deletions
            ? "rename only"
            : "binary or missing patch";
    if (file.patch.length > 500000) return "oversized patch";
}
