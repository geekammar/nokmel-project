# Founder account recovery runbook (owner-operated)

Recovering the Staging founder account is a reviewed, operator-only CLI action. The owner approves the identity, the environment and the operator; the operator executes from a trusted private workstation or authorized direct SSH. This runbook is Staging-only. Production is rejected by the command itself.

## 1. Before the session

- [ ] A trusted private terminal: a local interactive TTY with recording, terminal sharing, scrollback capture and screen sharing disabled. No CI, no redirected output, no remote support shell, no cloud SQL editor.
- [ ] The exact reviewed revision checked out with dependencies installed, or the approved pinned revision. Confirm the commit before running.
- [ ] From the environment secret manager, for this environment only: the approved Staging `DATABASE_MIGRATION_URL`, the `FOUNDER_MFA_ENVIRONMENT` label, and the `FOUNDER_MFA_SEED_KEYS` / `FOUNDER_MFA_ACTIVE_KEY_ID` / `FOUNDER_MFA_RECOVERY_KEY` configuration. Never copy secrets into chat, tickets or reports.
- [ ] Independently verify the approved Staging target in the provider UI before touching the terminal: Neon project `cool-feather-59248255`, branch `br-noisy-rice-bd4ou915`, database `nokmel_staging_clean`, and the approved migrator role `nokmel_migrator` — the direct (non-pooler) endpoint with TLS, the same isolated endpoint committed in the reviewed operator records (the endpoint pin). Set `FOUNDER_MFA_DATABASE=nokmel_staging_clean` and `FOUNDER_MFA_OPERATOR_ROLE=nokmel_migrator`; any other values are rejected.
- [ ] Independent identity verification of the founder completed, and the approved founder UUID, expected current email and owner-selected new email written down.
- [ ] The owner is ready to enter the new password personally at the TTY (twice), and the operator will not see it.

## 2. Execute the recovery

```text
FOUNDER_MFA_ENVIRONMENT=<approved-environment> \
FOUNDER_MFA_DATABASE=nokmel_staging_clean \
FOUNDER_MFA_OPERATOR_ROLE=nokmel_migrator \
DATABASE_MIGRATION_URL=<approved-migration-url> \
pnpm admin:mfa recover-account <founder-uuid> <expected-old-email> <new-email>
```

The command is bound to the canonical Staging target in three independent layers before any write: the connection URL must be **the exact verified Staging endpoint** — pinned by the SHA-256 fingerprint committed in the reviewed operator records (`scripts/ops/staging-afnan/plan.mts`, `scripts/ops/staging-inbox/run.mts`) over the tuple `[hostname, nokmel_staging_clean, nokmel_migrator, nokmel_render_staging]`, never the pooler, with verified TLS parameters and no broad hostname matching; the operator-supplied `FOUNDER_MFA_DATABASE`/`FOUNDER_MFA_OPERATOR_ROLE` must equal the canonical values; and the live connection identity (`current_database()`/`current_user`) is checked against the same canonical constants inside the transaction. A different Neon project or branch — even with the same database and role names — the runtime role, a pooler, or any misconfigured operator value is rejected with full rollback. There is no operator-supplied override for the endpoint.

The command prints the environment, the current email and the UUID, then the requested new email, the expected old email and the verified Staging target. Confirm with `yes` only after verifying every displayed value against the approved change. Then the owner enters the new password twice privately. The password is never an argument, never in the environment, never in logs and never in output.

What the transaction does, atomically: changes the normalized email and the password hash of the same account; revokes every founder session; deletes pending and activation challenges; clears the MFA factor and recovery codes; appends the restricted operator change record. The UUID, privileges, memberships, stores, invitations and history are unchanged.

What rejects it (with full rollback, leaving the account untouched): Production or any other database, a different operator role, a stale expected old email, a non-founder or disabled account, more than one platform admin, a normalized email collision with any account, an open invitation reserving the new email, a password confirmation mismatch, or any failure including an audit failure.

## 3. Post-recovery MFA activation (owner)

Follow the official procedure in [founder-mfa.md](founder-mfa.md#official-post-recovery-mfa-activation): issue a fresh activation code in the same private session, sign in on the dedicated Staging founder entry with the new email and password, enroll a replacement authenticator, save the new recovery codes offline, then sign in again from scratch with a new TOTP step and verify real access.

**Target verification for `issue-activation`:** before running `pnpm admin:mfa issue-activation <founder-uuid>` in the same session, independently re-verify the same approved Staging target: the same `DATABASE_MIGRATION_URL` endpoint (direct Neon, TLS), Neon project `cool-feather-59248255`, branch `br-noisy-rice-bd4ou915`, database `nokmel_staging_clean`, role `nokmel_migrator` — for example with a read-only `SELECT current_database(), current_user;` through the same connection and a check of the endpoint identity in the provider UI. Never issue the activation code against an unverified target; if the target cannot be re-verified, stop and do not proceed.

## 4. Close-out and records

- [ ] Read-only verification: same UUID, normalized email exact, founder count 1, account active with the privilege preserved, pre-change sessions revoked, fresh factor and recovery generation present.
- [ ] Record the operator, the identity check, the affected UUID, the environment and the result in the restricted offline change record. No hashes, seeds, codes or secrets in the record.
- [ ] Keep the offline recovery-code custody separate from the authenticator.

## 5. Limitations and rollback

- The action is bound to the canonical Staging target by fixed constants (database `nokmel_staging_clean`, migrator role `nokmel_migrator`, direct Neon endpoint, verified TLS) plus a live identity check; operator-supplied values can only match or be rejected. It cannot be replayed against Production, another database, the runtime role or a pooler.
- If the transaction fails, nothing changed; simply re-run after correcting the mismatch. There is no partial state.
- Rollback after a successful recovery means re-running the reviewed action in reverse (old email, new password) with the same approvals; there is no automatic undo. Audit history is append-only and is never rewritten.
- The email change is recorded through the existing audit actions with the `recovery` reason; there is no dedicated email-rename enum value until a separate approved migration adds one.
