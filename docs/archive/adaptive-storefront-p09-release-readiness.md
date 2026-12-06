# P09 — Integration, compatibility and release readiness

**Status: PARTIAL.** Classic passed the automated purchase and recovery suites. Live Classic acceptance is open. Keep advanced rendering off by default. Cart Widget implementation remains deferred under [P08](../product/storefront/adaptive-storefront-p08-cart-widget.md).

## Release baseline

- Repository `geekammar/nokmel-project`, reviewed main `e46b73401afa87741b355ae9ec416280a55a691c` (merged P08 decision, PR #57). This includes the PR #45 product gallery and single-product Quantity Widget, PR #54 Rich product, and PR #56 Classic cart editor.
- On 5 December 2026 (Cairo), the protected Vercel QA `/api/healthz` returned HTTP 200 with that exact SHA. The Neon QA ledger had 19 migrations and one entry matching the hash and timestamp of migration `0018`.
- [Merged-baseline Foundation CI](https://github.com/geekammar/nokmel-project/actions/runs/47531012630) passed verify, PostgreSQL, catalog and managed-bot browser checks, and the QA deployment job. The browser suites exercise the Nokmel dashboard, without running a Telegram client.
- P09 adds a PostgreSQL regression journey using the existing synthetic Telegram transport fixture and a disposable database. No new migration is required.

## Integration and faults

| Acceptance | Automated evidence | Telegram client |
| --- | --- | --- |
| Classic browse → product → cart → checkout → COD receipt | PASS. `tests/db/channels.test.ts` places one COD order, exercises replay, and verifies the stored reservation and receipt intent. | NOT_TESTED in P09 |
| Classic Vodafone Cash | PASS. Channel tests cover payment selection, one set of transfer instructions, reference and screenshot evidence, and resumption. Payment and order tests check review and fulfillment gates. | NOT_TESTED in P09 |
| Rich product → Classic cart and checkout | PASS. Channel tests exercise real route handlers with the provider fixture, including native checkout, confirmed total and one order. | NOT_TESTED |
| Classic product → product Quantity Widget → Classic cart and checkout | PASS. P09 switches both pilot flags off while the fixture Widget is active. A delayed quantity change is refused and its replay deduplicated. The saved two units survive, the total including shipping is confirmed once, and the receipt survives navigation. | NOT_TESTED |
| Multi-item Cart Widget → checkout | DEFERRED under P08. | DEFERRED |
| Known API rejection and ambiguous successful send with lost response | PASS in injected channel cases. Known Rich/Widget rejection recovers to Classic. The ambiguous send test checks that replay does not send another Rich message or a duplicate Classic replacement, and `/simple` recovers without applying stale actions. | Unsupported-client display and recovery NOT_TESTED |
| Command, menu and deep-link recovery | PASS in fixture for menu registration and command/deep-link handling, including saved quote, locale and cart. Concurrent recovery blocks an old checkout confirmation until the active review is restored. | Menu discoverability and same-account cross-device behavior NOT_TESTED |
| Price, stock, shipping, duplicate actions and tenant isolation | PASS in channel and checkout suites. Covers changed price/shipping, last-stock contention, stale buttons and quotes, scoped orders and cart writes, and duplicate confirmation. | NOT_TESTED in P09 |
| Arabic/English, RTL, long product text and cart pagination | PASS for tested renderer payloads and fixture journeys. RTL flag, localized labels, text truncation and multi-page quantity editing are covered. | Actual RTL, light/dark theme, large fonts and readability NOT_TESTED |

Reproduced on the P09 change with `pnpm test` (98 PASS), `pnpm test:db` (120 PASS with an isolated PostgreSQL 18 database), and `pnpm typecheck` (PASS). The new rollback test checks one persisted order and one receipt in that fixture. No human task time, recovery rate or client message-clutter measurements were collected.

## Findings and gates

| Priority | Finding | Gate |
| --- | --- | --- |
| P0 | No purchase-blocking regression surfaced in the automated P09 suites. | Complete live Classic purchase acceptance before approving release. |
| P1 | Telegram Web in the available session requires sign-in. An authenticated client and real-device evidence were unavailable in this run. | Capture build SHA, client version, OS and result for the Classic purchase path on the target client. |
| P1 | Recovery independent of a hidden Rich/Widget message is covered by transport simulation. Actual command discovery and same-account use across devices are unverified. | Gate each optional surface on real client evidence and an approved one-bot pilot. |
| P2 | Multi-item Cart Widget benefit remains unmeasured. | Reopen under the matched-task criteria in P08 when evidence justifies it. |

## Live compatibility matrix

Record the exact client version, OS/build, language, direction, theme, text size and test SHA for each run. Use PASS, FAIL, PARTIAL or NOT_TESTED for each path. The legacy clients below are candidates when safely available.

| Client | Classic purchase and receipt | Rich product → Classic | Product Quantity Widget → Classic | Independent recovery |
| --- | --- | --- | --- | --- |
| Android, target current build | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Android, older available build | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| iOS, current and older available builds | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Telegram Desktop and macOS | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Web A and Web K | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Same account across two clients | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |

### Live acceptance checklist

Use only an approved QA bot and disposable store, catalog and buyer data. Use dummy wallet evidence without a real transfer.

1. In Classic, start a fresh session, browse a product with multiple images, switch photos, add it, and open the cart. In a multi-page cart, edit quantity and remove a line. Return to the summary. Check the line and order totals, shipping, and that the active cart message updates in place.
2. Place a COD test order. Tap confirm twice rapidly, then reopen My Orders and confirm that the order and its receipt appear once. Navigate back to the store and check the original receipt remains available.
3. Repeat with Vodafone Cash. Verify that the buyer gets one order message with the payment instructions, can resume the same order, can submit test proof, and gets a durable acknowledgement. Verify the appropriate merchant review state.
4. With a second disposable buyer or controlled fixture, change price, available stock or shipping during review. Verify changed values are surfaced before confirmation and an old confirmation does not create an order on obsolete terms.
5. On a separately approved isolated pilot, run Rich product and product Quantity Widget individually. Use Telegram’s standard bot menu on the same account from a second client where the advanced message is unavailable. Open `/simple` or `/cart` and resume checkout. Verify the same items, quantities, locale and active checkout, then check that old controls and delayed or duplicated actions do not change the order.
6. Repeat critical paths in AR and EN and check RTL layout, light/dark, larger fonts and long item names. Record elapsed time, task completion, number of new messages and recovery outcome. Capture redacted evidence and record which client actually executed each path.

## Release and rollback

- Review Classic release readiness after QA evidence is recorded. Keep `TELEGRAM_RICH_STOREFRONT_ENABLED` and `TELEGRAM_QUANTITY_WIDGET_ENABLED` off by default with an empty `TELEGRAM_STOREFRONT_PILOT_BOT_IDS`. A passing CI result alone does not authorize activation.
- For a separately approved pilot, record the baseline SHA and use one isolated bot with a Smart store, verified standard command menu and independent recovery. Exercise Rich product first. Evaluate the product Quantity Widget in its own window and confirm the bot receives `widget_query` updates before collecting evidence. Compare against the Classic baseline measured on the same tasks and clients.
- Stop on any lost cart, duplicate order, broken fallback, payment confusion or receipt loss. Disable the selected surface flag and remove the bot from the allowlist in the approved environment, verify its live SHA and health, then use `/cart` or `/simple` to check safe recovery and continued checkout. Preserve the evidence and orders.
- If an application rollback is needed, use the last verified QA deployment compatible with the current migration ledger. P06 documents the incompatibility of a code-only rollback across `0017`. Any protected alias change, production rollout or database recovery follows the release approval policy.
