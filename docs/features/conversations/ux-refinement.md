# Nokmel — Conversation UX Refinement
**Version:** 1.0 | **Date:** 2026-12-06
**Type:** Focused UX & copywriting addendum to Two-way Customer Conversations v1.0.

## 1. Goal & scope
Make customer–merchant conversations feel like natural Telegram conversations, not support tickets. Apply consistently to product, order and general internal inquiry entry points and subsequent replies on both sides. Preserve existing external Contact Us behavior unless separately approved. Do not redesign the conversation core, merchant routing or checkout unnecessarily.

Observed defects: two input prompt messages (ForceReply instruction plus separate cancellation); technical wording; ambiguous cancellation of a “request/order”; inbox-oriented confirmation; excessive actions after first send; return navigation must preserve shopping context.

## 2. Buyer experience

### A. Start an inquiry
Render exactly one temporary prompt with an inline cancellation action. Do not require native Reply for the initial question. Example:

> **【 💬 اسأل البائع 】**
>
> باكارا روج 540
>
> ────────────────
>
> ما الذي تريد معرفته عن هذا المنتج؟
>
> اكتب سؤالك وسنرسله إلى البائع.

Button: `↩ إلغاء والعودة للمنتج` (adapt label to origin). Cancel exits only the inquiry input, sends nothing, and restores the origin. Never imply cancellation of a purchase order.

Telegram constraint: ForceReply and InlineKeyboardMarkup are alternative reply_markup types. Prefer a single inline-keyboard prompt backed by a safely scoped temporary input session. Do not simulate unsupported keyboard behavior or claim an editable composer placeholder unless supported. Native Reply remains supported on actual conversation messages.

### B. First successful send
One confirmation and one primary action only:

> ✅ تم إرسال رسالتك بنجاح.
>
> سيصلك رد البائع هنا في أقرب وقت ممكن.
>
> يمكنك متابعة التسوق أثناء انتظار الرد.

Button: `🛍️ متابعة التسوق` (success style where supported). No Reply or View Conversation buttons on the first confirmation. No automatic navigation; let the buyer choose. No guaranteed response time unless the store actually offers one. If persisted but merchant Telegram notification delivery is unavailable or unconfirmed, use the recorded-message copy below; never claim delivery or reading.

### C. Merchant reply arrives
Send a new persistent message in the buyer's store bot using native Reply to the corresponding buyer message where possible; otherwise quote that message briefly. Include concise product/order context and actual merchant text, not the entire history. Actions: `↩ رد على البائع` (primary), `عرض المنتج` (only when applicable), `متابعة التسوق`. Do not reopen the storefront automatically or interrupt checkout. Native Reply on previous valid conversation messages must continue working.

### D. Follow-up
When clicking Reply, render one temporary prompt: `💬 اكتب ردك على البائع.` with `إلغاء`. For a native reply, accept directly when authorized and unambiguous. After successful delivery/acceptance use a short, truthful confirmation and a Continue Shopping action when appropriate. Do not repeat the first-send explanation or entire history.

## 3. Context-preserving navigation
Capture origin on entering an input session; cancel/continue restores the correct view, including product image index, catalog/category page, search query/results, cart or order detail, or home. Preserve live cart contents and all checkout data. For asynchronous replies, Continue Shopping uses the latest valid shopping location rather than a stale inquiry origin. If target no longer exists, use a safe nearest valid parent/home fallback. Maintain one active storefront UI under the existing lifecycle rules; no duplicate storefront windows. Do not overwrite an active checkout input with an incoming reply.

## 4. Merchant UX & routing
Use identical message presentation on the notification bot and the store-bot fallback in the verified merchant's private chat. No additional Manage My Store menu. Dashboard inbox remains available in all cases. Prefer connected/reachable notification bot; fall back to linked/reachable store bot when unavailable; otherwise retain the message in Dashboard. Avoid duplicate alerts across bots. Preserve unified conversation history and authorized replies to old messages across channel changes.

Example alert:

> **【 💬 استفسار جديد 】**
>
> 👤 أحمد · #1042
>
> باكارا روج 540
>
> 🏷️ 3,500 ج.م
>
> ────────────────
>
> هل عليه خصم؟

Actions: `↩ الرد على العميل` (primary/success), `عرض المحادثة`, `عرض المنتج` (when applicable). Follow-ups show customer, conversation reference, relevant context and only the immediate quoted message. Use display name or safe internal reference, not a requirement for username. Reply button opens one prompt with Cancel; natural Telegram Reply also works. Confirm delivery only after Telegram accepts the outbound message; this is not a read receipt. Keep failure visible and provide a safe retry.

## 5. Centralized copywriting (AR / EN)
Use existing i18n infrastructure and store/user language rules. English equivalents below are proposed localization defaults. Avoid Nokmel branding in buyer-facing merchant messages, internal inbox terminology, technical errors, and redundant emoji.

