# Nokmel — Two-way Customer Conversations
## Product decisions, UX contract, engineering specification & coding-agent handoff
**Version:** 1.0 | **Date:** 2026-12-05 (Cairo) | **Repository:** `geekammar/nokmel-project`

**Status:** agreed product direction from the December 5 discussion; implementation not verified or started by this document. Engineering details below are proposed implementation requirements, subject to repository impact audit. This is a feature-specific addendum, not permission to deploy, migrate a live database or rewrite unrelated modules.

## 1. الهدف والقرارات المعتمدة

نحوّل Ask Seller من إشعار أحادي الاتجاه إلى محادثة بشرية ثنائية مستمرة داخل Telegram. العميل يسأل ويرد داخل بوت المتجر؛ التاجر يستقبل ويرد داخل بوت الإشعارات إن كان متاحًا، وإلا داخل بوت المتجر نفسه على حسابه الشخصي المرتبط والموثّق، وإلا من لوحة التحكم. لا يشترط username للعميل، ولا إنشاء بوت ثانٍ، ولا زر «إدارة متجري» داخل واجهة التسوق. لا نرسل كامل سجل المحادثة مع كل رد؛ نحفظه مركزيًا ونستعرضه عند الطلب. لا AI/LLM مطلوب.

**Product principles:** Native Reply First; Full Context Storage; Minimal Context Display; On-demand History; Channel-independent Conversations; Persistent Messages; Non-blocking Shopping; Optional Merchant Bot; Exception-first Operations.

### Authority and conflicts with earlier documents
Read repository `AGENTS.md`, current implementation, and latest approved delivery/release documents first. Relevant project sources inspected while writing this addendum:
- `NOKMEL_TELEGRAM_STOREFRONT_DESIGN_SPEC_v2.2_2026-12-05`, §§20–23: previous support design explicitly excludes integrated inbox; this addendum replaces that restriction for scoped human conversations only. Keep all shopping, Simple View, edit-first and message lifecycle rules.
- `NOKMEL_ARCHITECTURE_BLUEPRINT_v1.2_2026-11-25`, §§3, 5 and support route: previous P0 external link / optional P1 relay and distinct bot interfaces. This addendum promotes scoped relay to the requested feature and allows a verified Store Bot to deliver merchant notifications; credentials, roles, webhook identities and recipient proofs remain distinct.
- `Nokmel_Final_Product_Strategy_Launch_Report_v2.5_2026-11-25`, §§9A and related scope: previous advanced two-way chat deferred. This feature is now requested for development; do not infer unconditional launch approval or broader CRM/omnichannel expansion.
- `NOKMEL_RELEASE_POLICY_v2.3.md`: current supplied policy is Vercel Staging and separately approved Production, not the older Render policy. Verify current repository policy and actual environment before any release; do not assume old SHAs or PR numbers are current.

## 2. Scope and exclusions

Required feature: product, general-store, cart and order-context inquiry entry; two-way text relay; persistent history; explicit reply and Telegram native reply; merchant routing/fallback and secure pairing; minimal mobile-first dashboard inbox with reply/history; waiting-for-merchant indicators; close/reopen; delivery failure visibility; Arabic/English; integration and acceptance tests. Existing external support contact may remain an optional alternate path, never a requirement for relay. Preserve Ask Seller accessibility from product/cart/order regardless of home menu toggle.

Deferred: photos/attachments, CRM, groups/topics, staff assignment workflows, canned replies, quotations that change prices, order creation from free text, AI, WhatsApp/Messenger, marketing broadcasts. Do not implement financial/order mutations through arbitrary conversation text. General operational notifications should reuse verified routing (new orders, payment review, delivery exceptions, future stock alerts); existing event-specific controls and approvals must remain intact. If generalization needs broader changes, isolate it in a follow-up PR rather than rewriting commerce.

## 3. Buyer UX — Arabic examples (English parity required)

