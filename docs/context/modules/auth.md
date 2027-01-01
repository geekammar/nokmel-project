# Tier 2 — Identity, invitations, session and roles

Baseline: main `50dbcca3662429ed8f9b21251a3dde3a72228cae`. Status: routing summary; verify live behavior before claims.

## Scope and guardrails
Invite-only, link acceptance without OTP per later owner decision; one active Starter store membership; recognized roles only, explicit owner/member writers; viewer read-only if provisioned. Preserve server scope, CSRF, safe localized return, revocation, access checks and Founder MFA.

## Tier 3 — start here in source
- `src/modules/identity`
- `src/http`
- `src/ui/merchant-v2/auth`
- `src/app/[locale]/invite`
- `src/app/[locale]/login`
- `src/app/api/auth`
- `src/app/api/invitations`
For directory entries inspect only relevant handler/component, its domain service, and direct callers. For API folders, read route.ts for exact verbs/payload/authorization. Schema changes: inspect relevant definition in `src/db/schema.ts` and corresponding Drizzle migration only.

## Existing contracts (read only relevant sections)
- [discovery-link-invitations.md](../../operations/discovery-link-invitations.md)
- [merchant-viewer-access.md](../../features/merchant-viewer-access.md)
- [founder-mfa.md](../../operations/founder-mfa.md)

## Focused acceptance and tests
- `tests/db/identity.test.ts`
- `tests/browser/auth.spec.ts`
- `tests/browser/merchant-v2-auth.catalog.spec.ts`
- `tests/unit/merchant-role-floor.test.ts`
Check affected happy/error/retry, permission boundaries, and existing regression; use actual test scripts from package.json and Foundation CI. No heavy build on VPS. CI is not live Telegram/Android acceptance.

## Dependencies (open only if impacted)
- [founder](founder.md)
- [pwa](pwa.md)
- [telegram-linking](telegram-linking.md)

## Approved source sections (Tier 4 if necessary)
S05 §3; latest repository invitation contract — [source register](../SOURCES.md).
