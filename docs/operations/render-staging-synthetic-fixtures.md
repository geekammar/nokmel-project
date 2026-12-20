# Protected Render Staging fixture (operator only)

This is an isolated acceptance fixture for one designated synthetic merchant. It is not a provider integration, auth bypass, migration, deployment
hook, general-purpose seeder, or permission to change Staging/Production.

## Preconditions

- Independently verify that the reviewed, no-egress Staging inbox guard is
  deployed at the exact healthy Render SHA. The approved protected Staging access
  gate and its external integrations deny stay in place. Check that the only
  conversation pilot is the exact synthetic store; no wildcard or other tenant.
- Use the non-secret Staging flags/origin described in the [Staging runbook](render-staging.md)
  plus the exact synthetic inbox flag and UUID. The operator process must have an
  already-approved direct, TLS-verified `DATABASE_MIGRATION_URL` for the clean
  Staging database only. Keep the connection and the following independent
  operator pins outside the repository and out of the web service's worker env:
  - `NOKMEL_STAGING_FIXTURE_EXPECTED_ORIGIN`: verified protected Render origin.
  - `NOKMEL_STAGING_FIXTURE_EXPECTED_DATABASE_TARGET`: verified direct Neon
    hostname plus the isolated database, in `hostname/database` form. Obtain it
    from separate approved staging inventory, not the connection string itself.
  - `NOKMEL_STAGING_FIXTURE_STORE_NAME`: exact existing synthetic Arabic name.
    The one authorized fixture UUID comes from the approved synthetic inbox
    configuration, exactly equal to the entire conversation pilot.
- The verified target must be a direct Neon endpoint with the isolated
  `*_staging_clean` database and the designated migration role; the server
  identity and stored merchant name are checked again. Production, legacy
  Staging, connected real providers, and unexpected buyer or queue data are
  refused. Authentication and ordinary roles remain unchanged.
- The fixture must never be run automatically during deploy, migration, CI, or
  browser startup. Unit/database acceptance runs only on disposable loopback.

Run from the reviewed checkout with `node --conditions=react-server --import tsx
scripts/seed-render-staging-synthetic.ts`. It defaults to a read-only plan.
`--apply` is a separate, authorized action. No argument provisions an account,
starts a scheduler, enables intake, sends a Telegram message, or uses a payment
provider. Results are aggregate, never raw messages, buyer information, or secrets.

## Scenarios and stop conditions

1. `--apply` (after preflight) seeds Arabic product/shipping inquiries and an English
   general inquiry. It uses the existing durable append writer and stable source
   keys. The exact fixture channel row is a **suspended foreign-key placeholder**:
   no active bot identity, valid token, verified activation, or delivery binding.
   Synthetic buyers use non-Telegram identifiers. Inbound examples and subsequent
   dashboard-only replies do not need or imply a real chat.
2. `--apply --cod` optionally seeds one real domain **synthetic COD test order**,
   queued for merchant handling. If intake is paused, stop; the script refuses to
   change it. Only an independently approved operator using the existing audited
   Founder control and fresh step-up may temporarily resume intake on this
   protected fixture. Pause again through that same control after the check. The
   order reserves one unit through the normal domain on this test store. Its
   buyer receipt intent is made terminal (not labelled “sent”) inside the same
   transaction, before it can become visible to any worker. Nothing remains queued.
3. `--apply --wallet-review` optionally seeds one manual wallet evidence review,
   using a generated **NOT A TRANSFER** reference (the supported reference-proof
   path) and a fictional invalid phone. It refuses unless the test wallet's
   existing recipient, invalid phone, and exact bilingual **do not transfer**
   notices match the reserved profile in the script. Do not overwrite an unknown
   wallet via this tool. A separately authorized, normal merchant settings
   change is required for the fake profile, or skip this phase. There is no
   actual transfer, payment link, or screenshot copied from a real person.
4. Rerunning the same phase adds neither duplicate cases nor old deliveries.
   The script checks the fixture fence again before commit and rolls back
   unexpected live state. If a test case has progressed, keep its history; do
   not clear records or reset a store as routine QA.

Browser acceptance: only this merchant sees its test threads and order cases;
in-app replies/close/reopen use the approved dashboard-only behavior; no pending
buyer intents or outbound delivery attempts are allowed. This setup does not
validate physical Android or Telegram end-to-end delivery, managed bot linking,
or real payment providers. Those require separate approved environments/tests.

If removing either opt-in before a build rollback, use the
[staged disable and rollback sequence](render-staging.md#roll-back-a-synthetic-opt-in-before-reverting-the-build).
Never leave the legacy feature approvals or conversation allowlist enabled on
an older build. Verify the no-write and no-egress denials on both revisions;
leave existing fixture history and media in place.
