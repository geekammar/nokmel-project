# Founder account recovery runbook (owner-operated)

Recovering the Staging founder account is a reviewed, operator-only CLI action. The owner approves the identity, the environment and the operator; the operator executes from a trusted private workstation or authorized direct SSH. This runbook is Staging-only. Production is rejected by the command itself.

## 1. Before the session

- [ ] A trusted private terminal: a local interactive TTY with recording, terminal sharing, scrollback capture and screen sharing disabled. No CI, no redirected output, no remote support shell, no cloud SQL editor.
- [ ] The exact reviewed revision checked out with dependencies installed, or the approved pinned revision. Confirm the commit before running.
- [ ] From the environment secret manager, for this environment only: the approved Staging `DATABASE_MIGRATION_URL`, the `FOUNDER_MFA_ENVIRONMENT` label, the `FOUNDER_MFA_SEED_KEYS` / `FOUNDER_MFA_ACTIVE_KEY_ID` / `FOUNDER_MFA_RECOVERY_KEY` configuration, and the names of the approved Staging database and the approved operator role. Never copy secrets into chat, tickets or reports.
- [ ] Independent identity verification of the founder completed, and the approved founder UUID, expected current email and owner-selected new email written down.
- [ ] The owner is ready to enter the new password personally at the TTY (twice), and the operator will not see it.

## 2. Execute the recovery

```text
FOUNDER_MFA_ENVIRONMENT=<approved-environment> \
FOUNDER_MFA_DATABASE=<approved-database> \
FOUNDER_MFA_OPERATOR_ROLE=<approved-operator-role> \
DATABASE_MIGRATION_URL=<approved-migration-url> \
pnpm admin:mfa recover-account <founder-uuid> <expected-old-email> <new-email>
```

The command prints the environment, the current email and the UUID, then the requested new email, the expected old email, the database and the operator role. Confirm with `yes` only after verifying every displayed value against the approved change. Then the owner enters the new password twice privately. The password is never an argument, never in the environment, never in logs and never in output.

What the transaction does, atomically: changes the normalized email and the password hash of the same account; revokes every founder session; deletes pending and activation challenges; clears the MFA factor and recovery codes; appends the restricted operator change record. The UUID, privileges, memberships, stores, invitations and history are unchanged.

What rejects it (with full rollback, leaving the account untouched): Production or any other database, a different operator role, a stale expected old email, a non-founder or disabled account, more than one platform admin, a normalized email collision with any account, an open invitation reserving the new email, a password confirmation mismatch, or any failure including an audit failure.

## 3. Post-recovery MFA activation (owner)

Follow the official procedure in [founder-mfa.md](founder-mfa.md#official-post-recovery-mfa-activation): issue a fresh activation code in the same private session, sign in on the dedicated Staging founder entry with the new email and password, enroll a replacement authenticator, save the new recovery codes offline, then sign in again from scratch with a new TOTP step and verify real access.

## 4. Close-out and records

- [ ] Read-only verification: same UUID, normalized email exact, founder count 1, account active with the privilege preserved, pre-change sessions revoked, fresh factor and recovery generation present.
- [ ] Record the operator, the identity check, the affected UUID, the environment and the result in the restricted offline change record. No hashes, seeds, codes or secrets in the record.
- [ ] Keep the offline recovery-code custody separate from the authenticator.

## 5. Limitations and rollback

- The action is Staging-only by construction and requires the reviewed revision. It cannot be replayed against another database or role.
- If the transaction fails, nothing changed; simply re-run after correcting the mismatch. There is no partial state.
- Rollback after a successful recovery means re-running the reviewed action in reverse (old email, new password) with the same approvals; there is no automatic undo. Audit history is append-only and is never rewritten.
- The email change is recorded through the existing audit actions with the `recovery` reason; there is no dedicated email-rename enum value until a separate approved migration adds one.