| State | Arabic | English |
|---|---|---|
| Product inquiry | ما الذي تريد معرفته عن هذا المنتج؟ | What would you like to know about this product? |
| Order inquiry | كيف يمكن للبائع مساعدتك بخصوص طلبك؟ | How can the seller help with your order? |
| General inquiry | كيف يمكننا مساعدتك؟ | How can we help? |
| Input hint | اكتب سؤالك وسنرسله إلى البائع. | Write your question and we'll send it to the seller. |
| First send, delivery confirmed | ✅ تم إرسال رسالتك بنجاح. سيصلك رد البائع هنا في أقرب وقت ممكن. يمكنك متابعة التسوق أثناء انتظار الرد. | ✅ Message sent. The seller will reply here as soon as possible. Feel free to keep shopping while you wait. |
| Saved, notification unavailable/unconfirmed | ✅ تم تسجيل رسالتك لدى المتجر. سيصلك الرد هنا بمجرد أن يرد البائع. | ✅ Your message has been saved for the store. You'll receive the seller's reply here. |
| Follow-up sent | ✓ تم إرسال رسالتك. | ✓ Message sent. |
| Buyer reply prompt | 💬 اكتب ردك على البائع. | 💬 Write your reply to the seller. |
| Merchant reply prompt | 💬 اكتب ردك على العميل. | 💬 Write your reply to the customer. |
| Cancel | تم إلغاء كتابة الرسالة. | Message cancelled. |
| Expired input | يمكنك الضغط على «اسأل البائع» لكتابة سؤالك من جديد. | Tap Ask the seller to start again. |
| Save failed | تعذّر إرسال رسالتك. يرجى المحاولة مرة أخرى. | Couldn't send your message. Please try again. |
| Empty text | اكتب سؤالك حتى نتمكن من إرساله إلى البائع. | Please write a question to send to the seller. |
| Unsupported attachment | يرجى كتابة رسالتك نصيًا في الوقت الحالي. | Please send a text message for now. |
| Closed conversation | يمكنك التواصل مع البائع مجددًا في أي وقت. | You can contact the seller again at any time. |
| New inquiry (merchant) | 💬 استفسار جديد من عميل | 💬 New customer inquiry |
| Follow-up (merchant) | 💬 رسالة جديدة من العميل | 💬 New message from the customer |
| Merchant reply delivered | ✓ تم إرسال ردك إلى العميل. | ✓ Reply sent to the customer. |
| Merchant reply delivery failed | تعذّر توصيل ردك إلى العميل. | Couldn't deliver your reply to the customer. |

Buttons: اسأل البائع / Ask the seller; رد على البائع / Reply to seller; الرد على العميل / Reply to customer; متابعة التسوق / Continue shopping; عرض المنتج / View product; عرض المحادثة / View conversation; إلغاء / Cancel; إلغاء والعودة للمنتج / Cancel and return to product; إعادة المحاولة / Retry.

## 6. Message lifecycle & safe input
- Persistent: customer and merchant messages, relevant reply anchors, order confirmations, payment evidence and other important commercial records. Preserve actual messages and native reply mappings.
- Temporary: input prompts, obsolete cancellation controls, repetitive acknowledgements and inactive navigation UI. Remove/retire them when safe and supported by Telegram; preserve any needed reply anchor. Remove obsolete controls without deleting actual conversation history.
- Scope input sessions to tenant, bot, chat, actor, purpose, conversation and expiry; use existing revision/session mechanisms. Cancel or supersede safely on navigation. Reject stale callbacks and prevent accidental routing of address/search/payment/checkout inputs as conversation messages. Explicit valid native replies take priority only when safe; handle ambiguity without sending to a guessed recipient.
- Reuse existing centralized renderer, i18n, navigation, conversation and delivery services. Deduplicate webhook retries and concurrent actions; ensure tenant isolation and merchant authorization. Never create duplicate messages or duplicate storefront windows due to replay. Distinguish saved, sent and failed states. No LLM or new microservices required.

## 7. Acceptance checklist
- [ ] Product, order and general internal inquiry each show exactly one input prompt with Cancel, AR and EN.
- [ ] Cancel sends nothing and restores precise origin; old Cancel cannot affect a newer session.
- [ ] First send persists once and shows one accurate confirmation with only Continue Shopping; unavailable notification uses saved-message copy.
- [ ] Continue restores product/image, list/page, category, search, cart, order or home; unavailable target falls back safely.
- [ ] Merchant receives alert in preferred bot or verified store-bot fallback; Dashboard always retains inquiry; no admin menu or double alert.
- [ ] Merchant replies via button, native Reply and Dashboard; actual reply reaches buyer bot with correct quote/context.
- [ ] Four or more exchanges preserve history without resending whole history; concurrent customers cannot be mixed.
- [ ] Incoming reply during browsing/checkout never resets cart, input, or storefront; follow-up Continue uses latest valid location.
- [ ] Prompt cleanup leaves conversation/order/payment records and relevant reply anchors intact.
- [ ] Expiry, empty/unsupported input, save/delivery failure, retries, duplicate webhook, unauthorized/stale callback and cross-tenant cases pass.
- [ ] Existing catalog, checkout, COD, Vodafone Cash and Classic/Smart storefront regression tests pass where applicable.

## 8. Codex handoff
Read AGENTS.md, release policy, current code and existing conversation specification. First audit current implementation and identify the source of duplicate prompts, current routing/delivery semantics and navigation restoration. Implement this refinement as a focused change using existing architecture; do not merely change strings or silently drop prior conversation requirements. If any contract conflicts with existing code, report it and propose the smallest safe resolution. Add focused unit/integration and browser tests where applicable; provide Arabic summary, exact changed paths, evidence, remaining Telegram Android acceptance cases and Draft PR/CI links. Do not merge, deploy or apply live migrations without explicit approval. If asked for prompts rather than implementation, produce dependency-ordered, self-contained coding-agent prompts with the same acceptance criteria.

**Status:** UX proposal consolidated from the latest discussion. English copy, unavailable-target fallback and detailed acceptance checks are implementation recommendations; current repository behavior has not been verified in this document.
