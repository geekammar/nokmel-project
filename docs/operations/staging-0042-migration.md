# Protected Render Stage migration 0042

**Draft operator; synthetic rehearsal only until separate approval.** This is not an
instruction to dispatch it now. It provisions neither a GitHub environment nor a DB role.
No web-service deploy, Telegram/provider operation, permit, order, SKU or tenant write is
part of this workflow. The older 0041 workflow, its role rights, environment and pinned
release remain unchanged; it cannot be repurposed to apply 0042.

## Exact review boundary

| Item | Pin |
|---|---|
| Protected repository/branch; owner actor | geekammar/nokmel-project (1476948305), main only, original native user 194697160 |
| Reviewed merged source / tree | `4c561cdf99fa3f7ae4bb9980ee4049c543145cd2` / `5f97da730ce1d6ba53912a6d9b67102d146feba1` |
| Foundation CI for that release | [push run 51658899382](https://github.com/geekammar/nokmel-project/actions/runs/51658899382), workflow ID 434929661, exactly five successful jobs |
| 0042 SQL SHA-256 | `dd92e16ff9f328424f8c703cf58f540714e04ebe8b58302b6d9f819215e77be2` (11 statements, no backfill or runtime grants) |
| 0..42 journal SHA-256 | `ab8b3da72c279b00d7eef58c56dc491d5c8b42aad1d9bb2b4c38ce9a10f6860e` |
| Prior / new ledger | exactly 42 → 43 ordered rows; 0041 timestamp 1797960000000, 0042 timestamp 1798135200000 |
| Ledger fingerprints | before `55b07d00994fe36d1a87a1642c87e28ad02832cf1c2c3c009ca49b896990a03d`; after `e469aa164f237fc190f19f14a287cb988e9545a5c6697948c80ac6b6cfdb95d7` |
| Neon / service | project cool-feather-59248255; branch br-noisy-rice-bd4ou915, database nokmel_staging_clean; srv-dcj6akuc6qcc73af6skg |
| DB role boundary | direct pinned endpoint + TLS hostname verification/channel binding; nokmel_migrator → only the existing nokmel_render_staging role; no runtime credential used |

Fingerprints use UTF-8 `created_at:hash\n` in ledger order. No SQL from an unreviewed
PR or later schema is ever used with a credential. The reviewed operator comes from
its own protected main commit; the migration is separately checked out by the pinned
release SHA. These are deliberately two different revisions. The operator validates
tree identity, clean immutable migration sources, every SQL hash, full journal and
ledger prefix. Source changes, regenerated files or future migrations stop the run.

## Provisioning and authorization (not included)

**The environment is not created by this change.** Only after separate approval may
the owner set up a dedicated protected GitHub Environment `nokmel-staging-migration-0042`.
It must allow precisely the trusted main branch, no tags or admin bypass, and require
the sole owner as native reviewer. The initiating owner may self-review because this
is a sole-owner workspace; the native review and explicit Apply confirmation are still
distinct actions. Use this environment's numeric ID as the independently reviewed,
nonsecret **repository** variable `NOKMEL_STAGE_0042_ENVIRONMENT_ID`. An unset variable,
missing environment, unprovable policy or missing native approval blocks the workflow.
Do not rely on GitHub implicitly creating a missing environment; freeze environment
deletion, renaming and protection changes for the full ceremony.

After dedicated credential-source approval, and only in that protected environment,
provision `NOKMEL_STAGE_0042_DB_HOST`, `NOKMEL_STAGE_0042_DB_NAME`,
`NOKMEL_STAGE_0042_MIGRATOR`, `NOKMEL_STAGE_0042_RUNTIME_ROLE` and
`NOKMEL_STAGE_0042_MIGRATION_URL` for this exact direct clean-Stage database.
Existing 0041 authorization does not authorize copying its secrets, exporting a Render
environment, or installing a Production, Telegram or app-runtime credential here.
If a sanctioned credential path is unavailable, stop. The release identity and
connectivity are checked again by the executable using the reviewed direct endpoint
fingerprint, canonical role/DB, TLS/SSL expectations and PostgreSQL catalog checks.
The role check targets PG16–18; no assumption that hosted DB runs the CI version.
The migration requires no new paid service and is not run by application startup.

## Future authorized sequence

1. **Inspect** on protected main, first attempt. The owner explicitly dispatches and
   natively approves the inspect run. Record its ID and expected `0042-absent`
   (`0042-ready` means it is already applied and this migration must not be replayed).
   Inspect is a repeatable-read, read-only transaction. No partial/broken state is
   promoted to ready.
2. **Plan** is a different owner-approved dispatch, linked to that successful Inspect.
   Same operator SHA, release SHA, repo, branch and protected environment identity.
   Plan does not mutate or mint anything. Record its approved run ID and 64-lowercase-hex
   digest from the verified native workflow result. The digest binds release/CI,
   endpoint identity and runtime role, permitted grants, full pre/post ledger,
   store witness and the unique plan run ID. For human review, compare mode and SHA,
   scope/target, output, elapsed time and digest; a separately authorized private readback
   may provide counts to the owner. Public job logs do not print tenant counts. The digest itself is not
   proof of human authorization.
3. **Apply** only after separate instructions for hosted 0042 and its two runtime
   grants. Enter the exact successful plan run ID and digest; follow the workflow's
   required native review-comment syntax: `APPLY 0042 <plan_run_id> <approved_digest>`.
   Each linked predecessor must be a successful original run no more than four hours
   old. The protected Plan publishes its evidence in a GitHub job explicitly named
   `0042-plan-<digest>`; no user-controlled artifact is downloaded or executed. The workflow verifies prior run statuses,
   plan result and age, original owner approvals, unchanged protected operator SHA and
   destination before releasing the credential to the operator step. Do not rerun a
   failed/cancelled/expired run or bypass missing provenance. New plan, new decision.
4. Enforce a short quiet window for merchant edits. The operator checks active Rooh
   `58b86706-ffac-446d-9d2f-c79896bf08df`, intake=false/revision 0 and one active
   non-platform owner. It requires absent order/conversation/managed links, attempts,
   claims, targets, reservations and events. Hashes of ordered, store-scoped identity,
   layout/settings, memberships, catalog/SKUs, on-hand stock, zones, image metadata and
   actual media contents are calculated **inside PostgreSQL**; raw private rows or image
   bytes are not reported.
5. Apply rechecks the exact planned state under the shared migration/ledger lock, then
   runs only the official pinned 0042 Drizzle migration **inside a native savepoint
   on the same connection and outer transaction**. This creates an empty permit table,
   with database single-use, tenant FKs and no-fulfillment guards. The migration ledger,
   schema and these exact grants must commit together:
   - SELECT on public.staging_cod_permits to nokmel_render_staging.
   - Column UPDATE on bound_quote_id, consumed_at, consumed_order_id to the same role.
   No INSERT, revocation, issuance, table UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER,
   MAINTAIN, grant option or public grant. No grant to any operator. Check actual
   effective/SET-role access as well as explicit table/column ACLs. Migration role
   ownership and DB-owned guard functions are essential; do not replace their checks
   with broader DML on related tables. The underlying COD operator role must remain
   absent during this specific migration rollout.
6. Before commit require complete 0042 state, zero permits, exactly the reviewed
   function bodies/signatures/settings, constraint semantics, enabled triggers,
   FKs/indexes and unchanged Rooh witness. After commit repeat in a fresh read-only
   transaction; evidence in job logs is sanitized state, plan digest and tenant witness
   only. Aggregate counts are validated internally, not published with merchant data. Do not deploy from this workflow or treat its green status as provider
   acceptance. Preserve the SHA-pinned logs and original owner approvals.


## Transport attestation and redacted failures

[Neon terminates client TLS at its proxy](https://neon.com/docs/connect/connect-securely#check-that-a-connection-is-encrypted),
including on a direct compute endpoint. PostgreSQL's own SSL statistics describe the other hop,
not the session between the operator and Neon. A successful read of those statistics (true or
false), a separate TLS probe, or a prior connection is **not** proof for a privileged transaction.

Both protected CLIs instead use the same pinned Postgres.js 4.1.1 transport helper. Each
transaction, including independent postcommit readback, gets a fresh single-connection client.
The driver receives the exact already-validated DNS target/SNI, Node's default trusted certificate authorities, TLS 1.2+
and mandatory certificate verification. Node verifies the certificate chain; the peer callback
checks the pinned hostname against the leaf certificate. Driver-effective host, port, SSL
options, role, database and mandatory SCRAM-PLUS channel binding are checked. The callback's
single-use witness and an authenticated query are verified on the same leased transaction
before guarded operations are reachable. No raw socket-introspection API, new CA, fallback
credential, alternate hostname, globally latched proof or provider call is used. Production
callers still reject trust/environment overrides. A missing or mismatching witness, failed
handshake or authentication, or ambiguous transaction end stops the run.

Only a fixed diagnostic label is logged on failure (for example TLS_PEER, CHANNEL_BINDING,
AUTHENTICATION, DB_IDENTITY, PRIOR_ACL, LEDGER, CATALOG or TENANT); never log exception text,
SQL, certificate data, connection URL, credentials or tenant rows. The label narrows triage;
it is neither authorization to retry nor evidence that a mutation committed. If a guarded
operation or durable readback is uncertain, inspect before any further change.

## Failure is a stop

Partial schema or rights, dirty or extended ledger, unreviewed default ACLs,
workspace mismatch, broader role privilege, insufficient readback rights, issuer role
present, changed owner/catalog/media, open intake or any new store-side activity:
**stop without changing it**. A pre-commit failure rolls back the migration,
rights and ledger together; do not manually edit the ledger or drop a table to
force it. A network failure during commit or a failed independent readback is
**unknown** until an authorized Inspect run proves durable state. Never infer
rollback or success from a failed/successfully submitted transaction. There is
no automated repair, deployment, restore or retry.

**After migration only:** app release, creation/provisioning of the distinct
protected permit issuer, legacy webhook cleanup, token custody/rotation, paid
capacity, live registration/window, and any order each retain their separate
approval requirements. The data-plane operator
[`scripts/ops/staging-cod/permit.mts`](../../scripts/ops/staging-cod/permit.mts)
is not the schema operator and must not use a migrator credential. See
[permit migration](staging-cod-permit-migration.md) and [issuer boundary](staging-cod-operator.md).


### Tenant query protocol isolation (proposed)

Protected Inspect run 51723774452 lost the connection at TENANT query 1 on
both attempts, including the warm second connection. Separately, the same SQL
with the same Stage migrator role in a Neon read-only repeatable-read transaction
returned the expected closed-intake/untouched witness; EXPLAIN ANALYZE reported
0.87 ms planning and 1.546 ms execution. This rules out a generally invalid or
slow query in that observed provider-side path, not the root cause of the
GitHub wire failure.

The one source-pinned tenant statement is now parameterless, so the locked
Postgres.js driver uses its simple query protocol instead of Parse/Bind.
Only the fixed reviewed UUID literal replaces the bound value; the statement's
scope, checks, aggregates and digest remain identical. A disposable PostgreSQL
regression compares complete results, including the digest, using both protocols
in the same snapshot. Existing bounded read-only recovery, TLS/channel binding,
source/target pins, native approvals, SQL migration, runtime grants and Apply
transaction semantics remain unchanged. This is a testable transport hypothesis,
not authorization to run or a claim of hosted success.
