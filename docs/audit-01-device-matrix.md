# AUDIT-01 — Real-device and Telegram test pack

## Status

**NOT RUN / BLOCKED.** No physical Android or iOS device and no approved test
Telegram account/bot were available in this environment. The browser
simulations below are recorded separately and are not presented as physical
device acceptance.

## What was simulated (not physical acceptance)

| Engine | Profile | Actual viewport | DPR | Result |
|---|---|---:|---:|---|
| Chromium 159.0.8154.6 | Playwright `Pixel 5` | 393 × 727 CSS px | 2.75 | PASS for layout; touch emulation `maxTouchPoints=1` |
| WebKit 27.2 | Playwright `iPhone 13` | 390 × 664 CSS px (browser chrome reduced inner height) | 3 | PASS for layout; no horizontal overflow |
| Chromium | viewport matrix | 320, 360, 390, 768, 1280 | 1 | PASS across 64 page/theme/language checks |

Simulation evidence:

- `docs/evidence/audit01/pixel.json`
- `docs/evidence/audit01/pixel5-home-ar-light.png`
- `docs/evidence/audit01/pixel5-login-ar-light.png`
- `docs/evidence/audit01/webkit.json`
- `docs/evidence/audit01/webkit-home-{ar,en}-{light,dark}.png`
- `docs/evidence/audit01/webkit-order-{ar,en}-{light,dark}.png`
- `docs/evidence/audit01/webkit-login-ar-light.png`

The viewport meta now includes `viewport-fit=cover`, and the shell has
`env(safe-area-inset-bottom)` padding on the bottom navigation and main
content. In emulation the inset resolves to 0; real notch/home-indicator
clearance is still a physical-device check.

## Physical device checks to run

### Android (Chrome, Pixel-class)

1. Open the approved Staging URL, sign in as a merchant test owner.
2. Open a draft store, complete identity, category, product upload, save,
   publish, preview, shipping, wallet and Telegram attempt.
3. Rotate portrait/landscape; confirm no horizontal scroll at 320/360/390 CSS
   px and that the fixed bottom bar does not cover the focused field or the
   primary action.
4. Tap the Telegram manager link; allow the Telegram app to open. Press Start,
   create the suggested bot, then return to the browser. Confirm the same
   attempt resumes and the connection becomes active; reload/new tab while
   away and confirm no duplicate attempt.
5. Send a test order and confirm the merchant notification arrives; background
   the browser, return, and confirm the notification target and event counts
   are correct. Deny notification permission and confirm the explicit
   fallback/help state.
6. Focus the e-mail, phone, tracking and price fields; open the phone keyboard;
   confirm the field remains visible above the keyboard, the 16px input font
   does not auto-zoom, and the sticky action remains reachable.
7. Complete COD and wallet orders; confirm payment and fulfillment labels are
   distinct, and the wallet order never offers COD-only actions.
8. Interrupt the network during save; confirm the error is network-specific and
   the inputs are retained. Restore and retry.

### iOS (Safari/WebKit, iPhone with home indicator)

1. Repeat the merchant setup and order checks at the iPhone viewport.
2. Confirm the bottom navigation and sticky actions clear the home indicator
   with `viewport-fit=cover` and `env(safe-area-inset-bottom)`.
3. Open the Telegram link; return from the Telegram app; confirm focus and
   attempt state are restored, and the page does not reload into a blank state.
4. Enable/disable notifications at the OS level and verify the in-app state.
5. Test the phone keyboard on e-mail, phone and numeric fields; confirm no
   zoom and no field obscured by the keyboard.
6. Use browser back from order detail to list/home; confirm scroll and focus
   restoration.

## Acceptance criteria for the physical run

- A real Telegram connection row exists and the app shows the connected bot
  username; an expired attempt is not called connected.
- A real merchant notification and a real buyer receipt are delivered by the
  approved notification bot; failure/retry is visible and does not duplicate.
- 320/360/390 CSS px with the physical keyboard open: no horizontal scroll, no
  obscured primary action, controls remain ≥44px.
- iOS safe-area insets are non-zero and the bottom bar clears the indicator.
- The Telegram app open/return preserves the same attempt and does not create a
  duplicate.
- The real device screenshots and Telegram message IDs are added to the evidence
  folder; no bot token, session cookie or invitation token is committed.
