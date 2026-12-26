# Discovery runtime checkout and conversations

The existing isolated Render Discovery profile supports normal self-service merchant conversations for active invited stores, without a separate conversation store allowlist. The prior synthetic profile remains dashboard-only; template/legacy Stage settings still fail closed. The existing managed bot credential, owner, recipient, tenant and webhook checks remain required. Per-message delivery uses the existing after() path; this does not enable the Stage scheduler or provision a service.

## Checkout runtime privilege

The Stage database owner must ensure the existing runtime role has UPDATE on the order counter's last_number **only** (alongside its existing INSERT and SELECT). PostgreSQL checks the UPDATE privilege of the INSERT ... ON CONFLICT DO UPDATE statement even for the first order. Do not grant UPDATE on store_id or table ownership. The authorized isolated Stage role is nokmel_render_staging.

```sql
GRANT UPDATE (last_number) ON TABLE public.order_number_counters TO nokmel_render_staging;
SELECT has_column_privilege('nokmel_render_staging','public.order_number_counters','last_number','UPDATE') AS counter_update,
       has_column_privilege('nokmel_render_staging','public.order_number_counters','store_id','UPDATE') AS store_id_update;
```

Expected: true, false. This is a role provisioning check, not an application migration. Do not apply it to other databases or grant broad rights. A real Stage buyer acceptance test is still required for order confirmation, wallet instructions and dashboard readback. No actual money transfer is required for acceptance. Separately verify payment evidence submission (including screenshot retrieval) and merchant notifications. Do not mark live acceptance complete from CI alone.
