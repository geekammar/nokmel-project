# Stage COD: Neon isolation and migration 0043

**Code and CI are not permission to run this workflow. No grant, role, hosted migration, deploy, test window or permit is authorized by this document.**
Staging and Neon stay on Free. Keep Rooh public intake closed. This does not change
0042, COD, stock, storefronts, tokens or Telegram. No Production path.

## What is and is not isolated

- Direct pinned TLS/verified identity/SCRAM channel binding and short owner approval remain.
  Issuer is exactly `nokmel_stage_cod_operator`, NOINHERIT, no ownership, no elevation,
  no incoming role it can assume, no role settings, finite password validity ≤15 minutes and connection limit 3, named
  non-grantable CONNECT/USAGE/EXECUTE; only one application database and one application routine, plus the exact provider-built-in residual below.
  Effective CONNECT, CREATE **or** TEMP on any other application database denies,
  including disabled databases, inherited/public privileges and any future database.
  The shared predicate checks effective application table/column/sequence/routine rights,
  named grants, grant options, foreign server/wrapper access and explicit PUBLIC parameter
  or application default ACLs. It reads catalog metadata, not business rows.
- The strict, no-exception topology requires no sibling privileges **and** no role edges.
  Otherwise all three builtin databases must match their name, fixed OID, flags,
  cloud_admin/OID 10 ownership and exact ACL: `postgres/5` default (PUBLIC CONNECT/TEMP);
  `template1/1` template, connectable, PUBLIC CONNECT only; `template0/4`
  template, nonconnectable, PUBLIC CONNECT inert. No other named grants on these.
  No login to template0. No database-name wildcard or exemption for legacy, template
  copies, arbitrary Neon-owned databases or all system schemas.
- Only one edge is allowed in that topology: the issuer is the role being administered;
  the member/custodian is the named `nokmel_migrator`, owner of both the target DB and
  reviewed definer function, and has CREATEROLE. The grantor is bootstrap
  `cloud_admin` OID 10/SUPERUSER. ADMIN=true, INHERIT=false, SET=false. Any other
  issuer edge, or another principal granted membership in the custodian (except
  cloud_admin), or any non-bootstrap member of the bootstrap role, denies.
  **ADMIN remains material authority**: the custodian can manage
  the login and delegate authority. Approve its actual human/credential custody and
  effective cloud administrators, CI access and privilege paths before provisioning;
  matching catalog names is not a custody attestation. No console/API default elevated
  membership is accepted.
