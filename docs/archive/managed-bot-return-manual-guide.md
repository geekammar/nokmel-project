# Manual acceptance guide — UX-01 resume and return (real device)

Browser automation covers the web resume states. Real Telegram and a real Android
device are required for the remaining acceptance items. Run this guide on the
Staging build with the approved linking flags, then record the results in the
batch report.

## Setup

1. Invite a test owner on Staging and sign in on an Android phone (Chrome or the
   Standalone PWA).
2. Enable `TELEGRAM_MANAGED_BOTS_ENABLED=true`, `TELEGRAM_LINKING_APPROVED=true`
   and `TELEGRAM_NOTIFICATION_BOT_APPROVED=true` on the approved Staging build only.

## Steps

1. Open the store workspace → Telegram store bot panel → **إنشاء بوت المتجر**.
2. Open the manager bot link; in Telegram tap **Start**, then create the bot with
   the suggested username.
3. Telegram shows the service message with the **العودة إلى نكمل** button.
4. Tap it. Expected: the same store opens at the **بوت المتجر على تيليجرام**
   section, showing «تم إنشاء البوت. الخطوة التالية: متابعة الربط من نكمل.»
   and a **متابعة ربط البوت** button. Never «connected» at this point.
5. Switch to another app for > 5 minutes, then return. Expected: the panel
   refreshes from the server without creating a new attempt.
6. Force-stop the browser, reopen, and visit the store again (or open the return
   link in a new tab). Expected: the same attempt is restored; no second attempt.
7. Sign out, then tap the Telegram return button again. Expected: a trusted login
   page opens, and after signing in the same store **and section** are restored.
8. Repeat for **إشعارات المتجر** (merchant path) and for English.
9. Let an attempt expire (10 minutes), return. Expected: an explicit
   «ابدأ محاولة جديدة» action with the steps, and it starts a fresh attempt.
10. A duplicate or late Telegram creation event must never create a second link
    or a second return message.

## Notes

- Real Telegram evidence (client, language, screenshots) must be recorded
  separately from browser automation.
- Do not claim a PASS without completing the steps on a real device.
