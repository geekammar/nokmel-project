# Agent instructions

Start with [START_HERE](docs/START_HERE.md) and the [module routing index](docs/context/MODULE_INDEX.md). Follow Tier 0–4 progressive context loading: open only the relevant module card, required shared contracts, source paths and tests. Treat archived reports as dated evidence. Update the relevant card when its contract or locations change.

For every release, Staging or operational task, read the binding **2026-12-26 Discovery Starter owner decision** in [release policy](docs/operations/release-policy.md#binding-owner-decision-discovery-starter-2026-12-26) before applying historical instructions. The owner authorized the Lead to review (including self-review) and merge after green CI, without a separate independent reviewer or routine owner approval. Render Staging auto-deploy is After CI Checks Pass. Preserve Production isolation and explicit Production approval; prefer a lean single-store invited pilot, not additional operational machinery.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