1. Product card: existing «اسأل البائع»; home «تواصل معنا» provides general inquiry. Cart/order entry supplies respective scoped context. No new mandatory home buttons.
2. Prompt: «ما الذي تريد معرفته عن بلو دو شانيل؟» + cancel/return. Capture one text input with explicit context; never steal checkout address/search/payment-reference input.
3. Buyer sends: «هل يوجد منه كميات بسعر الجملة؟»
4. After durable save: «✅ تم تسجيل سؤالك. يمكنك متابعة التسوق، وسيظهر رد البائع هنا.» If merchant delivery is confirmed, may say «تم إرسال سؤالك إلى البائع». Do not claim delivery/read or response deadline without evidence. If merchant channel unavailable, say it is saved for merchant review, not that a notification was delivered.
5. Buttons: «متابعة التسوق» and optional «محادثتي مع البائع» where useful. Restore exact prior checkpoint or safe fallback; preserve cart, language, checkout draft, product context.
6. Merchant response arrives as a NEW durable bot message in buyer's existing Store Bot chat, preferably native reply to the corresponding buyer message. Example:

```text
[Telegram native reply: هل يوجد منه كميات بسعر الجملة؟]
💬 البائع
نعم، يوجد سعر خاص عند شراء 5 قطع أو أكثر.
[ ↩️ رد على البائع ]
[ عرض المنتج ] [ متابعة التسوق ]
```

7. Buyer can swipe/reply natively to seller message or tap explicit reply button (ForceReply or equivalent scoped input prompt). Example: «طيب لو 10 قطع السعر هيكون كام؟». Repeat indefinitely, without reopening Ask Seller each time. No full transcript attached to each message. No extra confirmation messages on every turn unless useful; prefer concise feedback.
8. If browsing/checkout is active when reply arrives, do not force navigation, delete or replace active commerce state, or create duplicate storefronts. Telegram may place new messages below storefront; do not promise exact bubble position. Explicit continue action restores/reuses storefront according to current edit-first contract. Keep permanent messages separate from temporary prompts.

## 4. Merchant UX — same card on either eligible bot

```text
💬 استفسار جديد من عميل
👤 أحمد · #1042
📦 بلو دو شانيل أو دو بارفان
🏷️ 2,800 ج.م (optional, actual snapshot)
هل يوجد منه كميات بسعر الجملة؟
[ ↩️ الرد على العميل ]
[ عرض المحادثة ] [ عرض المنتج ]
```

Use display name if available, stable conversation reference, never label buyer merely «بدون اسم مستخدم». Context may be general, cart or order instead of product. No unnecessary phone/address, raw long URL or internal IDs. Price is informational only; seller's textual quote does not change catalog/order.

Follow-up card: compact customer identity + context + new message; link native reply to previous merchant message where applicable, otherwise concise saved excerpt. Merchant replies via native Reply or explicit button. Show success only for durable save/delivery as appropriate. Replies to old messages remain correctly scoped; old visual buttons may be cleaned up but never break valid native reply mapping. No global “last customer” routing. Merchant can handle many buyers simultaneously.

**No admin mode / no «إدارة متجري» button.** Merchant can still browse own store like a buyer. Only an explicit verified merchant reply context invokes merchant relay; free text alone cannot grant role or select recipient. Old channel messages can still be replied to after routing changes if the sender and channel remain authorized.

## 5. Routing and pairing

```mermaid
flowchart TD
 B[Buyer in Store Bot] --> S[Persist message and delivery job]
 S --> I[Dashboard inbox]
 S --> Q{Verified Merchant Bot available?}
 Q -->|Yes| M[Merchant Bot private chat]
 Q -->|No| R{Verified Store Bot merchant chat available?}
 R -->|Yes| T[Store Bot private merchant chat]
 R -->|No| I
 M --> A[Authorized merchant reply]
 T --> A
 I --> A
 A --> P[Persist reply and buyer delivery job]
 P --> B
```

| Situation | Preferred merchant destination |
|---|---|
| Merchant Bot connected, tested, usable | Merchant Bot only |
| Merchant Bot never configured | Verified Store Bot merchant chat |
| Merchant Bot disconnected or definitive unreachable failure | Verified Store Bot merchant chat if available |
| Neither chat available | Dashboard inbox; persistent setup/failure alert |
| Merchant Bot activated mid-conversation | New inbound messages use Merchant Bot; history stays central |
| Old channel explicitly disconnected/revoked | Reject stale reply actions unless still authorized under a valid connection |

