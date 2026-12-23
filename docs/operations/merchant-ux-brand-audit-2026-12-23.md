# Merchant UX and brand conformance audit — 2026-12-23

## Baseline and scope

Audited main `638ad2e68c71f95a6e7291b97c6f1c26d37d5b84` against merchant dashboard master UX spec v1.0 (2026-12-19), approved PWA handoff v1.0, Deep Sapphire brand kit v2.1 FULL, and MD2-04-05 R3.1-Q FINAL (2026-12-18). The reference archive manifest was checked; its prototype index SHA-256 is `b4503da0e490f4710daca7b7ba667386cd5c70fc8e902d7cf56f6047706482c4`. The prototype is a synthetic reference, not deployed runtime evidence. No prototype source, merchant data, or private reference artifacts are copied into the repository.

This is an incremental conformance patch, not a dashboard rewrite, a new release approval, or a claim that every acceptance scenario has passed. Existing scope/roles/pilot feature flags and server write contracts are retained.

## Gap matrix

**Present** means implementation and corresponding regression coverage were identified during source review, not necessarily re-executed. **Fixed** means this branch changes the identified gap. **Pending** means evidence, independent work, or authorization is still required.

| Spec area | Status | Implementation / evidence path |
| --- | --- | --- |
| WP-A: app shell, four destinations, localized store identity, pending navigation, safe return and access | Present | `tests/browser/ux02-shell.spec.ts`; long-name menu and keyboard tests in `ux03-home.spec.ts` |
| WP-A: Home setup, next-step priority, real attention counts, paused/read-only states, no empty zero panels | Present | `tests/browser/ux03-home.spec.ts` |
| WP-A: desktop reading width | Fixed | Home content cap changed from 74rem to 60rem; long-name responsive regression checks the cap. |
| WP-B: quick product, category creation and recovery, original-language product fields | Present | `quick-product.catalog.spec.ts`, `category-create-recovery.catalog.spec.ts`, `product-edit-language.catalog.spec.ts`, canonical language migrations 0034–0036 and legacy fallback. |
| WP-B: original name direction and language in list/detail; mixed-direction category and price | Fixed | Isolate text with BDI; set lang only for resolved canonical nameLocale. Read projection only, no new writes or migration. Legacy content remains unresolved rather than guessed. |
| WP-B: gallery ordering, replacement, keyboard/rapid-save safety and cross-store access | Present | `product-gallery.catalog.spec.ts`; real upload acceptance remains governed by its own approved gate. |
| WP-C: single Orders list, count/filter parity, snapshot data, separate payment/fulfillment, proof and lost-response recovery | Present | `merchant-orders.catalog.spec.ts`, `order-workspace.catalog.spec.ts`, `payment-settings-recovery.catalog.spec.ts`, `ux04-settings.spec.ts`. |
| WP-C: two-way conversations, thread states, draft privacy, explicit retry, authorization | Present | `conversations.spec.ts`. Existing pilot/role restrictions retained; real Telegram proof is separate. |
| WP-D: settings progressive disclosure, storefront, payment, shipping groups, free/fixed/area pricing, recovery | Present | `ux04-settings.spec.ts`, `r05-zone-create.catalog.spec.ts`, `settings-edit-recovery.catalog.spec.ts`. The default-area buyer choice stays behind the existing staging delivery-pricing gate. |
| WP-D: shipping destination chip/input targets and keyboard recovery; share summary target | Fixed | 44px minimum touch targets, correct focus token, logical spacing, focus restored to the input when a chip is removed; responsive browser assertions. |
| WP-D: Telegram store/assistant status and managed-bot resume | Present / pending live proof | `managed-bot-direct.spec.ts`, `managed-bot-resume.spec.ts`, `ux04-settings.spec.ts`; do not bypass the controlled rollout or duplicate the merged PR #196 (5e80ff7). |
| PWA: installability, offline edits and safe recovery | Present / pending | `merchant-install.catalog.spec.ts`, `ux04-settings.spec.ts`; separate draft PR #199 addresses staging brand/PWA asset delivery and paused preview labeling. Real Android installed-app behavior remains to be confirmed. |
| Visual and merchant acceptance | Pending | Re-run integrated screenshot/device matrix and 3–5 merchant tests using the approved reference; retained tests are not a substitute for physical-device or real-merchant proof. |

## Brand conformance

- The existing light theme uses the kit v2.1 Deep Sapphire palette; Geist and IBM Plex Sans Arabic are the approved UI fonts. Preserve the explicitly tested merchant Calm Dark v2.2 override rather than undo a prior scoped decision. This is a deliberate existing-theme exception, not a claim that every dark token equals the older kit.
- Byte-for-byte match between existing approved kit artwork and repository light/dark wordmark SVGs and favicon. A new unit regression pins the three SHA-256 fingerprints. No logo recreation, image recoloring, or fabricated visual assets.
- The installable icon set is also governed by the PWA handoff; no unreviewed replacement of maskable assets.
- #199 is an independent asset-delivery correction. Do not treat source-file presence as evidence of deployed URLs responding correctly.

## Verification and release boundary

Local checks: TypeScript, affected-file ESLint, 4 architecture assertions, 3 brand hash assertions, focused catalog DB test against disposable PostgreSQL, and diff whitespace check passed. Five targeted Chromium browser scenarios passed locally (34.4 seconds): AR and EN canonical product editing, unresolved legacy price-only editing, long localized store-name header and desktop Home width, and shipping target geometry and keyboard focus recovery. These checks used disposable PostgreSQL and a locally booted app at the audited baseline. The subsequently merged, non-overlapping PR #196 is included in the integration base; CI must validate that combined revision. All changed browser scenarios are included in the normal repository CI suite.

No DB migrations, feature-flag flips, real merchant mutations, shared staging or production operations, Telegram linking, or direct deployment. This draft is for reviewed integration with current main per release policy. Full acceptance still needs green integrated CI, independent staging asset confirmation, actual mobile/PWA/Telegram tests, and merchant usability verification; keep release gates closed until independently satisfied.
