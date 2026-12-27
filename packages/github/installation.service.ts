import { CustomError } from "@casey/runtime";
import type { Storage } from "@casey/storage";
import type { Identity, Provider, Snapshot } from "./provider";

export type Principal = { user: Identity; token: string };
type RepositoryAccess = {
    id: string;
    fullName: string;
    private: boolean;
    installationId: string;
    workspaceId: string;
};

export class InstallationService {
    constructor(
        private storage: Storage,
        private provider: Provider,
    ) {}

    async reconcile(id: string) {
        // Only the installation's full GitHub inventory may remove shared repositories.
        const snapshot = await this.provider.snapshot(id);
        const client = await this.storage.pool.connect();
        try {
            await client.query("BEGIN");
            await client.query('UPDATE "Installation" SET active=false WHERE id=$1', [id]);
            await client.query('UPDATE "Repository" SET active=false WHERE "installationId"=$1', [
                id,
            ]);
            if (snapshot) {
                const { account, suspended_at } = snapshot.installation;
                await client.query(
                    `INSERT INTO "Workspace" (id,login,kind) VALUES ($1,$2,$3)
                    ON CONFLICT (id) DO UPDATE SET login=excluded.login,kind=excluded.kind`,
                    [account.id, account.login, account.type],
                );
                await client.query(
                    `INSERT INTO "Installation" (id,"workspaceId",active) VALUES ($1,$2,$3)
                    ON CONFLICT (id) DO UPDATE SET active=excluded.active,"workspaceId"=excluded."workspaceId"`,
                    [id, account.id, !suspended_at],
                );
                if (!suspended_at) {
                    await client.query(
                        `INSERT INTO "Repository" (id,"installationId","fullName",private,active)
                        SELECT id,$1,full_name,private,true FROM jsonb_to_recordset($2::jsonb) AS repo(id text,full_name text,private boolean)
                        ON CONFLICT (id) DO UPDATE SET "installationId"=$1,"fullName"=excluded."fullName",private=excluded.private,active=true`,
                        [id, JSON.stringify(snapshot.repositories)],
                    );
                }
            }
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    private async saveMemberships(user: Identity, snapshots: Snapshot[]) {
        const accounts = snapshots.map((item) => item.installation.account.id);
        await this.storage.db.orm.public.User.upsert({
            create: user,
            update: { login: user.login },
            conflictOn: ["id"],
        });
        await this.storage.pool.query(
            `WITH removed AS (
            DELETE FROM "Membership" WHERE "userId"=$1 AND NOT ("workspaceId"=ANY($2::text[])))
            INSERT INTO "Membership" ("userId","workspaceId")
            SELECT $1,id FROM "Workspace" WHERE id=ANY($2::text[]) ON CONFLICT DO NOTHING`,
            [user.id, accounts],
        );
    }

    async listRepositories(principal: Principal) {
        const snapshots = await this.provider.accessible(principal.token);
        const ids = snapshots.map((item) => item.installation.id);
        const existing = ids.length
            ? await this.storage.db.orm.public.Installation.where((row) => row.id.in(ids)).all()
            : [];
        const known = new Set(existing.map((item) => item.id));
        const grants = new Map<string, { fullName: string; private: boolean }>();
        for (const { installation, repositories } of snapshots) {
            if (installation.suspended_at) continue;
            if (!known.has(installation.id)) await this.reconcile(installation.id);
            for (const repo of repositories) {
                const key = [installation.account.id, installation.id, repo.id].join(":");
                grants.set(key, { fullName: repo.full_name, private: repo.private });
            }
        }
        await this.saveMemberships(principal.user, snapshots);
        const { rows } = await this.storage.pool.query<RepositoryAccess>(
            `
            SELECT r.id,r."fullName",r.private,r."installationId",i."workspaceId"
            FROM "Repository" r JOIN "Installation" i ON i.id=r."installationId"
            JOIN "Membership" m ON m."workspaceId"=i."workspaceId"
            WHERE m."userId"=$1 AND i.active AND r.active ORDER BY r."fullName"`,
            [principal.user.id],
        );
        return rows.flatMap((repo) => {
            const grant = grants.get([repo.workspaceId, repo.installationId, repo.id].join(":"));
            return grant ? [{ ...repo, ...grant }] : [];
        });
    }

    // Workers must resolve the actor's live session again before calling this guard.
    async authorizeRepository(principal: Principal, id: string) {
        const rows = await this.listRepositories(principal);
        const repo = rows.find((row) => row.id === id);
        if (!repo) throw new CustomError(403, "Repository access denied");
        const latest = await this.provider.snapshot(repo.installationId);
        if (
            !latest ||
            latest.installation.suspended_at ||
            latest.installation.account.id !== repo.workspaceId ||
            !latest.repositories.some((row) => row.id === id && row.full_name === repo.fullName)
        ) {
            throw new CustomError(403, "Repository access changed");
        }
        return repo;
    }
}
