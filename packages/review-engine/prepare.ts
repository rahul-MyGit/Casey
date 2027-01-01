import type { InstallationClient } from "@casey/github";
import type { Storage } from "@casey/storage";
import { githubContext } from "./context";
import { fetchDiff, type Target } from "./diff";
import { policyAt, prepare } from "./policy";

export async function prepareRun(
    storage: Storage,
    client: InstallationClient,
    target: Target,
    run: { id: string; head: string; base: string },
) {
    const diff = await fetchDiff(client, target, run.head, run.base);
    if (!diff) return null;
    const input = prepare(diff.files, diff.total, await policyAt(client, target, run.base));
    const saved = await storage.pool.query(
        "UPDATE \"ReviewRun\" SET coverage=$2,title=$3,author=$4 WHERE id=$1 AND status='running'",
        [run.id, JSON.stringify(input.coverage), diff.title, diff.author],
    );
    return saved.rowCount ? { ...input, context: githubContext(client, target, diff.files) } : null;
}
