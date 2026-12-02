# TG-01 — Direct Telegram bot-creation shortcut (spike)

## Batch identity

- Prompt: batch 5 / TG-01, plus Prompt 4 of
  `docs/merchant-ux-redesign-prompts.md` (direct-link spike behind a feature
  flag).
- Base SHA: `c5fddd623e7891b81d7bede89873497f02f727b2` — the merge of PR #19
  on `origin/main`, after PR #17. The Rebuild Staging dashboard reported this
  exact SHA from `/api/healthz` before this batch started.
- Branch: `feat/tg01-direct-bot-creation`
- Draft PR base: `main` at `c5fddd623e7891b81d7bede89873497f02f727b2`.
- Staging: Vercel project `nokmel-rebuild-staging` (team `ammarjab`). The
  approved strategy remains automatic Staging from `main` after the Vercel
  setup completes, with manual Production for the same approved SHA and a
  temporary protected Preview on request. PR #18 still targets the previous
  branch and is not part of this batch; automatic deployment from `main` is
  not claimed as verified here.
- No merge, deploy, migration, manager-webhook change, or feature launch.
  `TELEGRAM_DIRECT_CREATION_ENABLED` stays `false` unless an operator opts in
  for a reviewed Staging exercise.

## Why this is a UI-only spike

Telegram documents the link format:

```text
https://t.me/newbot/{manager_bot_username}/{new_username}?name={new_name}
```

The manager bot receives a `managed_bot` update when the user confirms the
native Telegram window. Nokmel's current acceptance contract does not bind a
bot from that update: `src/modules/channels/managed-bot-webhook.ts` only
establishes a new binding from the private `managed_bot_created` service
message, correlated to the exact attempt, authenticated manager, private
sender, suggested username and numeric bot ID. The same `managed_bot` update
can also accompany later changes, so it is not proof of a new creation or of
linking intent.

This batch therefore implements the web entry, the local username validation,
one-tap opening of the documented link, and the return/fallback surfaces. It
does **not** create a `managed_bot_attempt`, reserve a username, bind from a
`managed_bot` update, change the webhook contract, or claim that a bot is
linked. Changing that contract is a separate ChatGPT/product decision.

## Brand and UX references

- Kit extracted outside the application at
  `/tmp/opencode/package/tg01-kit/Nokmel_Deep_Sapphire_Brand_Kit_v2.0`
  (`Nokmel_Deep_Brand_Kit_v2.0.zip`). The kit is not committed.
- `04_DESIGN_TOKENS/nokmel.css` and `palette.json` were reviewed. The page
  reuses the existing semantic names in `src/ui/theme.css`; the kit CSS is
  not imported globally.
- The approved Completion Mark and Alexandria/Geist wordmark are reused from
  the existing shell (`UX-04`). No mark is redrawn and no Check icon replaces
  it.
