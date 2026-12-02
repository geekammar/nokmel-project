# AUDIT-01 — Screen map and overlapping functions

## Journeys

```mermaid
flowchart LR
  Admin[Admin console<br/>/admin] -->|create draft| AdminStore[/admin/stores/:id/]
  AdminStore -->|issue invitation| Invite[/invite#token/]
  Invite -->|accept once| App[/app/]
  App --> StoreHome[/app/stores/:id/]
  StoreHome --> Orders[/orders/]
  StoreHome --> Products[/products/]
  StoreHome --> Settings[/settings/]
  Settings --> Storefront[/settings/storefront/]
  Settings --> Telegram[/settings/telegram/]
  Settings --> Payments[/settings/payments/]
  Settings --> Shipping[/settings/shipping/]
  Products --> Categories[/products/categories/]
  Products --> Product[/products/:id/]
  Product --> Preview[/preview/]
  Orders --> Order[/orders/:id/]
  Order --> PaymentReview[transfer proof review]
  Telegram --> ManagerBot[Telegram manager bot<br/>external app]
  Preview --> Buyer[Buyer projection]
```

## Overlapping functions

| Function | Appears on | Overlap / risk observed |
|---|---|---|
| Store identity and name | `/app` store cards, store header, `/settings/storefront`, `/preview`, `/admin/stores/:id` | The switcher shows the base name while the header uses the localized name. This is a pre-existing LOW-02 carryover and was visible on the new-store card. |
| Needs attention | `/app/stores/:id` attention card, `/orders` default view, `/orders?view=attention`, `/orders?view=transfers` | The default orders view renders the same two orders under “Needs attention” and “All orders”. A merchant can read the workload as four rows instead of two. |
| Order status | `/orders`, `/orders/:id`, home list reason text | Fulfillment and payment are technically separate, but after COD collection both badges read “تم تحصيل COD”. The two pills are visually indistinguishable. |
| Payment review | `/settings/payments`, `/orders/:id`, `/orders` payment badge, home transfer count | The wallet order is verified and delivered, yet still offers “متابعة COD” / “COD follow-up” and “إعادة مخزون مُرتجع” / “Restock physical return”. The same order is described as “COD collected” in the list. |
| Shipping | `/settings/shipping`, `/preview`, `/orders/:id` zone/carrier rows | Carrier and tracking exist on the ship form, order detail, and audit event, but a normal `ship` command drops both values. |
| Catalog | home setup step, `/products`, `/products/categories`, `/products/:id`, `/preview` | The same product is represented as a setup step, an edit form, a preview card, and a buyer projection. The published state is consistent; the 320px list row is not. |
| Telegram | home setup step, `/settings/telegram` (store bot + notification bot), `/settings/telegram/direct` (TG-01 spike), `t.me` external | The home next-step card says “بوت المتجر متصل” (“store bot connected”) while its button says “ربط بوت المتجر” (“link the store bot”). The app-side attempt/expiry state is separate from a real connection. |
| Admin invitations | `/admin` create store, `/admin/stores/:id` invitation form, `/invite`, `/app` | The admin creates the draft and invitation; the merchant accepts; the admin sees the membership only after reload. The shortest chain is 5 tracked clicks. |
| Access boundaries | `/app`, `/app/stores/:id`, `/admin`, `/admin/stores/:id` | Cross-store access returns a bare English Next.js 404 under `/ar`; the security result is correct but the surface is outside the product shell. |

## Shortest paths and click counts (local synthetic run)

| Path | Clicks | Notes |
|---|---:|---|
| Admin sign-in → create draft → open store → issue invitation → merchant accepts → open store | 5 tracked clicks after sign-in | Admin login itself is not counted; acceptance is in a fresh browser context. |
| Draft store entry → identity → category → product draft → save → publish | 9 tracked clicks | Includes cover upload, product image upload and explicit draft save. |
| Continue to shipping zone save | 13 tracked clicks | Four more interactions from publish. |
| Continue to wallet save + Telegram attempt + expiry check | 15 tracked clicks | Telegram is app-side only; no real bot connection. |
| Active home → “needs attention” card → filtered list → order detail | 2 clicks | The home card lands on `?view=attention`; the first order link opens the detail. |
| Home → Orders nav → order detail | 2 clicks | Same result through the regular nav. |
| Home → Orders nav | 1 click | Then one order link. |

## What the user understands at each stop

| Screen / stop | Visible text and button | What the user likely understands | Friction observed |
|---|---|---|---|
| Admin dashboard | “مسودة متجر جديدة” / “إنشاء مسودة” | Create a draft store now; invitation comes next. | The success notice appears beside a refreshed list; the new store is not automatically opened. |
| Admin store detail | Store name, status, “دعوة تاجر” / “إنشاء دعوة” | Invite the merchant to this draft. | The one-time link is shown only after creation; the warning is clear but long. |
| Invite page | Store, e-mail, expiry, “قبول الدعوة” | Accept the invitation and create a password. | The fragment token works on reload; no visual indication that the token stays in the URL fragment. |
| Draft home | “الخطوة التالية” card, setup steps | Follow one next step; identity is first. | After identity, the next-step card and the step list can both show the same action; the blank action bars were removed in this batch. |
| Storefront settings | Arabic/English names, greetings, support phone, cover | Fill both languages, upload a cover, save. | Save success is clear; the cover preview is visible. |
| Products | Create draft, upload, save, publish | Draft first, then publish. | The page title and panel description repeat the same sentence; the 320px row clipped the status badge before the fix. |
| Preview | Buyer-style storefront | This is what the buyer will see. | The preview uses the published projection; it is not a live Telegram client. |
| Telegram | “إنشاء بوت المتجر”, manager link, expiry | Start an attempt, open Telegram, create the bot, return. | The next-step card says “connected” while the action is still “link”; the attempt is not a connection. |
| Orders | “يحتاج انتباهك”, “كل الطلبات”, next action per card | Two orders need action; open one. | The same two orders are repeated; the merchant can think there are four. |
| COD detail | “اقبل الطلب” → “ابدأ التجهيز” → ship form → deliver → collect | One primary action per state. | The ship form accepts carrier/tracking but the saved order shows “غير محدد” for both. |
| Wallet detail | “اعتماد التحويل” → accept → prepare → ship → deliver | A verified wallet order should be complete. | It still shows COD follow-up and physical return actions, and the list says “COD collected”. |
| Active home after completion | “ابدأ باستقبال الطلبات” | The store has no orders yet. | The store has two completed orders; the onboarding card is false. |
| Cross-store deep link | Next.js 404 | The page is unavailable. | The 404 is English and outside the Arabic shell. |

## Screen ownership

- Platform admin: `/admin`, `/admin/stores/:id`, invitations, member disable.
- Merchant owner: `/app`, store home, orders, products/categories, settings,
  preview, Telegram attempts.
- Buyer projection: `/preview` only; live Telegram is channel-owned.
- No screen in this batch merges platform-admin and merchant writes into one
  surface; the overlap is in read models and copy, not authorization.
