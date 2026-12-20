# One-time manual Staging migration 0039

Do not add a credential, dispatch, or merge the app from this document alone. This runner is separate from Foundation CI and Render. It cannot run on a PR, a push, a schedule, another branch, or an unprotected main. It has no ability to deploy or connect Telegram. It reviews exactly the migration files from PR #177 head d0a2aa8e0a956cd0344fdc0ae0cb1687935aa999 after verifying the five successful Foundation jobs (run 50656955537); it never executes code or installs dependencies from that ref.

## Protection gate (currently not met)

- Before creating or storing any migration credentials, independently verify that the default main branch is protected by required change review and checks (no unreviewed direct changes or equivalent bypass), and that the code of this workflow and its local operator was reviewed through that control.
- Create a separate GitHub Environment named **nokmel-staging-migration-0039** with the exact custom branch policy **main only**, no tags, required independent reviewer(s), prevent self-review, and administrator bypass disabled. Verify each setting in GitHub. The person dispatching and the independent approving reviewer must be different eligible principals. Stop if the GitHub plan or current team cannot enforce these controls or if the operator and reviewer identities are the same.
- The existing rebuild-staging environment is not a substitute. Do not use repository-wide credentials, Production credentials, or give credential access to a branch or earlier workflow. Disable Actions runner/step debug logging for this operation.
- Verify the provider project/branch/DB mapping and the least-privilege migrator/runtime with the independent operator, then populate only the following **environment secrets** (not variables; public runner setup can display environment variables). Keep endpoint/role metadata out of workflow inputs, logs and commits. No credential should leave the operator’s approved secret manager.

Environment secret names (values intentionally omitted):

- NOKMEL_STAGE_0039_DB_HOST
- NOKMEL_STAGE_0039_DB_NAME
- NOKMEL_STAGE_0039_MIGRATOR
- NOKMEL_STAGE_0039_RUNTIME_ROLE
- NOKMEL_STAGE_0039_MIGRATION_URL

The URL must be for the verified direct isolated Staging endpoint with channel_binding=require. The runner also checks a pinned fingerprint of the approved target metadata before opening any connection; a different target is not a valid input. The runner retains the original URL and independently requires certificate/hostname verification as well as required PostgreSQL channel binding. Stop on transport, certificate, binding, identity, ledger, or permission errors; never weaken them. Do not substitute a pooled endpoint.

## Manually inspect, then independently approved apply

1. Once the reviewed runner is on protected main and GitHub protections are verified, choose **inspect** for the manual workflow on main. This reads the guarded target only. The clean expected result is 39 ledger rows / helper absent; 40/ungranted or 40/ready refers to already applied schema and must be reconciled independently.
2. Only under the separately authorized Staging migration operation, choose **apply** and obtain the independent environment approval. The runner verifies the same preflight, uses the locked official Drizzle migrator for exact 0039 and its standard ledger update, confirms a fresh readback, then grants the two explicitly reviewed privileges (schema USAGE, function EXECUTE) in a second transaction. It rejects unexpected ACLs, roles, PUBLIC access, grant options, membership UPDATE or partially applied grants. Run operations serialize; exact ungranted or ready state is resumable after inspecting, never an invitation to bypass a failure.
3. Verify the job reports 40 ledger rows / helper ready. Use a fresh independent inspect after a failed or uncertain write before retry. Application merge/deploy and Stage acceptance are separate approvals and operations. Do not re-enable any conversation/Telegram flags or operate Production from this workflow. Remove the one-time secret/environment binding after the approved acceptance through the normal administrative procedure, not by this workflow.
