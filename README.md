<p align="center">
  <img src="public/images/querylens.png" alt="QueryLens logo" width="96" height="96" />
</p>

<h1 align="center">QueryLens</h1>

<p align="center">
  Read-only PostgreSQL performance monitoring, in one self-hosted app.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="https://querylens-site.pages.dev/concepts/architecture/">Architecture</a>
</p>

---

## What it does

- **Registers databases** and tests each connection before saving it; passwords
  are stored encrypted.
- **Collects statistics** from PostgreSQL system views (`pg_stat_database`,
  `pg_stat_activity`, tables, indexes and `pg_stat_statements`) on a fixed
  schedule, over read-only sessions.
- **Stores every collection unchanged** as an immutable snapshot, limited to the
  registered database, with optional retention (`SNAPSHOT_RETENTION_DAYS`).
- **Shows a dashboard** for each database: headline figures, charts and short
  tables in plain language, plus a health page for QueryLens itself.

## Quick start

Requires Docker with Compose.

```bash
cp .env.example .env    # set POSTGRES_PASSWORD, the four secrets and APP_ORIGIN
docker compose up --build -d
docker compose run --rm migrate node scripts/create-admin.js --name "Ada Lovelace" --email ada@example.com
```

Open `http://localhost:8000` and sign in.

## Local development

Requires Node.js 22+, pnpm 11 and a PostgreSQL database.

```bash
pnpm install
cp .env.example .env.development.local    # point DATABASE_URL at your database
pnpm exec dotenv run -f .env.development.local -- drizzle-kit migrate
pnpm create-admin --name "Ada Lovelace" --email ada@example.com
pnpm dev                                  # server + Tailwind watcher
```

`pnpm typecheck` checks types; `pnpm build` and `pnpm start` run the production
build. See the
[configuration reference](https://querylens-site.pages.dev/reference/configuration/)
for every setting.

## Documentation

The full documentation lives at
**[querylens-site.pages.dev](https://querylens-site.pages.dev)**.

| Section                                                                           | Covers                                                                                            |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Getting started](https://querylens-site.pages.dev/getting-started/introduction/) | Docker quick start, local development, first run and monitored database access                    |
| [How it works](https://querylens-site.pages.dev/concepts/architecture/)           | Architecture, request pipeline, collection cycle, storage, sessions, health and the web interface |
| [Guides](https://querylens-site.pages.dev/guides/register-a-database/)            | Everyday tasks, extending QueryLens, migrations and deployment                                    |
| [Reference](https://querylens-site.pages.dev/reference/configuration/)            | Configuration, HTTP API, data model, collected views, error pages, security and design system     |

## Built with

Node.js 22 · TypeScript · Hono · PostgreSQL with Drizzle ORM · Tailwind CSS v4 ·
Alpine.js · Docker
