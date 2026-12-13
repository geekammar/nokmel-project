# Founder audit read — runtime privilege runbook

This is the F01-D1 extension to [administrative audit](administrative-audit.md) and [release and migrations](release-policy.md). The audit table created by migration 0026 historically had INSERT-only application access. D1 adds server-only read projections; no new schema or migration is needed for this grant.

## Provisioning and environment recreation

After migration 0026 is present and before enabling the D1 audit reader, use the environment's approved migration/operator connection (not the application's pooled connection). Confirm the exact project, branch, database, role, ledger, and owner approval for that environment. Staging and Production are distinct; a Staging grant is not authorization for Production.

For the existing runtime role, grant only the missing privilege:

```sql
GRANT SELECT ON TABLE public.administrative_audit_events TO nokmel_runtime;
```

Retain the existing INSERT grant. Never grant UPDATE, DELETE, TRUNCATE, table ownership, schema-wide ALL privileges or grant option to the runtime for the audit table. For a newly provisioned runtime, provision INSERT as part of the 0026 privilege setup and SELECT as part of D1; do not widen other grants.

Verify effective privileges (including inherited privileges) before and after:

```sql
SELECT current_database() AS database,
       has_table_privilege('nokmel_runtime', 'public.administrative_audit_events', 'SELECT') AS can_read,
       has_table_privilege('nokmel_runtime', 'public.administrative_audit_events', 'INSERT') AS can_insert,
       has_table_privilege('nokmel_runtime', 'public.administrative_audit_events', 'UPDATE') AS can_update,
       has_table_privilege('nokmel_runtime', 'public.administrative_audit_events', 'DELETE') AS can_delete,
       has_table_privilege('nokmel_runtime', 'public.administrative_audit_events', 'TRUNCATE') AS can_truncate;
```

Expected: SELECT and INSERT true, UPDATE/DELETE/TRUNCATE false. If the result differs, stop and review privileges rather than granting wider access. Record the environment, approval, before/after result and application SHA in the release record. The automated Staging deployment does not apply privileges.

## Application boundary

The shared runtime role is not a per-user authorization boundary. Keep `listAdministrativeAudit` and `getSupportLite` server-only and pass the request's actual session cookie to the existing MFA-aware Founder authorization in a read-only transaction. No merchant-facing endpoint or direct client database access. Keep explicit store/platform scope, allowlisted DTO fields and filters, bounded pagination and deny-by-default behavior when wiring the Founder UI. Do not cache sensitive audit results across requests or users.

F01-E wires these projections into server-rendered Founder pages only. `/admin/audit` requires an explicit `scope=platform` or `scope=store&storeId=<uuid>`; there is no unscoped listing and no audit API route. The store detail page shows a bounded recent store-scoped list, and the audit page uses allowlisted action/reason filters and cursor pagination while preserving scope and filter state. Both pages require an MFA-aware Founder session, render only the projection's selected fields (no actor, target, operation, token or payload values), and provide an unavailable state if the audit read fails. The UI is read-only and has no delete, edit, replay or mutation control.

The restricted-role PostgreSQL regression in `tests/db/founder-read-projections.test.ts` demonstrates INSERT-only denial, SELECT+INSERT success, UPDATE/DELETE denial, and merchant denial. Verify database TRUNCATE denial in the environment as above. A missing grant is a release blocker for the audit viewer, not a reason to bypass Founder authorization.

The Store Detail page renders lifecycle status, stored `orderIntakeEnabled` (configured intake), and effective `acceptingNewOrders` (active lifecycle and intake enabled) in the Store Control operational panel. These are checkout policy facts; they do not imply catalog readiness, a connected bot, or recent successful bot operation. Support Lite focuses on bot connection status and observation evidence (keeping its projection fields intact server-side); its Unknown state and caution copy are unchanged.

If rolling back the reader, leave the table and its data intact. Revoking SELECT may be considered only with separate approval after confirming no deployed reader needs it; retain INSERT.

F02 adds discovery action labels and keeps the existing scopes: link/unlink appears in the historical store's scope, while profile archive/restore and commercial evidence are platform-scoped. The target UUID denotes the discovery profile. The existing UI projection does not display evidence IDs or research contents. Once discovery audit history exists, pre-F02 readers are incompatible; keep them isolated and preserve the history. See the [0031 cutover and privilege requirements](release-policy.md#0031-merchant-discovery-foundation).
