import { z } from "zod";

const id = z.number().int().positive().transform(String);
const revision = z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) });
const envelope = z.object({ installation: z.object({ id }), action: z.string().min(1).max(80) });
const pullRequest = envelope.extend({
    repository: z.object({ id }),
    number: z.number().int().positive().max(2147483647),
    pull_request: z.object({
        head: revision,
        base: revision,
        draft: z.boolean(),
        updated_at: z.iso.datetime(),
    }),
});

export const deliveryId = z
    .string()
    .regex(/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i)
    .toLowerCase();
const actions = [
    "opened",
    "reopened",
    "ready_for_review",
    "synchronize",
    "converted_to_draft",
    "closed",
];

export function parseEvent(event: string, body: unknown) {
    if (
        !["installation", "installation_repositories", "repository", "pull_request"].includes(event)
    )
        return null;
    const { installation, action } = envelope.parse(body);
    const base = { event, action, installationId: installation.id };
    if (event !== "pull_request") return { ...base, review: null };
    if (!actions.includes(action)) return null;
    const { repository, number, pull_request: pr } = pullRequest.parse(body);
    return {
        ...base,
        review: {
            repositoryId: repository.id,
            number,
            head: pr.head.sha,
            base: pr.base.sha,
            updatedAt: pr.updated_at,
            draft: pr.draft || action === "converted_to_draft",
        },
    };
}
export type Delivery = NonNullable<ReturnType<typeof parseEvent>>;
export type Review = NonNullable<Delivery["review"]>;
export type Work = {
    id: string;
    installationId: string;
    attempts: number;
    repositoryId: string | null;
    number: number;
    head: string;
    base: string;
};
export type Outcome = {
    status: "published" | "partial" | "skipped" | "superseded";
    reason: string;
};
