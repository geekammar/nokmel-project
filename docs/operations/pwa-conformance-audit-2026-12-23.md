# Merchant PWA v1.0 — conformance audit (2026-12-23)

Base: `633920dbd3d28868aa7ae5c951a65571c5de5ae5` (main includes #196, #199 and #200). Authority: NOKMEL_PWA_APPROVED_HANDOFF_v1.0, 2026-12-19, and current release policy. Review uses actual source and disposable local fixtures, not a claim of Staging or physical installation.

## Requirements and evidence

| Requirement | Source and disposition |
| --- | --- |
| R01 identity/install | Existing locale-scoped credentialed manifest, stable origin-relative ID, standalone launch/chooser, 192/512 any/maskable icons; staging asset allowlist already repaired by #199. Merchant-only Apple touch icon added; actual Android installation/icon clipping still pending. |
| R02 guidance | Existing one-use browser prompt, appinstalled/standalone detection, iOS/manual help, no automatic nag. Same voluntary action now reachable from returning active-store chooser; onboarding and shortcut chooser unchanged. |
| R03 native-like UX | Existing AR/EN, themes, mobile nav, dynamic viewport, accessible dialogs and camera/gallery file input; add physical top/side/bottom insets to shell, chooser, skip link, menus and navigation. Browser test injects asymmetric CSS insets in both text directions; device cutout/keyboard and Back remain physical acceptance. |
| R04 deep links | Existing scoped login return path and authorized store/order/thread reads. `ux02-shell.spec.ts`, `conversations.spec.ts` cover login and thread paths; real Telegram OS routing remains pending. |
| R05 network | Existing offline write fence, status-only HEAD, one bounded transport retry, domain idempotency/readback, memory drafts; no automatic mutation replay. `merchant-install.catalog.spec.ts`, `merchant-resume.test.ts`, existing order/payment/gallery recovery tests. |
| R06 updates | Existing public revision/health comparison, no forced refresh, pending-write fence and confirm-to-reopen. Add browser coverage with synthetic release/rollback signals, no forced navigation and retained draft; actual distinct Staging deployments/rollback separately required. No Service Worker means no app-owned stale worker caches. |
| R07 session/privacy | Existing no-store authenticated responses, session/scope recheck, CSRF cookie boundary, inert/hidden workspace and scoped draft cleanup. Fix hidden native top-layer dialog blocking the access retry; close presentation only, preserve mounted form and pending-operation state. Verify retry and draft on reopen. |
| R08 shortcuts | Orders and conditional Conversations; no account/store encoded, current authorization on opening; existing browser regressions, real long-press device test pending. |
| R09 performance/images | Existing media workflow; no measured performance deficiency justifying a change to image processing or upload contract. Deferred additional optimization. |
| R10 measurement | Existing pilot guidance and aggregate operational evidence; no new PII/analytics SDK. Actual task timings/standalone observations require consented pilot. |
| R11 badging | Deferred by approved Starter scope. |

No SW, cache-all, offline financial operations, background queue, new notifications, new dependencies, migrations, provider changes, or Buyer PWA. The deliberate tab-scoped catalog draft/recovery exceptions remain narrowly scoped; no expansion of persistence. Do not treat simulated display-mode, install events, insets, BFCache events, or health SHA switching as physical acceptance. Existing browser tests assert no caches or registered worker.

Local technical evidence: TypeScript, changed-file ESLint, 96 focused unit cases covering resume, update/write fence, brand and staging access. Playwright: 8/8 passed (50.6 seconds), seven merchant install cases plus the long localized store-header regression against disposable PostgreSQL. The initial run had six passes and one test configuration failure (empty revision due to provider-variable precedence); corrected the synthetic environment and reran the complete focused set.

Release gate: owner merges only after all five CI jobs pass on exact head. Independently verify deployed SHA and HTTPS assets, then test an Android device on Staging, real Telegram links, installed vs browser parity, session/logout, offline/recover, and two authorized builds plus compatible rollback. iOS is progressive compatibility, not Android-equivalent. Production not touched. See [Merchant PWA](../features/merchant-install.md) for the acceptance checklist.
