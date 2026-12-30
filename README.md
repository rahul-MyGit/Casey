# Casey

Casey is a GitHub pull request reviewer in development. The goal is to help maintainers spot bugs, understand the impact of a change and review suggested fixes directly in GitHub.

## Local development

Use Bun 1.3.14, Node.js 22.23.2 and Docker Compose. Run from the repository root.

```sh
cp .env.example .env
bun install --frozen-lockfile
bun run infra:up
bun run db:migrate
bun run dev
```

Open [Studio](http://localhost:3000) for GitHub setup or [service status](http://localhost:3000/status) to check connectivity. Leaving the GitHub variables empty enables setup mode. The example password is for local development only.

| App     | Local port | Role                                   |
| ------- | ---------- | -------------------------------------- |
| Studio  | 3000       | Next.js setup and repository selection |
| Gateway | 4101       | Dashboard API process                  |
| Intake  | 4102       | Webhook receiver process               |
| Runner  | 4103       | Background worker process              |

Each app provides `/health` for liveness and `/ready` for dependency checks. Backends probe PostgreSQL on 54101 and Redis on 54102. Studio checks all three backends. Intake stores signed webhooks in PostgreSQL. Runner processes installation changes and checks PR eligibility through BullMQ.

## Connect a GitHub App

Use a separate development app and a test repository. Keep the same hostname throughout sign-in so the browser sends the login cookie back to Studio.

1. [Register a GitHub App](https://github.com/settings/apps/new) with homepage and setup URL `http://localhost:3000/`. Set the callback URL to `http://localhost:3000/api/v1/auth/callback`. Leave automatic authorization during installation off. Start login from Studio.
2. Forward HTTPS webhook deliveries only to `http://127.0.0.1:4102/api/v1/webhooks/github` with a development webhook relay. Enter its HTTPS URL in GitHub, set a random webhook secret, use JSON and keep SSL verification enabled.
3. For setup only, grant read-only Metadata and Pull requests permissions. For V1 reviews use the permissions below. Subscribe to **Repository** and **Pull request** events. Casey also receives the [installation and installation_repositories events](https://docs.github.com/en/webhooks/webhook-events-and-payloads).
4. Set `STUDIO_ORIGIN=http://localhost:3000` in the root `.env`. Add the app ID, URL slug, client ID, generated client secret, webhook secret and generated PEM private key using the variable names in `.env.example`. Store the key as a single quoted value with literal `\n` between PEM lines. Keep all credentials outside version control.
5. Restart `bun run dev`, continue with GitHub, and choose **Install Casey on GitHub**. Grant selected repositories, return to Studio and refresh access. For an organization installation, an owner may need to approve the request.

Gateway uses the [GitHub App user authorization flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) with single-use state and PKCE. Redis stores encrypted sessions for up to eight hours. Sign out to revoke the local session. The repository list intersects current user access with active installations. Selecting a repository verifies access again and does not enable automatic reviews.

### Permission rollout

| Stage                       | Additional permissions and events when the feature ships                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| V1 reviews                  | Read Contents and grant Pull requests write for publishing reviews. Enable Checks write only for check runs.                                                                                     |
| V2 indexing and diagnostics | Receive Push events on repositories with indexing enabled. Grant Actions read and subscribe to Workflow run for diagnostics. Request Contents write only for installations using approved fixes. |
| V3 conversation             | Subscribe to Issue comment and Pull request review comment for mentions. Enable the required comment permissions only when chat is enabled.                                                      |

## Delivery and recovery

Run `bun run db:migrate` before starting Intake or Runner. Intake verifies the signature over the raw request, validates the event and stores the delivery ID and any required work in one transaction. It returns HTTP 202 after commit and HTTP 204 for redeliveries or ignored events. A failed transaction can be retried using the same GitHub delivery ID.

Runner starts the relay when the GitHub App is configured. Every second it claims up to 32 outstanding records. Redis stores delivery IDs only. Missing jobs become eligible for dispatch again within 15 seconds. Four jobs can run concurrently per worker. Failures retry up to five total attempts with exponential backoff and jitter. Use `bun run queue:failed` to inspect the latest 50 terminal failures in PostgreSQL.

PR openings, reopens, pushes and transitions out of draft enqueue checks. Drafts skip review by default. Closed PRs always skip review. New revisions supersede older pending work. Runner rechecks installation access and the live base and head commits. Enabled repositories use the configured sponsor to analyze changes and publish a summary, inline feedback and a neutral check.

## Verification

Stop the dev processes before running the production smoke test. Leave Compose running.

```sh
bun run check
bun run test:integration
bun run smoke
bun run infra:down
```

Turborepo runs workspace tasks. Use `bun run lint`, `bun run typecheck`, `bun run test` and `bun run build` individually or `bun run format` to apply Biome fixes. The build generates the Prisma 8 contract from `packages/storage/src/prisma/contract.prisma`. Run `bun run db:generate` to refresh it separately. Compose retains local data in named volumes.

The crash test starts a disposable Redis container, kills a fixture worker and restarts Redis without persistence. Integration tests use local PostgreSQL and Redis with temporary fixtures and simulated GitHub responses. To verify a live installation, compare two users with different repository grants, remove one grant in GitHub and confirm access disappears on refresh. Suspend and uninstall the test installation and check webhook deliveries in GitHub.

## Review policy and diff limits

Grant Contents read to load `.reviewrc.json` from the exact base commit. An absent file uses empty rules. Invalid JSON, unknown settings and files above 8 KiB trigger a coverage warning. Each rule list accepts up to 20 entries of 300 characters each. Exclusions use Bun glob patterns on current and previous paths.

```json
{
  "code_style": ["Prefer async functions"],
  "architecture": ["Keep SQL out of controllers"],
  "security": ["Check resource ownership"],
  "performance": ["Avoid per-row queries"],
  "exclusions": ["fixtures/**"],
  "ci": { "install_directory": "apps/studio" }
}
```

Casey reads GitHub’s per-file unified patches. It budgets serialized input conservatively by UTF-8 byte count, with up to 12,000 bytes per chunk, 120,000 bytes per run and 20 chunks. Deletions, lockfiles, generated files, unavailable patches, API omissions and skipped ranges are recorded in coverage.

## Enable V1 reviews

1. Grant **Contents read**, **Pull requests write** and **Checks write** in the development app and approve the updated permissions for the installation. The worker posts comments and neutral check runs. It never checks out or executes PR code.
2. Generate a vault secret once with `openssl rand -base64 32`. Keep it in a secret manager and supply the same `CASEY_KEY_SECRET` to Gateway and Runner. Losing this secret makes saved keys unreadable. Before replacing it, remove saved keys and have sponsors re-enter them after both services restart.
3. Optionally set `ANTHROPIC_API_KEY` for five sponsored platform reviews per account, shared across repositories. One saved analysis spends one credit. Failed attempts can still incur provider charges. Abandoned reservations expire after one hour. A personal key takes precedence and bypasses credits. A rejected personal key must be rotated or removed. OpenRouter checks key validity at setup and model availability on the first completion.
4. In Studio select a repository, then **Settings**. Save a personal provider key and model if needed. A repository administrator can turn on reviews and choose drafts, confidence and GIFs. Saving enabled settings transfers sponsorship to the current administrator. Disable sponsorship before removing an administrator. Diffs including fork changes and base rules go to the selected provider. Restrict installation to repositories approved for that disclosure and set provider spending limits.
5. Optional operator-curated `CASEY_CELEBRATE_GIF` and `CASEY_FOCUS_GIF` accept static HTTPS GIF URLs for clean and flagged reviews. Both default to empty. No PR content goes to a GIF search service.

Open a test PR. Verify one summary links to its run, then redeliver the same event from GitHub App settings. The delivery ID should be ignored. Push a new commit and verify the summary updates, inline comments match changed lines and both revisions remain in history. Use **Rerun latest** as the sponsor for a fresh run on the same commit. Redelivery of a completed ID does not retry failed work.

**Usage** groups your calls per repository, provider and day. Costs use returned OpenRouter costs or an estimate of USD 1 per million input tokens and USD 5 per million output tokens for Claude Haiku 4.5. Other prices are unknown. Compare estimates to invoices. Failed requests without token counts contribute zero known tokens. Raw prompts and patches are transient. Summaries, evidence and fixes may contain private code and persist in PostgreSQL and GitHub.

## Packaged services and recovery

The Compose overlay builds four local service images with a shared network namespace. Studio and Intake publish loopback ports 3000 and 4102. Gateway and Runner stay internal. Use the default local ports and a URL-safe database password. Stop local app processes first. Keep the existing PostgreSQL and Redis volumes.

```sh
bun run infra:up
bun run db:migrate
docker compose -f compose.yaml -f compose.apps.yaml up -d --build
curl --retry 8 --retry-all-errors --retry-delay 1 -fsS http://localhost:3000/ready
```

Before migrations, pause webhook forwarding, stop application services and create a protected backup outside the checkout. Store the vault secret separately. For example, with an existing private backup directory, run the following.

```sh
umask 077
docker compose exec -T postgres pg_dump -U casey -Fc casey > "$HOME/backups/casey.dump"
docker compose exec -T postgres pg_restore --list < "$HOME/backups/casey.dump"
```

Rehearse restoration into an empty isolated database with `pg_restore --exit-on-error --no-owner`. Verify counts and pending outbox records before switching traffic. For compatible additive changes redeploy the previous image set together. For incompatible changes restore the matching backup and image set, reconcile GitHub deliveries after the backup timestamp and resume forwarding. Rebuild jobs from the database using a fresh dedicated Redis instance if needed. Sessions will require sign-in again.

Run `bunx playwright install --no-shell chromium` once and `bun run test:e2e` after building Studio. The browser tests use port 3010 and simulated responses. Run `bun run baseline` for a repeatable offline check. Fixture timings measure local validation and scoring only. Measure live provider latency, spend and false positives separately before production use.