- System DBs are not empty/SQL-disabled. PostgreSQL/Neon builtins, public temporary
  storage where provided, and vendor/extension invoker functions remain. Metadata
  reference hashes are for the two exact databases on the approved branch/release,
  not a promise to block every SQL operation in the cluster. Never revoke provider
  ACLs or normalize a newly observed hash to make an operation pass.
  [Neon system privileges](https://neon.com/docs/security/security-overview) ·
  [Creator membership](https://neon.com/docs/manage/roles#why-you-cant-revoke-the-creators-membership).

### Accepted design residual: three provider LO creators on the exact Stage target

**Acceptance of this PR design is not approval to provision, issue, merge, apply or deploy.**
In the existing Neon topology (including the exact creator edge, system DB pins and
two catalog proofs), and only in `nokmel_staging_clean` / OID 311296 on the previously pinned
Stage endpoint, permit the following immutable PUBLIC EXECUTE defaults owned by
`cloud_admin` OID 10, with no grant option:

| Builtin | OID | Internal symbol |
|---|---:|---|
| `pg_catalog.lo_create(oid)` | 715 | `be_lo_create` |
| `pg_catalog.lo_creat(integer)` | 957 | `be_lo_creat` |
| `pg_catalog.lo_from_bytea(oid, bytea)` | 3457 | `be_lo_from_bytea` |

The two non-public `lo_import` overloads are pinned and must remain inaccessible;
server-side `lo_export` must also be inaccessible. No additional overload, custom ACL,
owner, grantor, delegated grant, SECURITY DEFINER, schema or implementation substitution.
The zero-edge/non-Neon branch still rejects *all* executable LO creators. No exceptions
for legacy application database rights. This is **not** absolute EXECUTE-only SQL.
Stage inventory used catalog rows only, not LO contents or calls to any of these routines.

A holder of a raw login can create and modify its own persistent LO, consume quota, and
leave storage behind after expiry/NOLOGIN. The client never invokes a creator. The
CLI and database check empty target LO metadata before the fixed operation, and every
completed or failed invocation that opened a validated target performs a fresh independent
read-only LO postflight before reporting success. Freeze DDL, start from zero and
close before giving another invocation access. A clean snapshot does not prove that
nothing was created and removed between snapshots. Unexpected LO or unreadable postflight:
**stop, disarm, retire access, preserve evidence; never read contents or auto-delete**.
Any investigation or targeted removal requires separate approval. There is no guarantee
of a byte cap or damage-free execution if the credential is stolen.
[Neon builtin function privileges](https://neon.com/docs/manage/database-access#built-in-function-privileges).

## Release gates and stopping conditions

1. Inspect the target, release, immutable 0042 ledger row and old function body first.
   0042 migration file SHA-256: `dd92e16ff9f328424f8c703cf58f540714e04ebe8b58302b6d9f819215e77be2`.
   0043 migration file SHA-256: `98a99dcbe6bdedb883e1e36ed25448d8d9e2393df4a8fe05f471d94bece5890f`. The migration validates the
   old body before replacing only authorization checks on the same function. Postcheck:
   new body SHA-256 `ed28e23ea224ec53277e094825d9925303ff3a989ca3ed36d243a91e2aa95ddf`, same OID, owner, arguments,
   SECURITY DEFINER, fixed search_path/TimeZone and ACL; exactly one new ledger row,
   no permit, issuer, grant, schema, store/intake, order or stock changes. Use the
   same non-sensitive tenant witnesses used for 0042. The existing 0042-only protected
   workflow is **not** authority or tooling for 0043; do not edit/bypass its hash
   or ledger guard. A separately reviewed dedicated 0043 Inspect/Plan/Apply with
   native approval and serialized target pinning is required before application.
2. Freeze relevant role/credential/DDL changes. Review legacy consumers, their
   explicit CONNECT/TEMP needs, pooled/background/archived jobs and rollback plan.
   The old `nokmel_staging` still grants PUBLIC rights. Do not connect as issuer,
   expose a credential or change the database until the impact audit and separate
   owner approval are complete. Never substitute an exemption for closing it.
3. Before separately authorizing a short-lived issuer, a custodian must verify the
   shared DB/role policy and both fixed per-system-database catalog hashes on the
   same direct endpoint with an **already-authorized** verifier, using read-only
   transactions, `SET LOCAL search_path=pg_catalog`, and the catalog SQL from the
   reviewed CLI. Inspect no application rows and execute no custom routines.
   Template0 is never opened. Unavailable catalog/unknown access/hash drift means
   stop; independently review provider or application changes before changing pins.
4. Per CLI invocation, verify the fresh Founder receipt before credential release.
   On every transaction, including readback, the CLI rechecks the shared policy;
   in the Neon case it independently connects to the two fixed system DBs over
   bound TLS with the same login, verifies exact identity/read-only status, computes
   only pinned metadata digests (both within 10s), then rechecks the Founder proof
   before calling the SQL function. No caller-provided hashes or cross-DB extension.
   The SQL function always rechecks its local/shared scope. PostgreSQL cannot make
   separate databases' catalog snapshots atomic: a direct function invocation
   does not itself execute the two catalog probes or verify the HTTPS Founder
   receipt. This is why issuer custody, prior inspection, dedicated host and the
   administrative change freeze are mandatory, not optional CLI attestations.
   An actual issuer's catalog readability/limited application data access must be
   evidenced after separately approved provisioning. No live issuer tested by this PR.
5. On unexpected state, deny further credential release and stop. For release rollback,
   disarm the Stage capability first and close existing sessions via the approved
   custodian route (password expiry alone does not kill a session). Preserve permits/
   order history and the migration ledger. Do not edit/rerun 0042, delete ledger
   rows, roll back provider defaults or run an automatic down migration. Any later
   restoration of the old guard is a separately reviewed forward migration pinned
   to the observed function/ledger state; the older binary intentionally rejects
   the 0043 body. A live permit, if any, needs separately authorized controlled
   cleanup, not deletion of rows or re-opening public intake.

## One invocation, one credential release

Prepare and rehearse independent closure *before* enabling a login. Use only the
proved, owner-controlled non-root Linux executor and the separate Founder browser/MFA
session. No CI/Actions runner, shared agent host, web runtime, argv, environment,
temporary credential file, shell history, chat, recording, cache or artifact may
carry the issuer secret. Verify the clean SHA, binaries/dependencies and absence of
higher-privileged agent access. The independent custodian—not the CLI—checks the exact
approval, hands off only this isolated credential on a private anonymous FD3, and
does not disclose the administrator credential. If host, custody or emergency closure
are unproved, no issuance. Do not use native Android or pretend PRoot is isolation.

Each plan/issue/plan-revoke/revoke gets its own random password release, normally 10
and never more than 15 minutes, no later than permit end for issue. A still-fresh
60-second Founder receipt and separate approval of the mutation's *exact* plan digest
remain mandatory. Cap at three normal connections (one target + two simultaneous
read-only system proofs). A session count cap is not a resource/byte cap.
No automatic renewal; an authorized post-window revoke-only operation needs a fresh
release and cleanup receipt. The maximum Telegram/permit window is not the password TTL.

On completion, failure, expiry or uncertainty: the independent authorized custodian
first sets this exact issuer NOLOGIN and invalidates its password, commits and verifies
both controls without exposing password hashes. Then terminate only sessions matching
this exact role OID on the pinned Stage compute, across *all* databases, accounting
for races; re-read to confirm zero sessions and no new login. Password expiry alone
does not end existing sessions. Before giving another release, independently re-read
target LO metadata (zero), permit state and closed public intake; do not touch business
rows. Unproved termination/unknown write or LO drift: keep disarmed, retain evidence,
alert the owner/Lead; never auto-retry a mutation, delete LOs or re-enable the login.
Logical postflight and credential retirement are separate evidence; to establish complete
rollback also verify the Telegram/provider and normal test order/cancellation gates.

## Dedicated migration runner (manual, native owner approvals)

The reviewed SQL and journal are pinned to the merged #217 release `5514ad99b1b43bc061965e146f2f6119b4e47f6d`. This operator only installs the 0043 definition and its normal Drizzle ledger entry. It never runs COD, changes ACLs, creates logins, deploys, or contacts Telegram. Do not run while any Telegram or COD window is open; freeze writers, preserve existing bot history, and keep general intake closed throughout.

1. After the operational PR itself is reviewed, merged and green on the exact protected main, separately authorize configuration of the **existing-checked** Environment `nokmel-staging-migration-0043`. Configure the sole exact owner reviewer, no administrator bypass, custom branch rule `main` only. Pin its numeric ID in repository variable `NOKMEL_STAGE_0043_ENVIRONMENT_ID`. The approved custodian supplies the five `NOKMEL_STAGE_0043_*` migration secrets directly within that Environment. No COD issuer credential belongs here. Never grant access to another branch, reuse a PR secret, display a URL or make a missing Environment by dispatching.
2. From `.github/workflows/staging-0043.yml` (protected main, first attempt), dispatch `inspect`, then natively review it. Require the exact approved isolated target, canonical role/ownership and configured 0041/0042 ACLs, intact ledger of 43 rows, original operator source, no issuer/permits/large objects, closed intake and one active merchant owner. If already `0043-ready`, inspect only; do not apply again.
3. Dispatch `plan` against that successful Inspect run with a separate native owner review. Record its id and 64-hex digest and review the SQL: one existing routine definition, one ledger append, **no grants or role changes**. The digest binds target, source, operator commit, exact Plan run, function OID/ACL, data witnesses and expected ledger. If the data, source or target drifts, start with Inspect rather than forcing the old plan.
4. Only after independent Apply authorization, dispatch `apply` with that Plan id/digest. In GitHub's native environment review enter `APPLY 0043 <PLAN_RUN_ID> <DIGEST>`. In the common serialized migration group, the runner locks the ledger, rechecks the plan, applies via Drizzle in that transaction, and independently confirms the committed target and row versions. The version witness compares existing bot/order/link history without exporting its contents. If the connection fails around commit or a postcheck drifts, do not retry Apply: inspect first and investigate. No automatic down migration or ledger deletion.
5. Report the run IDs and successful fresh 44-row readback with same function identity/ACL, new body hash above and unchanged store witnesses. A PASS here is not proof of COD issuance, operational host isolation or Telegram acceptance.