Both bot conversations occur in the merchant's own Telegram account; do not send unsolicited DMs impersonating personal accounts. Telegram bots require a reachable private chat / permission to message; store bot ownership does not prove chat binding. During existing onboarding, reuse authenticated owner identity and verified chat evidence if available; otherwise one-tap expiring single-use pairing challenge, Start, proof, test. Do not require separate bot provisioning. Dashboard should show primary route, fallback readiness and delivery health. No duplicate notifications on both bots by default. Respect merchant's explicit disconnect/opt-out choices; no fallback bypassing consent. On ambiguous timeout do not immediately fan out to fallback; use bounded reconciliation/retry policy. Explicit failure vs unknown delivery must be distinguished. Never claim exactly-once Telegram delivery.

## 6. History and lifecycle

After four exchanges there are eight canonical messages. Each delivered message contains only new text and one relevant reply reference/excerpt, not all preceding messages. Native reply links target a message in the receiving chat, using that bot's message mapping; when target missing/deleted or on different bot/chat, use compact stored excerpt and preserve history. Do not use unrelated chat message IDs. For full history, «عرض المحادثة» provides chronological, paginated view with sender labels, times, context and reply action. Implement a bounded Telegram history view or authenticated dashboard deep link (prefer in-bot recent history plus dashboard for longer history); do not repost entire unbounded transcript. Buyer may access their own conversation only. Dashboard history and bot messages share one canonical source.

Suggested state machine (engineering proposal): `waiting_for_merchant`, `waiting_for_buyer`, `closed`; delivery status independent (`pending`, `sent`, `failed`, `unknown` or repo equivalent). Buyer follow-up reopens closed thread or starts explicit new thread according to deterministic policy. Default proposal: reuse open conversation for same store/buyer/context; explicit new inquiry for different context; never merge distinct order/product threads silently. Closing does not delete messages. Define and test concurrent close/reopen ordering. Merchant inbox prioritizes waiting-for-merchant then recent activity; counts reflect conversations, not delivery attempts. No automatic close without documented rule.

## 7. Engineering contracts (adapt names to existing code)

Prefer modular monolith and existing domain/application/adapters, shared outbox and notification delivery. No new microservice or generic omnichannel framework. Read-only impact audit before proposing schema.

Suggested logical entities (not mandated table names):
- Conversation: store scope, buyer channel identity, context type/reference, safe display snapshot, lifecycle state, timestamps, last message/version.
- ConversationMessage: store/conversation, sender role and verified actor, immutable message content, canonical parent message ID, source update identity, ordered sequence, timestamps.
- TelegramMessageMapping: store + bot connection + chat + telegram message ID → canonical message, direction/role/purpose; unique scoped key. Supports mapping merchant's own outgoing reply to buyer-facing relay and vice versa.
- Delivery/outbox: canonical message/event, destination connection/chat, route decision, idempotency key, attempts, next attempt, error classification, status, external message ID when known. Reuse existing outbox if compatible.
- Merchant recipient binding: verified store membership, bot-specific private chat, consent, lifecycle, authorization at delivery and action time.

Use composite store constraints/FKs, bounded indexes for inbox/history/outbox, transactional save+enqueue, source dedup keyed by verified bot identity/update or message identity. Validate parent belongs to same conversation and scope. Preserve product/order context if entity archived; link only authorized current resources. No raw token or sensitive message text in operational logs. Define retention/deletion/access policy before rollout; avoid indefinite retention assumption. Limit input size/rate, queue retries, history page size; escape user-generated text for Telegram parse mode and UI. Use existing secret encryption, webhook verification, CSRF/session rules and audit conventions.

