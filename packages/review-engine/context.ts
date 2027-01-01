import { parse } from "@babel/parser";
import type { InstallationClient } from "@casey/github";
import type { Chunk, FileChange, Target } from "./diff";

type Excerpt = { path: string; start: number; text: string };
type Range = { start: number; end: number };
export type Context = (batch: Chunk[]) => Promise<Excerpt[]>;

function functions(path: string, source: string) {
    const ranges: Range[] = [];
    if (!/\.[cm]?[jt]sx?$/i.test(path)) return ranges;
    try {
        const tree = parse(source, {
            sourceType: "unambiguous",
            plugins: [
                ...(/tsx?$/i.test(path) ? ["typescript" as const] : []),
                ...(/x$|js$/i.test(path) ? ["jsx" as const] : []),
            ],
        });
        const stack: unknown[] = [tree.program];
        while (stack.length) {
            const node = stack.pop();
            if (!node || typeof node !== "object") continue;
            if (Array.isArray(node)) {
                for (const child of node) stack.push(child);
                continue;
            }
            if (!("type" in node)) continue;
            const { type, loc } = node as { type: string; loc?: typeof tree.loc };
            if (
                loc &&
                /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/.test(
                    type,
                )
            )
                ranges.push({ start: loc.start.line, end: loc.end.line });
            for (const child of Object.values(node)) stack.push(child);
        }
    } catch {
        return [];
    }
    return ranges.sort((a, b) => a.end - a.start - (b.end - b.start));
}

export function sourceContext(
    files: FileChange[],
    load: (sha: string) => Promise<string>,
): Context {
    const blobs = new Map(
        files
            .filter(
                (f) =>
                    f.status !== "added" &&
                    /\.(?:[cm]?[jt]sx?|py|go|rs|java|rb|php|kt|swift|cpp|c|cs)$/i.test(
                        f.filename,
                    ) &&
                    !/(?:secret|credential|private[-_]?key)/i.test(f.filename),
            )
            .map((f) => [f.filename, f.sha]),
    );
    return async (batch) => {
        const excerpts: Excerpt[] = [];
        for (const path of new Set(batch.map((c) => c.path))) {
            const sha = blobs.get(path);
            if (!sha) continue;
            const changed = batch
                .filter((c) => c.path === path)
                .flatMap((c) =>
                    c.lines.flatMap((row) => (row.kind === "+" && row.line ? [row.line] : [])),
                );
            if (!changed.length) continue;
            const source = await load(sha).catch(() => "");
            if (!source || Buffer.byteLength(source) > 256000 || source.includes("\0")) continue;
            const lines = source.split("\n");
            const ranges = functions(path, source);
            let through = 0;
            for (const line of changed) {
                if (line <= through || line > lines.length) continue;
                const enclosing = ranges.find(
                    (r) => r.start <= line && r.end >= line && r.end - r.start < 400,
                );
                for (const range of [
                    enclosing,
                    { start: Math.max(1, line - 6), end: Math.min(lines.length, line + 6) },
                ]) {
                    if (!range) continue;
                    const excerpt = {
                        path,
                        start: range.start,
                        text: lines.slice(range.start - 1, range.end).join("\n"),
                    };
                    if (Buffer.byteLength(JSON.stringify([...excerpts, excerpt])) > 16000) continue;
                    excerpts.push(excerpt);
                    through = range.end;
                    break;
                }
            }
        }
        return excerpts;
    };
}

export function githubContext(
    client: InstallationClient,
    { owner, repo }: Target,
    files: FileChange[],
) {
    return sourceContext(files, async (sha) => {
        const { data } = await client.request("GET /repos/{owner}/{repo}/git/blobs/{file_sha}", {
            owner,
            repo,
            file_sha: sha,
        });
        return data.sha === sha &&
            data.encoding === "base64" &&
            data.size != null &&
            data.size <= 256000
            ? Buffer.from(data.content, "base64").toString()
            : "";
    });
}
