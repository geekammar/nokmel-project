# Staging QA publisher

`scripts/deploy-rebuild-staging.mjs` publishes a verified `main` push to the
protected Rebuild Staging QA alias. It is Preview-only: it does not target
Production, run migrations, change Telegram setup, or modify Vercel
protection.

## Trigger and scope

The `deploy-rebuild-staging` job in `.github/workflows/ci.yml` runs only when
all four Foundation CI jobs pass on a push to `main`. It uses the
`rebuild-staging` GitHub environment and the `rebuild-staging-deploy`
concurrency group, so a newer push waits instead of cancelling the run in
flight.

The publisher follows the latest `main` after CI. It checks the branch head
before creating the deployment and again before moving the alias. A run that is
superseded by a newer merge may be skipped with a log line; the newer run is
responsible for promoting its SHA. A skipped run is not a successful
deployment and is not acceptance evidence by itself.

The job accepts only:

- repository `geekammar/nokmel-project`, event `push`, ref `refs/heads/main`;
- the checked-out full 40-character `GITHUB_SHA`;
- Vercel project `prj_HZtTmbxWTmUmd0SWvJNmDexJedCV` in team `ammarjab`;
- a `READY` deployment with no `target` (Preview) and the same full SHA;
- the QA alias `nokmel-rebuild-qa-ammarjab.vercel.app`.

Production aliases, foreign projects, short SHAs and unexpected deployment
hosts are rejected before any alias is moved.

## Flow

1. Read the current QA alias and record its deployment ID.
2. Create a Preview deployment for the exact `main` SHA and wait for `READY`.
3. Verify `/api/healthz` on the candidate returns the full SHA.
4. Confirm `main` still points at that SHA.
5. Move only the QA alias to the candidate.
6. Verify both facts through the QA alias before accepting the promotion:
   reading the alias returns the candidate deployment ID, and
   `/api/healthz` returns `status=ok` with the full merged SHA. A matching SHA
   with a different deployment ID is a failure, not a pass.

The final read-back uses the same bounded retry window as the health check
(five retries, five seconds apart) so a delayed alias update can settle. If the
deployment ID or the SHA still differs after the retries, the run fails.

## Failed alias verification

If the alias never points at the candidate deployment or never serves the
expected SHA, the publisher attempts one safe restore:

- it re-reads the alias and restores the recorded deployment only while the
  alias still points at the candidate this run moved;
- it restores only if the recorded deployment is still `READY`, belongs to the
  Rebuild Staging project, and has no Production `target`;
- if a newer run or a manual change moved the alias, it leaves the alias alone
  and logs the new deployment ID;
- after restoring, it reads the alias again to confirm the previous deployment
  is attached;
- the workflow run still fails after a successful restore, so acceptance
  cannot be inferred from a green deploy job.

## Required GitHub environment settings

In GitHub `Settings → Environments → rebuild-staging`, the deployment branch
policy must allow `main`, and the environment must contain these **environment
secrets**:

- `VERCEL_STAGING_TOKEN`
- `VERCEL_STAGING_BYPASS`

They are not repository secrets. Missing settings fail the job before
deployment with a configuration error and leave the QA alias unchanged.

If the move request fails, the same restore logic reads QA to determine whether
the request took effect. The publisher does not retry the move in that case.
It reads the alias again immediately before restoring. This read and the
restore are separate requests, so avoid manual alias moves during a run.

## Manual rollback

```sh
vercel alias set <previous-deployment-id> nokmel-rebuild-qa-ammarjab.vercel.app --scope ammarjab
```

Use the deployment ID recorded in the failed run log. Production aliases and
Vercel Authentication remain unchanged.
