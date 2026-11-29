# Nokmel | نكمل

Nokmel is a commerce workspace for merchants selling through chat. Its first release pairs a merchant dashboard with a Telegram storefront. The foundation provides a localized welcome page, brand primitives, an isolated transactional PostgreSQL adapter and CI.

## Run locally

The Node release is in .node-version and pnpm is pinned in package.json.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:3000. Arabic is the default and English is at /en. The welcome page and GET /api/healthz start without credentials. The health route reports liveness and the deployment SHA when configured.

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

Point TEST_DATABASE_URL at a fresh disposable PostgreSQL 18 instance on loopback and run pnpm test:db. GitHub Actions starts an isolated database for this check. The test creates and drops a probe table with a generated name.

DATABASE_URL is reserved for a pooled runtime connection with a least-privilege role and verified TLS. Use a direct DATABASE_MIGRATION_URL exclusively in an explicitly approved future migration workflow. P00 has no schema migrations.

See [architecture](docs/architecture.md), [feature group prompts](docs/opencode-prompts.md) and [delivery status](docs/delivery-status.md).
