import { expect, test } from "bun:test";
import { type Publisher, publish } from "./publish";
import type { Report } from "./run";

const report: Report = {
    gifs: false,
    coverage: { total: 1, reviewable: 1, warning: null, skipped: [] },
    analysis: {
        version: "v1",
        diagnostics: [],
        failure: null,
        inputHash: "hash",
        summary: "@everyone",
        partial: false,
        rejected: { invalidAnchor: 0, lowConfidence: 0, duplicate: 0, unverified: 0 },
        score: 90,
        type: "mixed",
        findings: [
            {
                path: "file.ts",
                category: "quality",
                line: 2,
                confidence: 1,
                problem: "bad",
                fix: "guard",
                severity: "high",
                evidence: "x",
                consequence: "y",
                fingerprint: "issue",
            },
        ],
    },
};
const user = { login: "casey[bot]" };
test("lost responses reconcile by author and fingerprint", async () => {
    const state = {
        threads: [{ id: 1, user: { login: "other" }, body: "<!-- casey:issue -->" }],
        summaries: [] as { id: number; user: typeof user; body: string }[],
    };
    let writes = 0;
    const remote: Publisher = {
        current: async () => true,
        list: async () => state,
        post: async () => {
            state.threads.push({ id: 2, user, body: "<!-- casey:issue -->" });
            throw new Error("offline");
        },
        write: async (body) => {
            writes++;
            state.summaries.push({ id: 3, user, body });
            throw new Error("offline");
        },
    };
    const run = () =>
        publish(remote, report, "casey", "https://example.com", async (receipt) => {
            expect(receipt).toEqual({ summary: 3, threads: [2] });
        });
    await expect(run()).rejects.toThrow("offline");
    await expect(run()).rejects.toThrow("offline");
    expect((await run()).status).toBe("published");
    expect(state.threads.length).toBe(2);
    expect(writes).toBe(1);
    expect(state.summaries[0]?.body).not.toContain("@everyone");
    remote.current = async () => false;
    expect((await run()).status).toBe("superseded");
});
test("rejected inline anchors fall back to summary", async () => {
    let summary = "";
    const remote: Publisher = {
        current: async () => true,
        list: async () => ({ threads: [], summaries: [] }),
        post: async () => {
            throw Object.assign(new Error(), { status: 422 });
        },
        write: async (body) => {
            summary = body;
            return 1;
        },
    };
    expect((await publish(remote, report, "casey", "url", async () => {})).status).toBe("partial");
    expect(summary).toContain("file.ts L2");
});

test("historical partial reviews never publish a perfect score", async () => {
    const { summary } = await import("./publish");
    const body = summary(
        { ...report, analysis: { ...report.analysis, partial: true, score: 100 } },
        "url",
        [],
    );
    expect(body).toContain("Score withheld");
    expect(body).not.toContain("100/100");
});
