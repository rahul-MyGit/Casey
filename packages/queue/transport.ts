import { Queue, Worker } from "bullmq";
import { deliveryId, type Outcome, type Work } from "./events";
import type { OutboxService } from "./outbox.service";

const attempts = 5;
function failureCode(error: unknown) {
    if (!(error instanceof Error)) return "execution_failed";
    if ("status" in error && typeof error.status === "number" && Number.isInteger(error.status))
        return "http_" + error.status;
    if (
        "code" in error &&
        typeof error.code === "string" &&
        /^(?:[0-9]{2}[A-Z0-9]{3}|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND)$/.test(error.code)
    )
        return "infrastructure_" + error.code;
    if (error instanceof SyntaxError) return "invalid_json";
    if (error.name === "ZodError") return "invalid_data";
    return "execution_failed";
}
type Processor = (work: Work) => Promise<Outcome>;

export function createTransport(
    url: string,
    outbox: OutboxService,
    processWork: Processor,
    name = "casey-events",
) {
    const queue = new Queue<{ id: string }>(name, {
        connection: { url, maxRetriesPerRequest: 1, connectTimeout: 2000 },
        defaultJobOptions: {
            attempts,
            backoff: { type: "exponential", delay: 1000, jitter: 0.4 },
            removeOnComplete: 1000,
            removeOnFail: 1000,
        },
    });
    const worker = new Worker<{ id: string }>(
        name,
        async (job) => {
            const id = deliveryId.parse(job.data.id);
            const work = await outbox.begin(id);
            if (!work) return;
            if (work.attempts > attempts) {
                await outbox.finish(
                    id,
                    { status: "failed", reason: "attempt_limit" },
                    work.attempts,
                );
                return;
            }
            try {
                const outcome = await processWork(work);
                await outbox.finish(id, outcome, work.attempts);
            } catch (error) {
                const reason = failureCode(error);
                console.error(
                    JSON.stringify({
                        event: "delivery_failed",
                        id,
                        attempt: work.attempts,
                        reason,
                    }),
                );
                if (work.attempts >= attempts || job.attemptsMade + 1 >= attempts)
                    await outbox.finish(id, { status: "failed", reason }, work.attempts);
                throw new Error(reason);
            }
        },
        { connection: { url, maxRetriesPerRequest: null }, concurrency: 4, maxStalledCount: 2 },
    );

    const report = () => console.error("Queue connection or processing error");
    queue.on("error", report);
    worker.on("error", report);
    let closing = false;
    let timer: ReturnType<typeof setTimeout>;
    async function dispatch() {
        const rows = await outbox.due();
        for (const { id } of rows) {
            if (closing) return;
            const existing = await queue.getJob(id);
            if (!existing) await queue.add("delivery", { id }, { jobId: id });
            else if ((await existing.getState()) === "failed")
                await outbox.finish(id, { status: "failed", reason: "worker_stalled" });
        }
    }
    async function relay() {
        try {
            await dispatch();
        } catch {
            report();
        } finally {
            if (!closing) timer = setTimeout(relay, 1000);
        }
    }
    void relay();
    return async function close() {
        closing = true;
        clearTimeout(timer);
        await Promise.all([worker.close(), queue.close()]);
    };
}
