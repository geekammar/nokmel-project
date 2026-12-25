# Stage COD: Neon isolation and migration 0043

**Source/CI only. No grant, role, hosted migration, deploy, test window or permit is authorized.**
Staging and Neon stay on Free. Keep Rooh public intake closed. This does not change
0042, COD, stock, storefronts, tokens or Telegram. No Production path.

## What is and is not isolated

- Direct pinned TLS/verified identity/SCRAM channel binding and short owner approval remain.
  Issuer is exactly `nokmel_stage_cod_operator`, NOINHERIT, no ownership, no elevation,
  no incoming role it can assume, no role settings, finite login validity ≤4h, named
  non-grantable CONNECT/USAGE/EXECUTE; only one application database and one routine.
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

### Additional target blocker: persistent large objects

On the **application** database, absent table grants do not rule out reading/writing
a pre-existing PostgreSQL large object or creating a new one with a core function.
The SQL and CLI both deny if any target large-object metadata exists or if the issuer
can execute any `pg_catalog.lo_create`, `lo_creat`, `lo_from_bytea` or `lo_import`
overload (including effective PUBLIC rights). No LO contents or provider routine
are read/executed by this guard. This is not a system database exemption.

Stage catalog-only evidence (2026-12-25 21:01 UTC, no LO calls or data reads):
zero existing LO metadata rows, but three creators (`lo_creat`, `lo_create`,
`lo_from_bytea`) are cloud_admin-owned with PUBLIC EXECUTE on the *clean target*.
[Neon builtin function privileges](https://neon.com/docs/manage/database-access#built-in-function-privileges)
are not tenant-revocable. **NO-GO for
provisioning or any live credential release while an unapproved creator is reachable.**
Closing the old database ACL alone does not solve this. Stronger hypothetical fixture
ACLs are not evidence for a hosted role. Do not attempt global revocation, a Neon
upgrade or automatic fallback. An alternative custody design or explicit change
of the approved application-risk boundary requires a separate Lead/owner decision.
The guard does not claim to prohibit all ordinary PostgreSQL session/builtin activity.

## Release gates and stopping conditions

1. Inspect the target, release, immutable 0042 ledger row and old function body first.
   0042 migration file SHA-256: `dd92e16ff9f328424f8c703cf58f540714e04ebe8b58302b6d9f819215e77be2`.
   0043 migration file SHA-256: `95bba8d71bb1540e010288ab38a7b4edcb742ea45de70fdcf111cb9a9c8a69b8`. The migration validates the
   old body before replacing only authorization checks on the same function. Postcheck:
   new body SHA-256 `e2618ce7de3ff0b954f283b93ef3c285424970f1f6aba4a48992898270cc911a`, same OID, owner, arguments,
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
