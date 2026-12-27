# Casey

Casey is a GitHub pull request reviewer in development. The goal is to help maintainers spot bugs, understand the impact of a change and review suggested fixes directly in GitHub.

## Local development

Use Bun 1.3.14, Node.js 22.23.2 and Docker Compose. Run from the repository root.

```sh
cp .env.example .env
bun install --frozen-lockfile
bun run infra:up
bun run dev
```

Open [Studio](http://127.0.0.1:4100) to check connectivity. No GitHub or AI credentials are required for this phase. The example password is for local development only.

| App     | Local port | Role                        |
| ------- | ---------- | --------------------------- |
| Studio  | 4100       | Next.js service status page |
| Gateway | 4101       | Dashboard API process       |
| Intake  | 4102       | Webhook receiver process    |
| Runner  | 4103       | Background worker process   |

Each app provides `/health` for liveness and `/ready` for dependency checks. Backends probe PostgreSQL on 54101 and Redis on 54102. Studio checks all three backends. GitHub events and review jobs are planned for later phases.

## Verification

Stop the dev processes before running the production smoke test. Leave Compose running.

```sh
bun run check
bun run smoke
bun run infra:down
```

Turborepo runs workspace tasks. Use `bun run lint`, `bun run typecheck`, `bun run test` and `bun run build` individually or `bun run format` to apply Biome fixes. The build generates the Prisma 8 contract from `packages/storage/src/prisma/contract.prisma`. Run `bun run db:generate` to refresh it separately. Compose retains local data in named volumes.
