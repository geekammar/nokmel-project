# Portable deployment

Nokmel runs as a Next.js Node server. The Vercel workflow publishes to the current QA environment and is separate from the application runtime.

## Build and run

From a reviewed checkout with Docker:

```sh
docker build --build-arg BUILD_SHA="$(git rev-parse HEAD)" -t nokmel .
docker run --rm -p 3000:3000 --env-file /path/outside/repo/nokmel.env nokmel
curl --fail http://localhost:3000/api/healthz
```

Alternatively, use Node and pnpm versions pinned in the repository, run `pnpm install --frozen-lockfile` and `pnpm build`, then run `pnpm start --hostname 0.0.0.0`. The Node server accepts the platform-supplied `PORT`. Set `BUILD_SHA` to the full SHA of the source used for this deployment. Verify that the SHA from `/api/healthz` matches the candidate. This endpoint identifies the running build and does not check database connectivity.

## Move to another host

1. Create a Docker web service (for example on Render) or a Node web service using the commands above. Configure `/api/healthz` as the HTTP health endpoint and terminate TLS at the platform or reverse proxy. Recreate any staging access restrictions on the destination host.
2. Populate runtime settings from `.env.example` using the destination secret store. Set `APP_ORIGIN` to the HTTPS application URL, configure PostgreSQL with `DATABASE_URL`, and set `CHANNEL_SECRET_KEY`. Preserve the key for any migrated database with existing encrypted channel credentials. Use separate staging and production data and credentials.
3. Run reviewed database migrations as a separate release step using the existing migration command and migration connection. The container does not migrate at startup. If Telegram is enabled, configure its public ingress and webhook destination for the new host. Where scheduled jobs are enabled, configure the existing payment expiry and notification commands on the destination scheduler. Transfer any durable media configuration and content required by enabled features.
4. Verify the deployed SHA, sign-in against the target database, checkout and media, plus any enabled Telegram and scheduler flows. Keep the prior destination available until the new deployment passes acceptance and the owner approves cutover.

The current GitHub Actions publisher and protected Vercel QA URL remain the staging release mechanism until a replacement is approved.
