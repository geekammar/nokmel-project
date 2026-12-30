# Tier 1 — decision register (2026-12-30)

This register indexes established decisions, not new owner approval. Precedence: explicit latest owner decisions on the specific scope + binding current repo release policy; current code describes implemented behavior, not intent; older design specs retain non-conflicting requirements; dated reports are evidence only. Escalate unresolved conflicts, do not silently override.

| ID | Decision / status | Authority |
|---|---|---|
| D01 | Telegram-first invited Starter, one active store per merchant; no public registration, billing/multi-store/LLM requirement. Preserve existing legacy memberships. | S04, S05; repo architecture, release policy |
| D02 | Link-only invitations; no invitation OTP; keep secure expiry/revocation/scope/session; Founder MFA not removed. | [Invitation contract](../operations/discovery-link-invitations.md), later owner decision |
| D03 | Store Bot and Merchant Assistant separate provider identity, consent, readiness; merchant assistant optional; no fake delivery. | S04 §9A, S08, [Assistant](../features/merchant-assistant.md) |
| D04 | Merchant UX V2 mobile-first, new separate presentation layer, AR/EN RTL/LTR, light/dark/system, one clear next action; preserve accepted capabilities. #237 is merged, not a new rebuild task. | #237, S02 non-conflicting UX contracts |
| D05 | Five activity presets are text-only; manual customization, preview, stable ten keys; #241 merged. Digital/courses/services are labels, not new product types or fulfillment. | #241; [semantic labels](../product/storefront/semantic-labels.md) |
| D06 | Classic fallback, edit-first, context preservation, plain/escaped custom labels, explicit checkout confirmation, permanent receipts. | S03, S06, S10 |
| D07 | Two-way human conversations supersede older P0 external-only/no inbox; no AI, CRM or attachments by implication. | S08 |
| D08 | Payment review/manual methods, server totals, immutable snapshots, inventory and fulfillment independent; canonical shipping writer. | S04, S05, S02 |
| D09 | PWA optional, same app/security, no private offline cache or automatic mutation replay; preserve drafts. | S01, #242 |
| D10 | Lead may review/merge exact green PR for Staging; no routine independent/owner reapproval. Staging automatic after CI; Production approval exact SHA, separated, no auto-deploy. No routine readiness re-audit. | [Binding policy](../operations/release-policy.md#binding-owner-decision-discovery-starter-2026-12-26) |
| D11 | No permanent per-merchant/operator Founder approval for ordinary Discovery; historical controlled-COD/direct-mode safeguards remain scoped. Production pilot restrictions are operational and must be confirmed for a specific store before intake changes. | binding policy; dated 27 Dec handoff |
| D12 | No new cost/infra without authorization; heavy work in GitHub Actions not VPS; two agents normally, three maximum; no secrets/PII in evidence. | owner workflow; binding policy |
| D13 | Messenger future research: reply in allowed window, Telegram-only assistant notifications, simple connection goal. No implementation or approval claimed. | 28 Dec owner research direction |

Maintain this register only with traceable decision links and dates; separate proposals from approved requirements and from implementation evidence.