- Primary action: light `#192B50` on white, dark `#A9BCE5` on `#192B50`
  (the existing `--action` / `--on-action` tokens). Secondary text links use
  the existing action/interaction tokens. Cards stay at 16px, controls at
  10px (the batch contract wins over the kit's 12px control corner), and the
  primary button is at least 44px tall.
- The username/URL surfaces use `dir="ltr"`; the page itself uses the
  existing logical-property RTL/LTR shell. Telegram button colors are not
  replaced by the web palette.

## Entry files (changed or added)

| File | Change |
|---|---|
| `src/shared/direct-creation.ts` | NEW — pure flag, username normalization/validation, display-name bounding and `t.me/newbot` builder. No DB/network access. |
| `src/i18n/direct-creation.ts` | NEW — AR/EN copy for the experiment, validation, fallback and payload note. |
| `src/ui/direct-creation-form.tsx` | NEW — Client Component: editable username, local validation, one primary button, popup-blocked fallback, current-path link. |
| `src/app/[locale]/app/stores/[storeId]/settings/telegram/direct/page.tsx` | NEW — server-rendered, auth/role/status/approval gates; reads the real store name; no writes. |
| `src/app/[locale]/app/stores/[storeId]/settings/telegram/page.tsx` | UPDATE — a feature-flagged experiment entry for owners when TG-01 is enabled. Existing panels and handlers are untouched. |
| `src/modules/channels/managed-bot-config.ts` | UPDATE — export the public manager username only; credentials remain in `managedBotConfig`. |
| `src/modules/channels/index.ts` | UPDATE — export the public purpose/username helpers. |
| `src/ui/theme.css` | UPDATE — a single page-local max width for the experiment; existing card/action/state tokens are reused. |
| `.env.example` | UPDATE — document `TELEGRAM_DIRECT_CREATION_ENABLED=false`. |
| `playwright.config.ts` | UPDATE — enable TG-01 only in the synthetic managed-bot E2E server; include the new spec. |
| `scripts/seed-e2e-managed-bots.ts` | UPDATE — add a synthetic member fixture for the owner-only read check. |
| `tests/unit/direct-creation.test.ts` | NEW — pure validation/link/flag tests. |
| `tests/browser/managed-bot-direct.spec.ts` | NEW — feature-flag entry, one-tap link, validation, fallback, purpose, owner/member/cross-store isolation, screenshots. |
| `tests/browser/auth.spec.ts` | UPDATE — proves the route is 404 when the flag is absent. |
| `docs/tg01-plan.md` | this file |
| `docs/evidence/tg01/*.png` | RTL/LTR, 320/360/390/768/1280, light/dark, plus the settings entry. |

## Reused modules and handlers (unchanged)

- `getStoreSettings` for the authorized store name/role/status read.
- `requireUserPage` for the authenticated page destination.
- `managedBotsEnabled`, `managedBotPurpose`, `managedBotUsername` for the
  existing environment and purpose contract.
- The current `ManagedBotPanel` path and `POST /api/stores/:storeId/managed-bots/:purpose`
  remain the linking path. No request body, API route, schema, CSRF check,
  operation key, attempt TTL, replay guard or webhook handler changed.
- `StateMessage`, the shared shell (`StoreHeader`, `StoreNav`), `ReturnSection`,
  the existing theme tokens and 44px action target.

## Data per screen (real reads; no new server state)

| Screen | Data displayed | Source |
|---|---|---|
| Telegram settings entry | experiment title, two purpose links, "no attempt" note | feature flag + managed-bot gate + owner/status from `getStoreSettings` |
| Direct-creation page | purpose, store display name (AR/EN fallback), public manager username, suggested username, current-path destination | `getStoreSettings`; public manager constant; random username suggestion generated on the server; no writes |
| Link payload | `manager`, `username`, `name` only | `src/shared/direct-creation.ts`; no token, store ID, owner ID or attempt ID |
| Fallback panel | current Telegram settings destination with `return=<purpose>#<anchor>` | existing route and section anchors |

The shared shell still carries only the store name/status and navigation. No
section tables, counters or analytics were added to the shell.

## Route map (this batch)

| From | To | Notes |
|---|---|---|
| Telegram settings, experiment entry | `/[locale]/app/stores/[storeId]/settings/telegram/direct?purpose=storefront` | only when TG-01 + managed bots + owner + approved purpose |
| Telegram settings, experiment entry | `.../settings/telegram/direct?purpose=merchant` | same gates; notification-bot approval for the merchant link |
| Direct page, primary action | Telegram native creation window | `https://t.me/newbot/<manager>/<username>?name=<name>`; one tap |
| Direct page, fallback/back | `.../settings/telegram?return=<purpose>#<anchor>` | current path, same store and section |
| Existing manager path | unchanged | `ManagedBotPanel`, attempts, confirmation and return links |

## Acceptance mapping

- Feature flag absent → direct route 404, no entry on Telegram settings, no
  change to the existing panels (browser test in the default build).
- Feature flag on + managed bots on + approved purpose + owner → entry is
  visible; the store name is prefilled; the username is editable and validated
  locally; the primary action opens exactly one Telegram URL with the
  documented shape.
- Invalid/empty username → primary action disabled, inline error, no window
  opened, no request sent.
- Popup blocked → visible warning and a direct anchor fallback; the fallback
  carries the same sanitized URL.
- Merchant purpose → `Nokmelnotif_bot`, a `...m_bot` suggestion, and a return
  link to `return=merchant#notifications-title`.
- Member or an owner of another store → 404, not a hidden-button-only denial.
- Current path → always available when the experiment is blocked, with the
  existing attempt/TTL/replay/link contract unchanged.
- RTL/LTR at 320/360/390/768/1280 light and dark → no horizontal scroll; the
  primary action is ≥44px; username and manager surfaces are LTR-isolated.

## Test commands (from `package.json`)

`pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:db` · `pnpm build` ·
`pnpm test:browser --project=chromium` (flag-off route) ·
`pnpm test:browser:managed-bot` (synthetic managed-bot fixtures, including
the direct-creation spec). The catalog project is not required by this page
and was not changed.

## Decision notes for review

1. **No attestation change.** The direct link creates a bot outside the
   manager's `managed_bot_created` service message, so this batch does not
   auto-bind it. The manager webhook, attempt correlation, TTL, replay guard
   and confirmation semantics are unchanged. A future binding contract needs
   an explicit proof of store/owner/purpose and a decision on the general
   `managed_bot` update.
2. **Stateless by design.** The shortcut does not create an attempt or reserve
   the suggested username. The existing 10-minute attempt remains the only
   linking path. This is why the page is a spike, not a replacement for the
   current path.
3. **Feature flag name.** `TELEGRAM_DIRECT_CREATION_ENABLED` is new and
   defaults to `false`; it is not set in Staging or Production by this batch.
   The existing `TELEGRAM_MANAGED_BOTS_ENABLED` and purpose approval flags are
   additional gates.
4. **Purpose scope.** Both `storefront` and `merchant` are supported so the
   manager, suggestion and return section stay purpose-scoped. The default is
   `storefront`; an unknown purpose is 404.
5. **Store name source.** The display suggestion uses the locale-specific
   store name when present, falling back to the store name, bounded to 48
   code points for the Telegram `name` query. Telegram remains the editor of
   the final display name.
6. **Local username validation.** The UI checks 5–32 Latin characters,
   initial letter, `a-z`, digits, underscore and a final `bot`; Telegram remains
   the authority on availability. The page does not claim to preflight a busy
   username.
7. **Tap/fallback.** The primary action is a real form submission that opens
   one new window; when the client blocks it, the same sanitized link is shown
   as an anchor. No second confirmation is added: Telegram's native approval
   is part of the journey.
8. **Entry placement.** The experiment entry is a secondary panel above the
   two existing bot panels, rendered only for the owner and only under the
   flag. It is intentionally not part of the shared shell and carries no
   counters.
9. **Not measured here.** Android/iOS payloads, real Telegram creation events,
   actual linked state and click-to-linked counts require approved Staging
   fixtures and a physical device. They remain NOT RUN and are not inferred
   from the browser simulation.
