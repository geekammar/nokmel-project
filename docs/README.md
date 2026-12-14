# Task reading map

| Tier | Read when |
|---|---|
| 0 — Entry | Every session starts with root AGENTS.md and this map. |
| 1 — Shared architecture | Open the [code map](architecture.md) for module boundaries, data and authorization changes. |
| 2 — Task reference | Choose the matching row below. Start with the relevant section and inspect the matching code and tests. |
| 3 — History | Open [archive](archive/README.md) or evidence only for a named decision or reproduction. |

| Task | Reference |
|---|---|
| Conversation prompts, inbox, routing or delivery | [Conversations](features/conversations/README.md) |
| Telegram rendering, product, cart or recovery | [Storefront](product/storefront/README.md) |
| Founder console, MFA, store control or administrative audit | [Founder MFA](operations/founder-mfa.md), [audit read](operations/founder-audit-read.md), [release policy](operations/release-policy.md) |
| Staging, Production, credentials or database changes | [Release and migrations](operations/release-policy.md) |
| Orders, identity, inventory and payments | [Architecture](architecture.md) and the relevant modules and tests |
| Founder Workspace UX, navigation and sign-in design | [Founder Workspace design](product/founder-workspace.md) |
| Founder merchant discovery, F02 profile or evidence | [Merchant Discovery contract](features/merchant-discovery.md) |
| Product instrumentation and activation metrics | Start with the [current project gates](project-status.md); the next proposed task is a read-only F03-00 audit after the post-merge CI and QA gates pass. |
| Current project milestone and acceptance status | [Project status](project-status.md) |

Use current code to establish behavior and approved product requirements to establish intent. Read deeper source material for decisions that affect the task. When they disagree, record the conflict for review. Update the relevant guide when its contracts change.

## Current status

The current milestone, verified SHA, CI and Staging/QA state, and pending field acceptance are recorded in [project-status.md](project-status.md). Treat that page as a dated status snapshot; consult the release policy and verify live environment state before any release action.
