# Nokmel — START HERE (Tier 0)

Read this file, root [AGENTS.md](../AGENTS.md), and the [module routing index](context/MODULE_INDEX.md). Do not ingest the whole repository, all docs, or the evidence archive.

Nokmel is a Telegram-first conversational commerce product: invited Starter merchants manage a store from a mobile-first dashboard/PWA; buyers shop via Telegram. Preserve tenant isolation, correct commerce and low friction. Current status is a dated snapshot: [Tier 1](project-status.md), not a release authorization.

## Read budget and workflow
1. Tier 0: task prompt + instructions + routing index; identify one primary module.
2. Tier 1: [DECISIONS](context/DECISIONS.md) and status; read only relevant architecture sections when changing boundaries or shared contracts.
3. Tier 2: one module card; follow only the required sibling module cards. Declare scope and dependency/security impact before editing.
4. Tier 3: inspect the exact source files, route handlers, schema/migrations and tests linked by the card; the paths are starting points, not an exhaustive call graph. Use targeted `git grep`, `rg`, imports/callers and `git diff`; do not guess APIs or write from stale spec. Read the applicable framework docs per AGENTS.md.
5. Tier 4: named historical evidence/requirements source only when necessary ([source register](context/SOURCES.md), [archive](archive/README.md)). For a product requirement not covered by the card, open the cited section of the approved spec.

Default budget: Tier 0 + relevant Tier 1 paragraphs + one card, about 1–3k tokens before code. Expand only with a reason (cross-module contract, auth/tenancy, migration, failure, ambiguous UX). Not a hard cap on verification. Never skip release policy or security checks to save tokens.

## Before and after work
- Verify branch/base and active PR overlap; do not switch or edit another agent's work. Parallel work: normally two agents, max three, disjoint ownership.
- Coding agents use draft PRs, no production/DB/provider writes. Heavy tests/builds on GitHub Actions, not VPS. Operational tasks must read [binding release policy](operations/release-policy.md#binding-owner-decision-discovery-starter-2026-12-26).
- Report scope, changed paths, exact SHA, tests and CI, acceptance distinction, blockers, docs changed, links; update module card if contracts/routes change and dated status if relevant. No secrets or customer PII.
- Release authority is repository release policy + explicit owner decisions; no stale handoff authorizes changes. GitHub is code truth; Drive supplies approved specs and dated evidence.
- Optional [Graphify evaluation](context/GRAPHIFY.md); no dependency on it.

Chat continuation: [Drive handoff folder](https://drive.google.com/drive/folders/1ztrQp-ETrhsuhYdH-t310nPPcJshyvUC) (private/access-controlled; no public-sharing changes).
