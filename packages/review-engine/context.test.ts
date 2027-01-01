import { expect, test } from "bun:test";
import { sourceContext } from "./context";

const file = { filename: "a.ts", sha: "head-blob", status: "modified", additions: 1, deletions: 1 };
const batch = [
    { path: file.filename, lines: [{ kind: "+", line: 10, old: null, text: "return 1;" }] },
];
test("only read the changed blob and include its enclosing function", async () => {
    const calls: string[] = [];
    const context = sourceContext([file, { ...file, filename: "b.ts" }], async (sha) => {
        calls.push(sha);
        return "function f(){\n" + "\n".repeat(8) + "return 1;\n}\nconst unrelated=1;";
    });
    const excerpts = await context(batch);
    expect(calls).toEqual(["head-blob"]);
    expect(excerpts[0]?.text).toStartWith("function f");
    expect(excerpts[0]?.text).toEndWith("}");
});
test("unavailable blobs degrade safely and malformed code gets nearby lines", async () => {
    expect(
        await sourceContext([file], async () => {
            throw Error();
        })(batch),
    ).toEqual([]);
    expect((await sourceContext([file], async () => "!{\n".repeat(20))(batch))[0]?.start).toBe(4);
});
