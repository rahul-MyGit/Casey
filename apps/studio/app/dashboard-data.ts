import { z } from "zod";

const text = z.string(),
    count = z.number(),
    flag = z.boolean();
const finding = z.object({
    path: text,
    line: count,
    severity: text,
    problem: text,
    evidence: text,
    fix: text,
    consequence: text,
    fingerprint: text,
});
const review = z.object({
    id: text,
    title: text.nullable(),
    number: count,
    status: text,
    reason: text.nullable(),
    head: text,
    receivedAt: text,
    analysis: z
        .object({
            summary: text,
            score: count.nullable(),
            partial: flag.optional(),
            diagnostics: text.array().optional(),
            rejected: z
                .object({
                    invalidAnchor: count,
                    lowConfidence: count,
                    unverified: count.optional(),
                    duplicate: count,
                })
                .optional(),
            findings: finding.array(),
        })
        .nullable(),
    coverage: z
        .object({
            total: count,
            reviewable: count,
            warning: text.nullable(),
            skipped: z.object({ path: text, reason: text }).array(),
        })
        .nullable(),
});
export const dashboard = z.object({
    admin: flag,
    more: flag,
    runs: review.array(),
    metrics: z.object({ pulls: count, total: count, score: count.nullable() }),
    account: z.object({
        platform: flag,
        remaining: count,
        key: z
            .object({ suffix: text, complexModel: text.nullish(), model: text, provider: text })
            .nullable(),
    }),
    settings: z.object({
        enabled: flag,
        confidence: count,
        gifs: flag,
        drafts: flag,
        sponsor: flag,
    }),
    policy: z.object({ rules: z.record(text, z.unknown()), warning: text.nullable() }),
    usage: z
        .object({
            provider: text,
            day: text,
            tokens: count,
            cost: count.nullable(),
            unknown: count,
        })
        .array(),
});
export type DashboardData = z.infer<typeof dashboard>;
export type Update = (path: string, method: string, body?: unknown) => Promise<void>;
