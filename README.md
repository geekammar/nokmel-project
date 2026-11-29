# Nokmel | نكمل

Nokmel is a commerce workspace for merchants selling through chat. Its first release pairs a merchant dashboard with a Telegram storefront. The foundation provides a localized welcome page, brand primitives, an isolated transactional PostgreSQL adapter and CI.

## Run locally

The Node release is in .node-version and pnpm is pinned in package.json.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:3000. Arabic is the default and English is at /en. The welcome page and GET /api/healthz start without credentials. The health route reports liveness and the deployment SHA when configured.

## Identity and invitations

P01 adds invited merchant onboarding. There is no public signup. A platform admin creates a draft store, issues a single-use invitation and shares the generated link. Invitation tokens live in the URL fragment, are hashed at rest and expire within seven days. Sessions are opaque, hashed at rest, revocable and set in secure cookies in production.

Apply migrations, then bootstrap the first platform admin once:

```sh
DATABASE_MIGRATION_URL=postgresql://... pnpm db:migrate
BOOTSTRAP_ADMIN_EMAIL=admin@example.com pnpm admin:bootstrap < /secure/path/password
```

The bootstrap command refuses to run after a platform admin exists. Pass the password on stdin or in BOOTSTRAP_ADMIN_PASSWORD; the script never prints it.

## Verify

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
pnpm audit
```

Point TEST_DATABASE_URL at a disposable PostgreSQL 18 instance on loopback and run pnpm test:db. The database tests create and drop isolated databases on that server, including a clean migration run. GitHub Actions starts an isolated database for this check.

DATABASE_URL is reserved for a pooled runtime connection with a least-privilege role and verified TLS. Use the direct DATABASE_MIGRATION_URL only for the explicit migration and bootstrap commands. Set APP_ORIGIN to the public origin so invite links and origin checks use the deployed host.

See [architecture](docs/architecture.md), [feature group prompts](docs/opencode-prompts.md) and [delivery status](docs/delivery-status.md).
