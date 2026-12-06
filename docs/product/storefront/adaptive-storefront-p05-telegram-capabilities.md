# P05 — Telegram storefront capabilities and recovery

Verified against the upstream documentation on 5 December 2026 (Cairo) and the Nokmel baseline `aea0024da91bac2facb6fb31571511ec80514e89`. The client acceptance lane is pending. Maintain Classic as the complete default while the client matrix is unverified.

## Documented contract

| Surface | Verified in the documentation | Live validation still needed |
| --- | --- | --- |
| Native | `sendMessage`, `sendPhoto`, `editMessageMedia` and inline callback keyboards. Telegram entity ranges use UTF-16 units. | Check arrow order and labels in both locales, photo→text fallback and purchase completion with advanced surfaces disabled. |
| Rich | `sendRichMessage` accepts `InputRichMessage` and separate inline markup. `editMessageText` accepts `rich_message`. The Rich schema documents headings, photo/media references, and `InputRichBlockSlideshow`/`RichBlockSlideshow`. | Check heading/price readability, uploaded photos, slideshow, edit and replacement, native controls and the exact presentation on an incompatible client. |
| Widget | Production Bot API supports `sendWidget` in private chats with protected content. HTML is fixed after sending. Bot-side state changes use `editMessageWidgetData`; a query arrives as `Update.widget_query` and is answered with `answerWidgetQuery`. Native caption/markup are documented. Telegram documents unsupported media with caption on unsupported apps. | Confirm whether caption, independent recovery and native buttons remain usable on each app/version. Test tap/query behavior, timeouts, replacement and focus. |
| Runtime limits | Widget HTML is limited to 32,768 UTF-8 bytes and 4,096 bytes zlib-compressed. QuickJS has no network access. Accessibility semantics and keyboard input are unavailable in the documented Widget runtime. The guide describes local resources, state budgets, query rate limits and a 15-second answer timeout. | Measure the final payload and confirm images, layout, runtime formatting, RTL, dark mode and failure handling on the actual app. Essential actions belong in independently reachable Native UI. |
| Recovery | Telegram documents `setMyCommands`, command scoping/localization and bot `start` deep links. Widget queries expose an authenticated user/action context. | Verify a discoverable menu and Native route even when the advanced item cannot be seen, plus continuation on the same account from a different client. A successful API response is delivery evidence only. A valid Widget interaction is evidence for that interaction, and no interaction leaves support unknown. |

Sources: [Telegram Bot API](https://core.telegram.org/bots/api) · [Bot API changelog](https://core.telegram.org/bots/api-changelog) · [Widget implementation and limits](https://core.telegram.org/bots/widgets) · [Bot deep linking](https://core.telegram.org/bots/features#deep-linking)

## Nokmel baseline and recommendations

- Existing Rich feature configuration can affect home, product and checkout review. The existing Widget selects quantity for one product. Keep using those fixtures to validate the provider contract. Scope future rollout to the intended screen and leave checkout, payment instructions, and receipts available as ordinary messages.
- The repository has `/simple`, `/menu`, and product deep links. P06 should add a discoverable recovery entry point independent of advanced content, restore the product/cart context, keep buyer Classic preference, and limit recovery links to navigation. Verify that recovery leaves checkout data and historical receipts intact.
- Distinguish explicit API rejection, which can take the existing Native fallback, from an ambiguous timeout, where the prior send might have succeeded. Observe active message replacement and verify one stored cart and at most one order across repeated callbacks or lost responses. Do not derive certainty about a device, future session or other device from the account's previous action.
- Recommend Classic for product, cart, and checkout by default. Pilot Rich product only after independent recovery and client validation pass. Consider the optional cart Widget after the Classic cart is complete, with an always reachable Classic cart and short Widget payloads.

## Protocol versus client evidence

Existing automated tests under `tests/unit/{channels,quantity-widget,render-rich}.test.ts` and `tests/db/channels.test.ts` exercise rendered payloads, gallery attachments, provider rejection, stale Widget messages, and cart writes through a fixture provider. They do not open a Telegram client. No live compatibility, command menu visibility, or cross-device recovery outcome was obtained in this spike.

## Isolated acceptance script

Run on an authorized disposable test bot and store with synthetic products and checkout data. Keep the normal rollout settings off. Record test bot and isolated deployment SHA without tokens, plus client version/OS, locale, theme, behavior and a redacted screenshot for each result.

1. Start Classic, open the product and switch photos. Add one unit. Open the cart and check the count, price and quantity.
2. In the isolated Rich fixture, inspect the headings, photos, slideshow and native actions. Edit and replace the active message. Capture what a client without Rich support shows, then enter Classic from a separate Native path.
3. In the isolated Widget fixture, inspect caption and native markup, submit one quantity change, verify the acknowledged result and read the persisted cart in Classic. Test a deliberately unavailable query response only inside the fixture. Open the message on an incompatible client and record what remains usable.
4. On two clients using the same test account, repeat a stale action and use the Native recovery entry. Verify the same cart and product where available, and preserve any earlier receipt. Use an isolated provider fault fixture to distinguish a known send rejection from a lost response, checking for duplicate screens and mutations.
5. Repeat key steps in Arabic and English and in light/dark mode. Label each surface and recovery path `PASS`, `FAIL`, `PARTIAL`, or `NOT_TESTED`. An API response alone never counts as a client pass.

| Client | Classic | Rich product | Widget | Independent recovery |
| --- | --- | --- | --- | --- |
| Android latest available | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Android older available | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| iOS latest available | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| iOS older available | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Telegram Desktop | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Telegram macOS | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Web A | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Web K | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |
| Same account on two different clients | NOT_TESTED | NOT_TESTED | NOT_TESTED | NOT_TESTED |

Rollout gate: demonstrate successful Classic recovery without depending on the Rich or Widget message, an accessible native purchase path, and no lost cart or duplicate order in the supported pilot combinations.