### Ingress precedence and concurrency
1. Verify webhook/bot/store, sender identity, membership/role and update dedup.
2. Explicit callback/native reply to recognized message or prompt: resolve exact scoped canonical target, verify authorization and purpose. Merchant replies allowed only from authorized staff and eligible bound chat. Buyer replies only own thread. Reject stale/revoked or ambiguous targets with safe instructions.
3. Existing explicit checkout/search/payment prompts and commands follow existing contracts. A conversation input cannot consume an unrelated prompt; explicitly replying to a conversation while checkout prompt is pending must not mutate checkout. Define cancellation and expiration for ForceReply context; late replies to durable messages remain valid subject to authorization.
4. Unmatched plain text follows existing storefront behavior or asks for clarification; never relay by last recipient. For merchant browsing as buyer, role is determined by trusted action context, not merely user identity.
5. Serialize relevant mutations or use optimistic version checks; ensure replay cannot create duplicate canonical messages or delivery jobs. Use bounded retry and respect Telegram rate limits. In-flight duplicate network delivery cannot be ruled out; document unknown-outcome policy and operational recovery.

### Dashboard minimum
Mobile-first Arabic RTL/English LTR. Conversations list, waiting count, context/name, last message/time, read history, text reply, close/reopen, delivery failure/route readiness. Authenticated store-scoped routes and APIs; no exposed private transcript via public storefront link. Read-only staff cannot send or mutate. Existing order dashboard and payment invariants unchanged. Do not pretend Telegram send success means human read.

## 8. Acceptance matrix

| ID | Scenario | Required result |
|---|---|---|
| C01 | Buyer without username asks about product | Saved, merchant receives actual message with product context |
| C02 | General/cart/order entry | Correct scope, no checkout interruption, access independent of home toggle |
| C03 | Merchant Bot configured | Only preferred bot receives notification |
| C04 | No Merchant Bot; Store Bot merchant paired | Same notification/reply UX; no admin menu |
| C05 | Neither bot reachable | Durable inbox + visible failure/setup state; dashboard reply works |
| C06 | Four exchanges using both explicit and native replies | Eight canonical messages, correct parent links, no repeated full transcript |
| C07 | Two or more buyers interleave messages | Every reply reaches correct buyer; never route by last chat |
| C08 | Merchant browsing own store | Buyer actions stay buyer actions, merchant reply explicit |
| C09 | Activate/disconnect Merchant Bot mid-thread | New route selected, history intact, revoked route denied |
| C10 | Definitive primary failure / ambiguous timeout | Safe fallback only as appropriate; no intentional dual-send |
| C11 | Original message deleted or cross-bot parent unavailable | Text excerpt fallback, reply delivered without wrong reference |
| C12 | Seller reply arrives while browsing/checkout | State/cart/language preserved; no duplicate active storefront |
| C13 | Reply while address/search/payment prompt active | No cross-input consumption or accidental order/payment mutation |
| C14 | Webhook replay/concurrent send/retry | One canonical message/job per input; documented delivery ambiguity |
| C15 | Cross-store forged IDs/callbacks and unpaired merchant | Denied, no disclosure or delivery |
| C16 | Read-only/revoked/suspended actor | Mutations denied per current policy |
| C17 | History pagination and close/reopen | Correct order, bounded load, no lost transcript |
| C18 | Bot blocked by buyer | Failure visible, no false delivery claim |
| C19 | Native Simple View and AR/EN | Fully usable, correct labels/RTL, no Rich dependency |
| C20 | Existing COD/wallet/order notifications/checkout | No regressions, financial state unchanged by chat |
| C21 | Pairing expired/replayed/wrong chat | No unauthorized binding; safe retry |
| C22 | Malicious text, spam, long messages | Escaped, bounded, rate-limited; no secrets in logs |
| C23 | General notification fallback | Existing event controls and policy preserved, correct recipient |

Automate unit, PostgreSQL integration, webhook/Telegram transport simulation, dashboard browser and mobile viewport tests. Test at least two stores, two buyers and both bot connections. Separate actual Android Telegram acceptance from coding/desktop QA; do not fabricate mobile evidence or treat it as passed. Real bot smoke test only on authorized test store/environment with approved credentials. Record exact SHA, CI checks and evidence; classify PASS/FAIL/NOT RUN.

## 9. Suggested delivery batches (agent may refine after impact audit)

