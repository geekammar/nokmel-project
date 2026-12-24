# Production discovery pilot — proposed, not release authorization

Goal: test whether 2–3 invited merchants can create stores, receive actual COD
orders and see enough value to pay. Keep one separate Render native Node Starter
web service and one isolated Neon Free production data target, subject to current
provider capacity/limits and owner approval. Retain the existing Free Staging
service and test data (including روح وريحان). No new worker, object-storage
subscription, scaling service or staging-to-production data copy. Never use
production credentials in CI or Staging.

## Media

Reuse the transactional PostgreSQL media asset/blob storage and existing image
validation, tenant authorization, publication visibility, idempotency and CSRF.
No new migration or service. Disabled by default. On the reviewed and approved
Production service only, use the following non-secret settings after verified
environment isolation:

- NOKMEL_DEPLOYMENT_ENV=production
- NOKMEL_STAGING_ACCESS_ENABLED=false; remove all staging-only settings.
- MEDIA_UPLOAD_MODE=database-production-pilot
- MEDIA_STAGING_APPROVED=false
- MEDIA_PRODUCTION_PILOT_APPROVED=true
- NOKMEL_PRODUCTION_MEDIA_SERVICE_ID=<actual separate Render service ID>
- NOKMEL_PRODUCTION_MEDIA_STORE_IDS=<one to three distinct merchant store UUIDs, comma-separated>

Keep existing 2 MB per upload and product image limits. Pilot budget: 200
assets / 50,000,000 payload bytes per store, 600 assets / 150,000,000 payload
bytes across the database, including unattached images. This is not a hard
database-disk or billing cap: database overhead, other data, history, transfer,
and compute usage are additional. Check the actual provider usage before launch
and weekly (or after any anomaly); pause onboarding/upload before reaching the
free limit. Rotate the allowlist only after review; old assets continue to count.
Disable new writes by setting MEDIA_PRODUCTION_PILOT_APPROVED=false. Existing
authorized image reads remain available. No automatic deletion of customer data.

## Release sequence (all live actions separately authorized)

1. Finish actual Staging Telegram/COD acceptance, including its shutdown and
   isolation evidence. No duplicate testing of already accepted PWA flows.
2. Review the exact pilot PR and integrated main SHA; all five Foundation CI
   jobs must pass. Complete staging acceptance on the release candidate.
3. Review production security, ingress and the policy below **before** paying
   or provisioning. Confirm free-tier capacity for independent staging and
   production data and the actual Starter recurring price in the owner account.
4. Create a clean and separate Production database and runtime/migrator roles;
   apply reviewed migrations including 0041/0042 with verified least-privilege
   grants, and a separate service with auto-deploy off. Keep order intake,
   Telegram, optional integrations, image writes and schedulers disabled until
   their own acceptance. Runtime uses DATABASE_URL, not DATABASE_MIGRATION_URL;
   migrator credentials are not runtime credentials. Use a new CHANNEL_SECRET_KEY
   and distinct production secrets. Bootstrap Founder and verify MFA/recovery.
5. Deploy only the approved full SHA; verify build SHA, health, DB identity,
   isolation, no secrets in logs, and rollback target. Invite only the 2–3 real
   test merchants through existing founder/invitation flows; verify isolation.
6. Only after the required perimeter and actual Telegram identity/control
   acceptance, provision distinct Production manager IDs/tokens/webhook secrets
   (NOKMEL_PRODUCTION_STOREFRONT_MANAGER_* and
   NOKMEL_PRODUCTION_MERCHANT_MANAGER_*). Never reuse Stage managers. Current
   manager config requires a distinct HTTPS TELEGRAM_WEBHOOK_ORIGIN from
   APP_ORIGIN. Keep real order intake closed until merchant-specific acceptance;
   use COD only and no online-payment rollout in this discovery pilot.
7. Verify a single merchant flow and actual order, then invite the remaining
   merchants. Use existing dashboards and a simple manual pilot log: invitation,
   store completion, first real order, feedback, willingness to pay. No new
   analytics or subscriptions. Monitor service health/DB capacity and stop
   intake when needed. Record the actual recurring cost.

## Open Lead decision: trusted ingress

The binding [release policy](release-policy.md) still requires an independently
verified trusted edge for Production and real customer/webhook traffic. Direct
Render is public; host checks, HTTPS, login and webhook secrets alone do not
constitute that edge. The Stage-only exception does not extend to Production.
This PR does not revise the policy, change the Production Telegram origin
contract, enable direct ingress, or authorize production spend/traffic.
Before launch, the Lead must either verify a compliant low/no incremental-cost
perimeter and separate webhook ingress or explicitly review a narrowly scoped
pilot policy change with documented residual risks and security acceptance.
If neither is approved, keep live Telegram and customer data blocked.

