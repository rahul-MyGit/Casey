# Casey

Casey reviews GitHub pull requests. It posts a summary, flags issues on changed lines and suggests fixes. When you push another commit, Casey updates the same summary.

## How it works

![Casey routes pending work from PostgreSQL through the outbox relay and Redis queue to the review worker](docs/casey.png)

1. **Intake** verifies the GitHub event and saves it in PostgreSQL with a record of the work to do.
2. The **outbox relay** reads pending work from PostgreSQL and adds each delivery ID to the Redis queue.
3. The **review worker** takes a job from the queue, uses its ID to load the details from PostgreSQL and asks Anthropic or OpenRouter to review the changes. It checks the findings and commit before posting to GitHub.

The relay and worker run in the same **Runner** process. The job queue and session cache share one Redis instance.

**Studio** shows review history, settings and usage. **Gateway** checks repository access and manages sign-in.

## Run locally

Install Bun 1.3.14, Node.js 22.23.2 and Docker Compose. From the project root, run the following commands.

```sh
cp -n .env.example .env
bun install --frozen-lockfile
bun run infra:up
bun run db:migrate
bun run dev
```

Open [Casey](http://localhost:3000) or check [service status](http://localhost:3000/status). You can explore the setup screen without credentials.

<details>
<summary>Connect GitHub and enable reviews</summary>

1. [Create a GitHub App](https://github.com/settings/apps/new). Use `http://localhost:3000/` for the homepage and setup URL, and `http://localhost:3000/api/v1/auth/callback` for the callback.
2. Forward the app’s HTTPS webhook to `http://127.0.0.1:4102/api/v1/webhooks/github`. Select JSON, set a webhook secret and subscribe to **Pull request** and **Repository** events.
3. Grant read access to **Contents** and **Metadata**, and read/write access to **Pull requests** and **Checks**.
4. Set the GitHub variables in your local `.env` using [the example file](.env.example). Generate `CASEY_KEY_SECRET` once with `openssl rand -base64 32`. Restart the app.
5. Sign in, install Casey on a test repository and refresh access. In **Settings**, add an Anthropic or OpenRouter key. As a repository admin, enable automatic reviews and open a pull request.

Casey sends diffs, nearby source from eligible changed files and repository rules to the selected provider. Large reviews use multiple requests. A separate call checks candidate findings. Incomplete reviews show no score. Enable reviews only where you have permission to share that code.

</details>

Casey saves progress after each stage. A malformed reply gets one retry at that stage. If a review stops early, Casey withholds the score and shows the reason in review history.

Each run defaults to 12 provider calls, 150,000 estimated tokens and $0.50 estimated spend. Set `CASEY_MAX_CALLS`, `CASEY_MAX_TOKENS` and `CASEY_MAX_USD` on the runner. The call limit includes retries. Cost estimates depend on available pricing and cannot guarantee a billing cap.

Run `bun run baseline` for an offline regression check. For a paid evaluation on synthetic changes, set `CASEY_EVAL_API_KEY` and run `bun run baseline --live`. The default is Anthropic Haiku 4.5. Override with `CASEY_EVAL_PROVIDER` and `CASEY_EVAL_MODEL`. Live results use line and keyword matching.
