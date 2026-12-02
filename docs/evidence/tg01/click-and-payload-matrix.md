# TG-01 click and payload matrix

Local browser simulation on the synthetic managed-bot fixture. No real
Telegram account, bot, token, manager webhook or Staging deployment was used.

- Date: 2026-12-02
- Base: `c5fddd623e7891b81d7bede89873497f02f727b2`
- Fixture: `Store A`, owner `owner-a@example.test` (synthetic), managed-bot
  E2E server at `127.0.0.1:3102`.
- Feature flag: enabled only in `playwright.config.ts` for the managed-bot
  project; the default build server has no flag and returns 404.

## Click count from the Nokmel action

| Case | Nokmel action | Windows opened | Managed-bot API writes/reads | Telegram native approval | Binding result |
|---|---|---:|---:|---|---|
| Storefront, valid username | 1 tap on «إنشاء في Telegram» | 1 | 0 | NOT RUN (real client) | NOT ATTEMPTED — contract decision pending |
| Storefront, invalid username | button disabled, 0 taps possible | 0 | 0 | not reached | not reached |
| Storefront, popup blocked | 1 tap, client blocks the window | 1 attempt, 0 navigation | 0 | not reached | fallback anchor shown |
| Merchant, valid username | link built (payload assertion only) | not opened (assertion only) | 0 | NOT RUN | NOT ATTEMPTED |
| Android Telegram | not reached | — | 0 | NOT RUN | NOT RUN |
| iOS Telegram | not reached | — | 0 | NOT RUN | NOT RUN |

The browser test intercepts `window.open` to count the actual user-triggered
attempt and asserts that no `/api/stores/.../managed-bots/...` request is
made. This is a simulation, not proof of a real Telegram creation.

## Sanitized payload matrix

Only the manager username, the suggested bot username and the bounded display
name are sent. There is no token, store id, owner id, attempt id or challenge.

| Purpose | Manager | Example username | `name` | Constructed URL |
|---|---|---|---|---|
| Storefront | `@Nokmelxyz_bot` | `nkd_0af32807s_bot` | `Store A` | `https://t.me/newbot/Nokmelxyz_bot/nkd_0af32807s_bot?name=Store+A` |
| Merchant | `@Nokmelnotif_bot` | `nkd_0af32807m_bot` | `Store A` | `https://t.me/newbot/Nokmelnotif_bot/nkd_0af32807m_bot?name=Store+A` |
| Storefront, Arabic name | `@Nokmelxyz_bot` | `nkd_ab12cd34s_bot` | `متجر أ` | `https://t.me/newbot/Nokmelxyz_bot/nkd_ab12cd34s_bot?name=…` (URL-encoded) |
| Invalid username | — | `not a username` | — | no URL; action disabled |
| Wrong manager shape | — | valid username | — | no URL; builder returns `null` |

The suffix `s`/`m` is purpose-scoped; the `nkd_` prefix marks the direct
experiment. It is only a suggestion and is not reserved or persisted.

## Where the shortcut reached and where it could not

- Reached: the Nokmel web entry, the local username validation, one tap to
  the documented `t.me/newbot/...` URL, the Telegram native creation window
  boundary, a popup-blocked fallback, and the current-path return destination.
- Not reached: a real Telegram client, the native username-availability
  check, the `managed_bot` update, a verified creation event, and a linked
  bot. Nokmel cannot truthfully show "linked" from this shortcut without an
  approved attestation contract. The existing manager path remains the link
  path.
