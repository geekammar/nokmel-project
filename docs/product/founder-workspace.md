# Founder Workspace — product UX and architecture contract

Owner approved direction 2026-12-12; implementation slices require independent review. Baseline: main after PR #117 (`03bc09e0e9fcb9399e37da32c091dca9c1ca764f`). This is a design, not evidence of implemented functionality or permission to deploy. See [release policy](../operations/release-policy.md), [F02 contract](../features/merchant-discovery.md), [architecture](../architecture.md), [MFA](../operations/founder-mfa.md) and [audit](../operations/founder-audit-read.md).

## Product intent and scope
The Founder Workspace is the solo founder's daily operations and discovery tool, not a merchant dashboard and not an enterprise CRM. Optimize mobile-first workflows: identify what needs attention, find a merchant, record discovery/pilot evidence, find the linked store, control operations safely, investigate support and audit. Preserve the existing modular monolith and all F01/F02 contracts. No new paid service, public signup, billing engine, CRM automation, impersonation, customer data collection, AI BI or new commerce behavior.

## Verified current problems
- `admin/merchants/page.tsx` shows DISCOVERY_ATTENTION_LIMIT (20) as if it were a count even if the result is empty or unavailable. The projection is capped and can contain multiple reasons per profile; it does not provide an exact overall merchant count. Show returned item count only labeled as such, with “showing up to 20” or “showing 20; more may exist” at cap; render no numeric count on error. 0 is valid only on successful empty read.
- Long engineering-style introductions and repeated audit/limit notes obscure actions. The directory renders all seven filters before results; this is particularly costly on mobile. A shared PageHeader links to merchant home even for founder, and lacks stable workspace navigation. Merchant detail has tabs but competing long sections.
- Shared login has server-side role dispatch and mandatory founder MFA; separate entry is a UX improvement, not a substitute for authorization.

## Information architecture (target)
| Area | Route proposal | Primary task |
|---|---|---|
| Today / Overview | /[locale]/admin | Prioritized actionable attention, quick links to merchants/stores; operational facts only |
| Merchants | /[locale]/admin/merchants | Search, active/archived directory, follow-ups, prospects and pilots |
| Merchant detail | existing /admin/merchants/:profileId | Overview, journey, value, notes; commercial evidence in clearly labeled overview section or a tab only if a later reviewed route contract supports it |
| Stores | /[locale]/admin/stores | Existing store list/create capability moved from root, store state and existing control |
| Store detail | existing /admin/stores/:storeId | Setup/readiness, lifecycle, intake, invitations and Support Lite, scoped activity |
| Support | existing store detail, overview link | Support Lite only; no fake global support queue or impersonation |
| Activity | existing /admin/audit?scope=platform or scope=store&storeId=... | Explicit scope and bounded read, no unscoped audit |
| Analytics | future F03-defined route | Only after instrumentation and approved definitions; hide unavailable navigation until meaningful |
| Account/security | existing account/MFA operations | Language, sign-out, authorized MFA; no invented settings |

Mobile: compact header and persistent 3–4 destinations (Today, Merchants, Stores, More); More includes activity/account and later analytics. Desktop: sidebar with matching labels and active state. Support remains contextual under stores until evidence justifies a standalone index. Header does not expose merchant-home shortcut unless an authorized explicit workspace switch is separately justified. No dead links. Preserve localized routes and return-path safety, deep links, bounded cursors and query filters; language switching must preserve valid context including audit scope. No duplicate nested main/header landmarks.

