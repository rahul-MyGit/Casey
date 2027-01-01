import { expect, spyOn, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { GitHubProvider } from "@casey/github";
import { hunks, policyAt, prepare, skipReason } from "./index";

const file = {
    filename: "src/x.ts",
    status: "renamed",
    previous_filename: "old/a.ts",
    additions: 2,
    deletions: 1,
    patch: "@@ -4,2 +4,2 @@\n same\n-old\n+new\n@@ -9,0 +10 @@\n+last\n\\ No newline at end of file",
};
test("only right-side additions can be anchored", () => {
    expect(
        hunks(file)
            .flat()
            .map((row) => [row.old, row.line]),
    ).toEqual([
        [4, 4],
        [5, null],
        [null, 5],
        [null, 10],
    ]);
    expect(hunks({ ...file, additions: 3 })).toEqual([]);
    expect(skipReason({ ...file, status: "removed" })).toBe("deleted");
    expect(skipReason({ ...file, patch: undefined })).toContain("missing");
    expect(skipReason({ ...file, filename: "bun.lock" })).toBe("lockfile");
});
test("coverage includes excluded renames, oversized lines and truncated API lists", () => {
    const policy = {
        rules: {
            code_style: [],
            architecture: [],
            performance: [],
            security: [],
            exclusions: ["old/**"],
        },
        warning: null,
    };
    expect(prepare([file], 1, policy).coverage.skipped[0]?.reason).toBe("excluded");
    policy.rules.exclusions = [];
    const plan = prepare(
        [{ ...file, patch: file.patch.replace("+last", "+" + "a".repeat(13000)) }],
        2,
        policy,
    );
    expect(plan.chunks.length).toBe(1);
    expect(plan.coverage.skipped.map((s) => s.reason)).toContain("oversized line");
    expect(plan.coverage.skipped.at(-1)?.reason).toContain("omitted");
});
test("policy is fetched from the trusted base even if the PR edits it", async () => {
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
        .privateKey.export({ format: "pem", type: "pkcs8" })
        .toString();
    const provider = new GitHubProvider({ GITHUB_APP_ID: "123", GITHUB_PRIVATE_KEY: key });
    const client = await provider.installationClient("876");
    const network = spyOn(client, "request");
    // Only the content response is needed for this fixture.
    network.mockResolvedValue({
        status: 200,
        headers: {},
        url: "",
        data: { content: Buffer.from("invalid").toString("base64"), size: 7 },
    });
    try {
        expect((await policyAt(client, { owner: "x", repo: "y" }, "base")).warning).toBeTruthy();
        expect(network.mock.calls[0]?.[1]).toMatchObject({ ref: "base", path: ".reviewrc.json" });
    } finally {
        network.mockRestore();
    }
});
