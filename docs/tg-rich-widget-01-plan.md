# TG-RICH-WIDGET-01 — Rich Messages and Quantity Widget completion

## Batch identity

- Repository: `geekammar/nokmel-project`.
- Base: `f74c8fe` — merge of PR #31 on `origin/main` (after #29).
- Branch: `feat/tg-rich-widget-01`.
- Draft PR base: `main`. The product owner performs any merge.
- No feature flag, webhook subscription, QA deployment, Production deployment,
  migration or live bot was changed by this batch. Both renderer flags remain
  `false`; the Staging acceptance below is a plan, not an activation.

## Surface audit

| Surface | Real implementation | Activation condition | Automated coverage | Provider support |
|---|---|---|---|---|
| Native product card | `renderChannelView` photo/text product view and old-message reconciliation | none beyond an active store, active bot and published product | `tests/db/channels.test.ts`, `tests/unit/channels.test.ts` | Standard Bot API; accepted in previous Native work |
| Native order review | `renderChannelView` checkout review, quote snapshot and one confirm callback | none beyond checkout prerequisites | `tests/db/channels.test.ts`, `tests/db/checkout.test.ts` | Standard Bot API |
| Rich product card | `renderRichView` converts the already-rendered Native product card to Rich HTML; the Native keyboard is sent unchanged | `TELEGRAM_RICH_STOREFRONT_ENABLED=true` plus provider `sendRichMessage`/`editRichMessage`, non-simple session, eligible surface and no notice prefix | new unit and database tests below | Bot API documents `sendRichMessage` and `editMessageText(rich_message)`. Real client rollout is still a device verification item. |
| Rich order review | same renderer and keyboard path for `checkout/review` with a pending quote | same as Rich product card | new unit and database tests below | same as Rich product card |
| Quantity Widget | `sendWidget` with `allow_queries`, `answerWidgetQuery`, short `set:<revision>:<price>:<quantity>` query and the same server cart command | `TELEGRAM_QUANTITY_WIDGET_ENABLED=true`, provider methods present, product in stock, session `quantity`, active widget message | existing test plus new stock, price, old-message, other-buyer and rejection tests | Bot API documents `sendWidget`, `answerWidgetQuery` and `widget_query`. Production widgets are private-chat only. Real client rollout is a device verification item. |
| Native fallback | provider rejection and stale quantity paths replace the enhanced message with Native; `/simple` remains the explicit text-only switch and `/rich` restores eligibility | provider rejection, missing optional provider methods, stale widget, or explicit `/simple` | new rejection/fallback tests | Required provider methods (`sendMessage`, `sendPhoto`, `editMessageText`) |

The provider API names above were checked against the current Telegram Bot API
reference (`sendRichMessage`, `editMessageText`, `sendWidget`,
`answerWidgetQuery`, `WidgetQuery` and the Rich HTML/Widget guides). This proves
the documented API surface, not that every installed Telegram client has the
rolling Widget/Rich rollout. That remains a physical-device check.

## Confirmed gaps and fixes

1. **Widget quantity control was not widget-safe.** Telegram removes
   `input`, `select` and `textarea` controls from widgets. The old widget
   rendered `<input type="number">`, so the quantity control could be absent
   and the script could fail. The widget now renders a button-only `− / count /
   +` stepper, keeps the value in a `<span>`, and has no form control.
2. **Widget had no caption and hard-coded a web color.** Apps without Widget
   support showed only unsupported media. The widget now sends a plain caption
   with the product name and current price, and uses the Telegram theme
   variables for buttons and text instead of the dashboard palette.
3. **Widget relied on `Intl`.** The widget sandbox is QuickJS and is not the
   browser; `Intl.NumberFormat` is not guaranteed. Price and total are now
   formatted with the same EGP text used by Native.
4. **Stale Widget queries answered invisibly.** A changed price, changed stock,
   changed revision or stale widget returned `unavailable` and left the buyer
   on the old bubble. A query that belongs to the current widget now bumps the
   navigation revision, replaces the widget with a Native product card and
   prefixes the reason. A query from an old message or another buyer still only
   gets the stale answer and cannot mutate the cart.
5. **Rich rejection permanently degraded the session.** The old fallback set
   `simpleView=true`, which disabled both Rich and Widget and changed later
   product cards to text. The fallback now replaces the rejected message with
   Native (including the photo when available) and leaves `/simple` as the
   buyer's explicit choice.
6. **Arabic Rich messages did not set `is_rtl`.** `renderRichView` used a
   direction mark, but the Rich payload now also sends `is_rtl: true` for
   Arabic so structured content is laid out correctly.
7. **Native/Rich consistency was not tested.** New tests compare the Native and
   Rich product card and review totals, payment state, customer lines and
   action labels. The Rich path receives the Native keyboard unchanged.
