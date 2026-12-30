import { CustomError } from "@casey/runtime";
import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";
import { z } from "zod";

const githubId = z.number().int().positive().transform(String);
const account = z.object({
    id: githubId,
    login: z.string(),
    type: z.enum(["User", "Organization"]),
});
const installation = z.object({ id: githubId, account, suspended_at: z.string().nullable() });
const repository = z.object({ id: githubId, full_name: z.string(), private: z.boolean() });
export type Installation = z.infer<typeof installation>;
export type Repository = z.infer<typeof repository>;
export type Identity = { id: string; login: string };
export type Snapshot = { installation: Installation; repositories: Repository[] };

export interface Provider {
    exchange(
        code: string,
        verifier: string,
    ): Promise<{ token: string; user: Identity; ttl: number }>;
    accessible(token: string): Promise<Snapshot[]>;
    snapshot(id: string): Promise<Snapshot | null>;
}

export const credentials = z.object({
    GITHUB_APP_ID: z.string().regex(/^\d+$/),
    GITHUB_PRIVATE_KEY: z.string().min(1),
});

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const defaults = { log: quiet, request: { timeout: 10000 } };
const Client = Octokit.defaults(defaults);

export class GitHubProvider implements Provider {
    private app;
    constructor(
        keys: z.infer<typeof credentials>,
        private oauth?: { clientId: string; secret: string; callback: string },
    ) {
        this.app = new App({
            appId: keys.GITHUB_APP_ID,
            privateKey: keys.GITHUB_PRIVATE_KEY.replaceAll("\\n", "\n"),
            Octokit: Client,
        });
    }

    async exchange(code: string, verifier: string) {
        if (!this.oauth) throw new CustomError(503, "Login unavailable");
        const response = await fetch("https://github.com/login/oauth/access_token", {
            method: "POST",
            headers: { Accept: "application/json" },
            body: new URLSearchParams({
                client_id: this.oauth.clientId,
                client_secret: this.oauth.secret,
                code,
                code_verifier: verifier,
                redirect_uri: this.oauth.callback,
            }),
            signal: AbortSignal.timeout(10000),
        });
        const result = z
            .object({
                access_token: z.string().min(1),
                expires_in: z.number().int().positive().optional(),
            })
            .parse(await response.json());
        const token = result.access_token;
        const { data } = await new Client({ auth: token }).request("GET /user");
        const user = z.object({ id: githubId, login: z.string() }).parse(data);
        return { user, token, ttl: Math.min(result.expires_in ?? 28800, 28800) };
    }

    async accessible(token: string) {
        const client = new Client({ auth: token });
        try {
            const installs = await client.paginate("GET /user/installations", { per_page: 100 });
            const snapshots: Snapshot[] = [];
            for (const entry of installs) {
                const current = installation.parse(entry);
                if (current.suspended_at) continue;
                const rows = await client.paginate(
                    "GET /user/installations/{installation_id}/repositories",
                    { installation_id: entry.id, per_page: 100 },
                );
                snapshots.push({
                    installation: current,
                    repositories: repository.array().parse(rows),
                });
            }
            return snapshots;
        } catch (error) {
            if (error instanceof Error && "status" in error) {
                if (error.status === 401) throw new CustomError(401, "Sign in again");
                if (error.status === 403 || error.status === 404)
                    throw new CustomError(403, "GitHub access denied");
            }
            throw new CustomError(502, "Could not verify GitHub access");
        }
    }

    installationClient(id: string): Promise<Octokit> {
        return this.app.getInstallationOctokit(Number(id));
    }

    async currentPullRequest(installationId: string, fullName: string, number: number) {
        const [owner, repo] = fullName.split("/");
        if (!owner || !repo) throw new CustomError(502, "Invalid repository name");
        try {
            const client = await this.app.getInstallationOctokit(Number(installationId));
            const { data } = await client.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
                owner,
                repo,
                pull_number: number,
            });
            return {
                repositoryId: String(data.base.repo.id),
                head: data.head.sha,
                base: data.base.sha,
                draft: data.draft,
                state: data.state,
            };
        } catch (error) {
            if (error instanceof Error && "status" in error && error.status === 404) return null;
            throw new CustomError(502, "Could not check pull request");
        }
    }

    async snapshot(id: string) {
        try {
            const { data } = await this.app.octokit.request(
                "GET /app/installations/{installation_id}",
                { installation_id: Number(id) },
            );
            const current = installation.parse(data);
            if (current.suspended_at) return { installation: current, repositories: [] };
            const client = await this.app.getInstallationOctokit(Number(id));
            const rows = await client.paginate("GET /installation/repositories", { per_page: 100 });
            return { installation: current, repositories: repository.array().parse(rows) };
        } catch (error) {
            if (error instanceof Error && "status" in error && error.status === 404) return null;
            throw new CustomError(502, "Could not synchronize GitHub installation");
        }
    }
}
export type InstallationClient = Awaited<ReturnType<GitHubProvider["installationClient"]>>;
export function userClient(token: string): Octokit {
    return new Client({ auth: token });
}
