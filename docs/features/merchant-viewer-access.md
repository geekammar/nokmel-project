# Merchant viewer access (isolated Staging evaluation)

The additive `0038_merchant_viewer_role` migration defines a distinct membership
role. It does not update any membership, create users, modify store data, or grant
access by itself. Store chooser and private manifest shortcuts filter recognized
roles as text, so existing owner/member reads remain available on 0037 as well.
Viewer Telegram projections expose connection/attempt status, never temporary
linking credentials or unconfirmed candidate identity, including in server-rendered
client properties. The query-free buyer store link remains available.
The 0038 enum is required before a local fixture can create a viewer. An active viewer can read only their own store. A revoked
viewer is denied; buyer and provider identities stay independent. Existing
`owner` and `member` grants are unchanged. Draft and suspension rules still apply.
The writer allowlist remains explicit on both the workspace and command paths.

The Founder UI can display viewer memberships and keeps its existing account-disable action, but no invitation
path provisions or renews viewer access in this release. There is no new role
management endpoint, environment flag, or automatic promotion/demotion.
Only disposable fixtures seed a viewer for automated verification. Real Staging
users or a Founder opt-in to issue this role would require a separate explicitly
approved provisioning step, including recipient scope and role-specific consent.
Do not run this migration on Production as part of that evaluation.

## Rollout and rollback

1. Verify the unknown-role guard-only floor is live on the isolated Staging
   reader, with existing owner/member sessions functional.
2. Independently confirm the Staging migration target and exact 0037 predecessor,
   and use the existing reviewed migration mechanism for this additive enum.
3. Deploy and verify the compatible viewer-capable application. On an isolated
   database, confirm scoped reads, rejected POSTs with valid session/CSRF,
   capability-aware conversation refresh, and denial on revocation.
4. For rollback, leave the enum value present. The guard-only floor intentionally
   refuses all viewer read/write access (without affecting owner/member).
   Never roll back to pre-floor application code while a viewer membership or
   pending invitation might exist, because legacy code did not deny its writes.
   Do not use any enum downgrade or data rewrite as a routine rollback.
