import { Billing } from "@casey/ai";
import { type Principal, userClient } from "@casey/github";
import { OutboxService } from "@casey/queue";
import { policyAt, type Settings } from "@casey/review-engine";
import { CustomError } from "@casey/runtime";
import type { AuthService } from "./auth.service";
export class DashboardService {
    constructor(
        private auth: AuthService,
        private client = userClient,
    ) {}
    async access(actor: Principal, id: string, admin = false) {
        const repository = await this.auth.installations.authorizeRepository(actor, id);
        const [owner, repo] = repository.fullName.split("/");
        if (!owner || !repo) throw new CustomError(409, "Repository changed");
        const api = this.client(actor.token);
        const { data } = await api.rest.repos.get({ owner, repo });
        if (String(data.id) !== id || (admin && !data.permissions?.admin))
            throw new CustomError(403, "Repository administrator required");
        return {
            api,
            owner,
            repo,
            repository,
            branch: data.default_branch,
            admin: Boolean(data.permissions?.admin),
        };
    }
    async overview(
        actor: Principal,
        id: string,
        page: number,
        days: number,
        run?: string,
        number?: number,
    ) {
        const { api, owner, repo, repository, branch, admin } = await this.access(actor, id);
        const db = this.auth.storage.pool;
        const scope = [id, repository.installationId];
        const from =
            ' FROM "ReviewRun" r JOIN "WebhookDelivery" d USING(id) WHERE r."repositoryId"=$1 AND d."installationId"=$2';
        const runs = await db.query(
            `SELECT r.id,r.title,r.author,r.status,r.reason,r.head,r.number,d."receivedAt",r.analysis::json,r.coverage::json` +
                from +
                ` AND ($3::text IS NULL OR r.id=$3) AND ($4::integer IS NULL OR r.number=$4) ORDER BY d."receivedAt" DESC,r.id DESC LIMIT 21 OFFSET $5`,
            [...scope, run ?? null, number ?? null, (page - 1) * 20],
        );
        const metrics = await db.query(
            `SELECT count(*)::int AS total,count(distinct number)::int AS pulls,round(avg((analysis::json->>'score')::int) FILTER (WHERE (analysis::json->>'partial')::boolean IS NOT TRUE))::int AS score` +
                from,
            scope,
        );
        const settings = await db.query(
            'SELECT enabled,drafts,confidence,gifs,"userId"=$3 AS sponsor FROM "ReviewSetting" WHERE "repositoryId"=$1 AND "installationId"=$2',
            [...scope, actor.user.id],
        );
        const usage = await db.query(
            `SELECT to_char(c."createdAt",'YYYY-MM-DD') AS day,c.provider,sum(c.input+c.output)::int AS tokens,sum(c.cost) AS cost,count(*) FILTER(WHERE c.cost IS NULL)::int AS unknown FROM "ModelCall" c JOIN "ReviewRun" r ON r.id=c."runId" JOIN "WebhookDelivery" d ON d.id=r.id WHERE r."repositoryId"=$1 AND d."installationId"=$2 AND c."userId"=$3 AND c."createdAt">=CURRENT_DATE-($4::int-1) GROUP BY 1,2 ORDER BY 1 DESC`,
            [...scope, actor.user.id, days],
        );
        const policy = await policyAt(api, { owner, repo }, branch);
        return {
            metrics: metrics.rows[0],
            runs: runs.rows.slice(0, 20),
            more: runs.rows.length > 20,
            settings: settings.rows[0] ?? {
                enabled: false,
                drafts: false,
                confidence: 0.75,
                gifs: false,
                sponsor: false,
            },
            admin,
            usage: usage.rows,
            policy,
            account: await new Billing(this.auth.storage, actor.user.id).account(),
        };
    }
    async settings(actor: Principal, id: string, options: Omit<Settings, "userId">) {
        const { repository } = await this.access(actor, id, true);
        await this.auth.storage.pool.query(
            `INSERT INTO "ReviewSetting" ("repositoryId","installationId","userId",enabled,drafts,confidence,gifs) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT ("repositoryId") DO UPDATE SET "installationId"=$2,"userId"=$3,enabled=$4,drafts=$5,confidence=$6,gifs=$7`,
            [
                id,
                repository.installationId,
                actor.user.id,
                options.enabled,
                options.drafts,
                options.confidence,
                options.gifs,
            ],
        );
    }
    async rerun(actor: Principal, id: string, number: number) {
        const { repository, owner, repo, api } = await this.access(actor, id, true);
        const { installationId } = repository;
        const {
            rows: [settings],
        } = await this.auth.storage.pool.query(
            'SELECT drafts FROM "ReviewSetting" WHERE "repositoryId"=$1 AND "installationId"=$2 AND "userId"=$3 AND enabled',
            [id, installationId, actor.user.id],
        );
        if (!settings) throw new CustomError(403, "Review sponsor required");
        const { data } = await api.rest.pulls.get({ owner, repo, pull_number: number });
        if (
            data.state !== "open" ||
            String(data.base.repo.id) !== id ||
            (data.draft && !settings.drafts)
        )
            throw new CustomError(409, "Pull request unavailable");
        await new OutboxService(this.auth.storage).accept(crypto.randomUUID(), {
            event: "pull_request",
            action: "manual",
            installationId,
            review: {
                repositoryId: id,
                number,
                head: data.head.sha,
                base: data.base.sha,
                draft: Boolean(data.draft),
                updatedAt: data.updated_at,
            },
        });
    }
}