- A — Read-only impact audit, contracts and test plan. Inspect Ask Seller, existing recipient pairing, notification outbox, routing, active storefront and dashboard. Identify reusable schema and conflicts; no live changes.
- B — Conversation persistence, identity/message mapping, domain service, dedup/outbox, migration and integration tests. Additive migration where feasible; rehearse on isolated DB.
- C — Verified merchant routing/pairing and optional Merchant Bot fallback; shared notification routing with safe rollout. Existing notification semantics preserved.
- D — Full Telegram buyer/merchant relay, native reply, explicit prompts, history, localization and shopping regression coverage. B/C dependencies required.
- E — Minimal dashboard inbox, reply/history/status and exception indicators; may parallelize with D after shared contracts freeze.
- F — Integrated QA, migration rehearsal, security, delivery recovery, rollout controls and evidence. Flag enable only under reviewed policy. Pilot first; no production activation without explicit approval.

Use independent worktrees/branches and scoped PRs where helpful; do not overlap schema edits without coordination. Draft PRs, exact-head CI, owner review/merge. No live migration, deployment, secret rotation, bot creation, webhook takeover or Production action without required authorization. Maintain verified rollback SHA and data-compatible recovery plan. If feature flag available use existing mechanism; otherwise propose minimal safe release boundary. Do not create persistent extra environments.

## 10. Success measures

First merchant response time (saved buyer message to saved merchant reply), unanswered inquiry rate, delivery failure rate, inquiry-to-order conversion (define attribution window, avoid implying causality), merchant effort/steps, continued shopping after inquiry. Measure pilot baseline rather than inventing numeric targets. Redacted telemetry only; define retention and permissions.

## 11. Copy-ready prompt for Codex / any coding agent

You are the implementation agent for Nokmel (`geekammar/nokmel-project`). Read this entire feature spec and repository `AGENTS.md` plus latest applicable product, architecture, storefront and release docs. Treat the feature-specific decisions as the requested product direction; preserve unrelated invariants. First perform a read-only impact audit of the actual current repo and report exact branch/SHA, existing reusable components, schema, tests, delivery/pairing and UX gaps, contradictions and risks. Do not rely on historical PR status.

Then either (A) implement the complete feature in reviewed, dependency-ordered draft PRs, if explicitly asked to implement, or (B) produce self-contained executable prompts for any coding agent for batches A–F if asked for prompts only. Each prompt must state goal, dependencies, exact files/modules discovered, allowed scope, invariants, acceptance IDs, tests, deliverables, stop conditions and review gate. Keep prompts English; final reports Arabic or bilingual. Do not invent paths, SHAs or API capabilities. Verify Telegram API behavior against current official documentation during implementation. Do not substitute external username links for requested bidirectional relay.

For implementation, reuse code where correct; do not rewrite commerce or introduce a CRM. Make text relay robust without LLM. Preserve active storefront, permanent receipts and message lifecycle. Implement the verified merchant fallback without adding an admin menu. Ensure actual reply context and authorization on every action. Explicitly document migration/backfill/rollback, retention, threading and unknown-delivery decisions. Run relevant lint/typecheck/build/unit/DB/browser/security tests and report exact results; do not claim tests you did not run. Open Draft PRs only after local checks; record PR URL, exact head SHA, CI evidence, known gaps, migration implications and next dependency. User/lead reviewer decides merge and deployment. No production or live migration actions without explicit authorization. If blocked, report the smallest actionable blocker with safe partial results instead of silently reducing scope.

## 12. Open implementation decisions / limitations

Repository code, current deployment, live Telegram behavior and exact schema were not audited for this document. Thread reuse policy, retention limits, recent-history presentation, rate limits, existing pairing reuse, exact feature flag and retry reconciliation are proposed engineering decisions requiring validation; do not hard-code guesses. Text-only is the agreed initial scope, not a claim that media is impossible. Dashboard inbox is intentionally minimal but mandatory for safe fallback. General notification routing reuse is recommended; preserve event-specific behavior and scope it separately if risky. Product owner should approve any material deviation; no claim of implementation, merge, release or source-file modification is made here.