8. **Widget/Rich rejection and stale paths were not tested.** New database
   tests cover provider rejection for send and edit, stock rejection, changed
   price, an old message, an other buyer, duplicate delivery and fallback
   without losing the cart or session.

## Test evidence (simulation)

All repository checks are simulations with deterministic provider fixtures and
a disposable PostgreSQL database. They are not live Telegram acceptance.

Commands:

```sh
pnpm lint
pnpm typecheck
pnpm test
TEST_DATABASE_URL=postgresql://... pnpm test:db
pnpm build
```

Focused checks:

```sh
pnpm exec vitest run tests/unit/render-rich.test.ts tests/unit/quantity-widget.test.ts tests/unit/channels.test.ts
TEST_DATABASE_URL=postgresql://... pnpm exec vitest run tests/db/channels.test.ts
```

Results on the batch head (simulation only):

| Check | Result |
|---|---|
| `pnpm lint` | PASS — 0 errors, 12 existing warnings; 4 architecture tests passed |
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS — 20 files, 76 tests |
| `pnpm test:db` | PASS — 15 files, 104 tests |
| `pnpm build` | PASS |
| Focused unit (`render-rich`, `quantity-widget`, `channels`) | PASS — 12 tests |
| Focused channel database suite | PASS — 19 tests |

The final CI links and exact head are recorded in the Draft PR and batch report.

## Staging Android acceptance plan

The live activation is intentionally not started here. Native acceptance on QA
(TG-ACCEPT-01) must finish first, and the owner must approve the enhanced run.
Use one approved Staging store and a dedicated storefront bot; do not reuse a
Production bot.

### Required flags and setup order

1. Keep `TELEGRAM_RICH_STOREFRONT_ENABLED=false` and
   `TELEGRAM_QUANTITY_WIDGET_ENABLED=false` while the Native run is completed.
2. Create or verify the dedicated Staging storefront bot and synthetic catalog
   (product with image, price, stock, a second product, a shipping zone).
3. Enable `TELEGRAM_RICH_STOREFRONT_ENABLED=true` first. Do not enable the
   Widget flag yet. Start a fresh buyer session (or `/rich`) and run R-01/R-02.
4. Turn Rich off, enable `TELEGRAM_QUANTITY_WIDGET_ENABLED=true`, and verify the
   storefront bot webhook subscribes to `widget_query`. If the bot was linked
   before this flag was enabled, create a fresh dedicated test bot or repeat
   the approved link/webhook setup; toggling the flag alone does not add
   `widget_query` to an already-installed webhook.
5. Run W-01/W-02/W-03, then run the fallback cases. Keep both flags off after
   the exercise unless the owner explicitly approves a longer Staging window.

### Test order and expected result

| # | Test | Expected |
|---|---|---|
| R-01 | Rich product card in AR and EN | Rich HTML shows the same name, description, current price, availability and cart state as Native; the inline keyboard has the same Add/Cart/Ask/Back/Share actions; no duplicate message on a normal edit |
| R-02 | Rich review with COD | Same lines, subtotal, shipping, total, payment state, customer data and confirm action as Native; one confirm creates one order and one receipt |
| R-03 | Rich provider rejection | The product/review is replaced by Native without losing cart, address or navigation context; the next navigation still works |
| W-01 | Widget quantity below/at stock | `− / count / +` works without a keyboard; the count and total change; saving writes one absolute cart quantity and the refreshed card shows the same count |
| W-02 | Widget above stock | The widget answers unavailable, no cart write occurs, and a refreshed Native card shows the current stock and a clear reason |
| W-03 | Changed price or old message | No cart write; the old widget is replaced by a refreshed Native card; stale buttons from the old message do nothing; a different buyer cannot use the widget |
| W-04 | Widget provider rejection | Native product card remains usable, cart is intact, and no order is created by the fallback |
| N-01 | Return to Native | `/simple` produces the full text Native path; `/rich` restores eligibility; disabling the flag returns new sessions to Native; the cart and order history are unchanged |

### Evidence and device data

Record Android model, Android version, Telegram version, client language,
surface (Native/Rich/Widget), store and bot aliases only (never tokens), exact
time, expected/actual result, and screenshots or a short screen recording.
Capture both success and fallback evidence. Browser fixtures are not a
substitute for this table.

### Blockers and decisions

- Native QA acceptance and owner approval are prerequisites; Rich/Widget remain
  off until then.
- The dedicated Staging storefront bot and its `widget_query` subscription are
  an operator prerequisite.
- Real Telegram client rollout of Rich Messages and Widgets is not proven by
  the Bot API documentation or by these fixtures.
- Do not change Production, the QA alias, existing webhooks or shared feature
  flags as part of this batch.
