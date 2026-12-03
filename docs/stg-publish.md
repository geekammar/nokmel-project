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
6. Verify `/api/healthz` through the QA alias returns the full SHA.

## Failed alias verification

If the alias never serves the expected SHA, the publisher attempts one safe
restore:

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

The `rebuild-staging` environment must allow the `main` branch and contain
these repository secrets:

- `VERCEL_STAGING_TOKEN`
- `VERCEL_STAGING_BYPASS`

Missing settings fail the job before deployment with a configuration error
and leave the QA alias unchanged.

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