## Screens and flows
1. Today: heading “اليوم / Today”, attention list from bounded F02 projection, clear empty/error/retry separately; quick links. No fabricated global counts, no inferred churn. If an attention row lacks a display name, show existing safe action label/link; any enrichment requires bounded authorized reads, not N+1 or new global joins without review.
2. Merchants: “التجار”/“Merchants”; primary “إضافة تاجر محتمل” action; search with accurate prefix behavior, results immediately after controls; date/segment/channel/pilot/archive/follow-up advanced filters collapsed by default, active filters visible as removable chips or count; accessible apply/reset; reset cursor on filter changes, preserve back navigation/page state. No-result vs no records vs unavailable states distinct. Display label, optional business name, research/pilot state, link status and due/next action; secondary timestamps/details on demand; do not conflate active research with active store.
3. Detail: one primary heading and status summary, explicit research/store separation; tabs Overview / Journey / Value / Notes; compact sections, progressive optional inputs, clear saved vs draft data. Existing sparse patches, locked context, stale-rebase acknowledgement and explicit commands preserved, commercial observation is not billing/payment access. Keep immutable evidence corrections/withdrawals, source and coverage visible.
4. Stores: compact list and existing cursor; lifecycle, configured intake, effective accepting orders and bot readiness separate. “نشط” alone does not mean accepts orders. Entry to store control and invitations; preserve confirmation, revision binding, new operation key for fresh decision, replay, GET refresh and fail-closed error. Support Lite confirmed vs unknown evidence; audit scope explicit. No batch dangerous actions.
5. Activity: read-only, filters collapsed where reasonable, explicit platform/store scope; no audit body/IDs/leakage.
6. Auth: dedicated localized /admin/login entry for founder and existing /login for merchant, shared password/MFA primitives and session controls. Founder-only role decision server-side, merchant attempt cannot create a founder session; preserve generic errors/rate limits/CSRF/origin checks, pending MFA, recovery, sign-out, step-up, session revocation and safe return paths. Keep existing valid sign-in/deep links compatible during cutover without bypass; do not duplicate identity storage. Consider route groups so login is outside protected shell, while every protected page and API retains its guard before streaming. Review QA-only firewall prefix coverage for new paths; no agent changes to WAF. Separate subdomain not required.

## Design system and implementation boundary
Reuse existing brand, primitives and tokens where suitable; introduce founder-scoped shell/nav, page heading, compact list/card, status, filters disclosure and empty/unavailable patterns. Avoid global CSS regressions in merchant experience; logical CSS properties for RTL, bidi-safe labels/values, readable Arabic copy written for business tasks, EN parity. Target 320/360/390/430px and desktop/tablet, no horizontal page overflow, touch targets ~44px, visible keyboard focus, semantic headings/labels, meaningful accessible names, contrast, appropriate aria-current and status announcements, reduced-motion. Do not make every screen a client component: server renders trusted projections, small interactive islands for controls; preserve no-store and authorization on data reads. No direct client DB access, new global cache, duplicate service or artificial count. Query limits, cursor integrity, actual session, audit immutability and module dependencies remain unchanged.

## Slices and sequencing — owner-approved 2026-12-12 pre-pilot reprioritization

F02-UX-R1/R2 is merged (#118, main `bd2c3cb7008a086331aa26e3de6277baea16c943`). Extract the existing-function redesign from F04 and deliver it before the first closed pilot. This is not approval to launch Production, start full F03/F04, or skip live QA gates.

- F02-UX-00A: read-only architecture/route/auth/component impact audit, file boundaries, migration and compatibility risks.
- F02-UX-00B: read-only mobile-first UX/visual design and task-flow audit for all existing Founder screens, screen/state specs, bilingual copy and usability acceptance. Parallel with 00A; Codex reconciles both.
- F02-UX-A: founder shell, scoped design primitives and navigation.
- F02-UX-B: dedicated founder login and existing auth lifecycle, separate implementation review; no weakening security.
- F02-UX-C: merchant directory/detail and existing discovery/evidence workflows.
- F02-UX-D: overview, stores, contextual support, activity and account/security using existing facts only.
- F02-UX-Q: integrated release candidate, security/responsive/browser regression and owner physical acceptance. Split independent implementation PRs only after contracts are approved.
- Pilot measurement readiness: separate read-only inventory of the minimum reliable metrics/events and real/test/unknown coverage; implement only explicitly approved essential gaps before pilot. No full F03 ingestion, migrations or analytics dashboard by default.
- Live QA closure: direct Telegram getWebhookInfo, authenticated QA tour, physical MFA/invitation/Android acceptance remain open and are tracked independently. Pre-pilot UI work may proceed in parallel; no Production or real pilot until required release/security/commerce gates and owner decision.
- Full F03 and F04 analytics/expansion deferred until pilot feedback; F04 must not repeat already delivered UX work.

Each batch: small independent Draft PR based on latest reviewed main, no merge by agents. Local isolated PostgreSQL/TLS tests as applicable; all required Foundation CI jobs on exact final head, keep existing tests and add regression coverage. Review agent independently reads diff, baseline code, tests and CI then repairs only confirmed findings on same draft; final Codex review before owner merge. No Staging/Production access for coding or review agents. Report to established Drive handoff folder `1r9TU89yg10qLDqRqrtmT3vTqmXlbs1z7` via existing rclone, verify SHA-256 readback, no secrets/PII. Report baseline/head, actual model, changed files, issue evidence, tests, exact run/job links, screenshots if safe, limitations and no merge/no shared environment changes. Stop on unavailable model or access; do not substitute silently.
