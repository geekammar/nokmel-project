# UX-01 — استئناف ربط Telegram والعودة · Batch plan

DeepSeek execution batch. Decision ownership: ChatGPT (batch split, route/data architecture,
interaction and identity design, review). Product owner (publication decisions). This batch
implements UX-01 only, from the reviewed head below.

## Base

- **Base SHA**: `9ec7965f7831ffa9a7be11fe77c768b2ace1d2f0`
- **Base ref**: `fix/managed-bot-return-link` — head of Draft PR #12
  ("Return to Nokmel after Telegram bot creation"), the head this handoff (Prompt 1 of
  `docs/merchant-ux-redesign-prompts.md`, added by that commit) was written against.
  Not the newest arbitrary branch (`fix/vercel-telegram-ingress-routes` is newer and out of scope).
- **Branch**: `fix/ux01-resume-telegram-linking` (created from the base above).
- **Draft PR**: single change, stacked on `fix/managed-bot-return-link` per the established
  stacked-draft review pattern. No merge, no deploy, no migration, no Telegram/Vercel/Neon
  settings changes.

## Entry files (from the batch)

| File | Role |
| --- | --- |
| `src/ui/managed-bot-panel.tsx` | Client status panel rendered by both channel panels (storefront + merchant). Main edit surface. |
| `src/modules/channels/managed-bot-webhook.ts` | Managed-bot webhook; builds the Telegram return message + button. One-line URL change. |
| `src/app/api/stores/[storeId]/managed-bots/[purpose]/route.ts` | Status/start/provision POST endpoint. Read-only; verified, no change needed. |

## Reused components / services

- `TelegramChannelPanel` (`src/ui/telegram-channel-panel.tsx`) — host of the storefront panel;
  anchors `channel-title` / `notifications-title` stay the section context targets.
- `NotificationBotPanel` (`src/ui/notification-bot-panel.tsx`) — host of the merchant panel.
- `managedBotAttempt` / `provisionManagedBot` (`src/modules/channels/managed-bot-provisioning.ts`) —
  status read never creates an attempt; start is idempotent under lock (existing DB test proves
  concurrent starts share one attempt).
- `merchantRequest` + `requireUserPage` — server-side session, CSRF and owner checks stay on
  every read/write. Security is never button-hiding.
- Existing CSS semantic tokens in `src/ui/theme.css` (Deep Sapphire: navy `#192B50`,
  frost `#A9BCE5`, sapphire `#526CB5`, light `#F5F7FB/#FFFFFF`, dark `#111B2D/#202D44`,
  16px cards, 10px controls, 44px targets, logical properties, AR/EN fonts).
  The attached Deep Sapphire v2.0 archive (04_TOKENS_AND_CODE, 01_MASTER_VECTOR) is **not
  present in this environment**; the in-repo theme already implements the approved v2.0 tokens
  and is used as the reference. Recorded as a batch gap, not silently replaced.

## Screen data (current single-page workspace `/[locale]/app/stores/[storeId]`)

- Storefront panel state: attempt from `POST /api/stores/{storeId}/managed-bots/storefront`
  `{action:"status"}` — fields `id`, `expiresAt`, `managerLink`, `telegramUserId`,
  `telegramUsername`, `botUsername`.
- Merchant panel state: same endpoint with purpose `merchant` (anchor `notifications-title`).
- States: no attempt → awaiting Telegram start (`managerLink`) → bot created, linking pending
  (`botUsername`) → expired → forbidden/error. Creation state is never presented as connection.

## Changes (bounded to the batch)

1. `src/ui/managed-bot-panel.tsx`
   - One server `status` read on load, on `window` focus and on `document` visibilitychange to
     visible; polling only while an attempt is awaiting creation and unexpired; single-flight
     guard; no requests after unmount; polling stops at expiry (`expiresAt` compared in-tick).
   - Reload/new tab never creates an attempt (status-only read).
   - Clear success text when the bot was created and the next step is linking (AR/EN); keeps the
     current confirmation path (provision button) — creation ≠ connection.
   - Expiry state: explicit "start a new attempt" primary action + ordered step explanation (AR/EN).
   - On `forbidden` from a read (session gone / ownership changed / store switched) the panel
     drops the cached attempt so no stale data is displayed.
   - Keeps storefront/merchant labels, `dir="ltr"` bidi isolation for the Telegram account line.
2. `src/modules/channels/managed-bot-webhook.ts`
   - Return URL becomes `{origin}/{locale}/app/stores/{storeId}?return={purpose}#{anchor}`:
     still fixed-origin, server-derived from store + locale + purpose, no secrets. The query
     survives the login redirect so a session-less link restores store **and section**; the hash
     keeps native in-page scroll for authenticated returns. Failure to send the message stays
     independent of the committed creation (existing try/catch preserved).
3. Trusted login path (destination preservation)
   - New `src/http/return-path.ts`: strict `assertReturnPath` (relative `/{locale}/app/…` path,
     no scheme/host/backslash/control chars, optional `return=storefront|merchant` only, no hash).
   - `src/app/[locale]/_lib/page-session.ts`: `requireUserPage(locale, destination?)` →
     `/{locale}/login?next=<encoded>` when signed out.
   - `src/app/[locale]/app/stores/[storeId]/page.tsx`: passes its own path (+ validated
     `return` query) as the destination; renders the new `ReturnSection` client scroller when
     `return` is present. Store ownership remains verified by `getStoreSettings` on the page.
   - `src/ui/return-section.tsx`: scrolls to `#channel-title`/`#notifications-title` after mount
     (only when the hash was dropped through login), reduced-motion aware.
   - `src/app/[locale]/login/page.tsx` + `src/ui/login-form.tsx` + `src/app/api/auth/login/route.ts`:
     validate and pass `next` through; the API is the authoritative validator.
4. Tests
   - `tests/db/managed-bots.test.ts`: update the expected return URL; add a test that a failed
     return-message send does not roll back the committed creation and does not duplicate events.
   - `tests/unit/return-path.test.ts`: validator cases.
   - `scripts/seed-e2e-managed-bots.ts` + Playwright project `managed-bot` +
     `tests/browser/managed-bot-resume.spec.ts`: browser resume coverage (see below).
   - CI: new `managed-bot` job mirroring the catalog job (disposable DB, synthetic fixtures only).
5. Docs
   - `docs/managed-bot-return-manual-guide.md`: real-Android/Telegram manual acceptance guide
     (real device NOT RUN in this environment; guide attached as requested).
   - This plan file.

## Acceptance mapping

| Acceptance criterion | Evidence |
| --- | --- |
| One event → one notification; duplicate/late update never re-links | Existing DB test + new DB test (send-failure separation) |
| Return opens the same store + section with correct state | Browser test 5 (`?return=` through login + section scroller) |
| Session-less links pass a trusted login path | `assertReturnPath` unit tests + browser open-redirect checks |
| Store switch / session expiry shows no stale data | Panel drops attempt on `forbidden` (browser + code review) |
| Message-send failure independent of creation | New DB test |
| Reload/new tab never creates another attempt | Browser test 1 (same manager link after reload/new tab) |
| Direct creation link (Prompt 4) | NOT implemented in this batch (explicitly excluded) |

## Verification matrix (planned)

PASS/FAIL/NOT RUN split: browser simulation (Playwright chromium) vs real Telegram vs real
Android device. Real Telegram and real Android are NOT RUN here — only the manual guide is
attached. Screenshots RTL/LTR at 320/360/390/768/1280 CSS px, light + dark where supported.
