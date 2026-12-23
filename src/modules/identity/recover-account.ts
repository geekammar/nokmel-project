import "server-only";

import { createHash } from "node:crypto";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { invitations, users } from "@/db/schema";
import type { Database } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError } from "./errors";
import { lockEmailKey } from "./email-lock";
import { lockFounder } from "./mfa-state";
import { resetFounderInside } from "./mfa";
import { hashPassword } from "./password";
import { assertPassword, assertUuid, normalizeEmail } from "./validation";

export type RecoverFounderAccountInput = {
  rawUserId: unknown;
  expectedOldEmail: unknown;
  newEmail: unknown;
  password: unknown;
  expectedDatabase: unknown;
  operatorRole: unknown;
};

/**
 * The canonical Staging target identity this operator action is bound to.
 * Verified from the approved Neon clean-database record: project
 * cool-feather-59248255, branch br-noisy-rice-bd4ou915, database
 * nokmel_staging_clean, migrator role nokmel_migrator, TLSv1.3. These are
 * fixed constants, never operator-supplied values.
 */
export const RECOVERY_STAGING_DATABASE = "nokmel_staging_clean";
export const RECOVERY_STAGING_OPERATOR_ROLE = "nokmel_migrator";

/**
 * The exact verified Staging endpoint, pinned by the SHA-256 fingerprint
 * committed in the reviewed operator record scripts/ops/staging-afnan/plan.mts
 * ("Same isolated endpoint fingerprint as the reviewed Staging inbox
 * operator"). The hostname itself stays outside this module; the fingerprint
 * binds recover-account to that one endpoint without exposing or accepting
 * any operator-supplied override.
 */
export const RECOVERY_STAGING_ENDPOINT_PIN = "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4";

function stagingEndpointPin(hostname: string): string {
  // Must reproduce the reviewed record exactly: JSON.stringify of the same
  // ordered tuple, hashed with SHA-256, hex-encoded.
  return createHash("sha256")
    .update(JSON.stringify([hostname, RECOVERY_STAGING_DATABASE, RECOVERY_STAGING_OPERATOR_ROLE, "nokmel_render_staging"]))
    .digest("hex");
}

// Same trusted endpoint shape as scripts/staging-synthetic-fixture.ts:
// direct Neon compute host only (never the pooler), TLS-verified connections.
const NEON_DIRECT_HOST = /^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/;

/**
 * Independent endpoint guard for the recovery connection URL. It accepts only
 * the exact verified Staging endpoint: a direct Neon compute hostname (not a
 * pooler) whose fingerprint matches the pinned endpoint record, the canonical
 * Staging database in the path, the approved migrator role as the username,
 * no port besides 5432, no fragment, and only sslmode/channel_binding
 * parameters with the trusted values. A different Neon project or branch —
 * even with the same database and role names — is rejected before any
 * connection or mutation, and no operator-supplied override exists.
 */
export function approvedRecoveryTarget(connectionUrl: unknown): { database: string; operatorRole: string } {
  const url = typeof connectionUrl === "string" ? URL.parse(connectionUrl) : null;
  const hostname = url?.hostname ?? "";
  const database = url?.pathname.slice(1) ?? "";
  const valid =
    url !== null
    && ["postgres:", "postgresql:"].includes(url.protocol)
    && NEON_DIRECT_HOST.test(hostname)
    && !hostname.split(".")[0].endsWith("-pooler")
    && stagingEndpointPin(hostname) === RECOVERY_STAGING_ENDPOINT_PIN
    && (url.port === "" || url.port === "5432")
    && database === RECOVERY_STAGING_DATABASE
    && url.username === RECOVERY_STAGING_OPERATOR_ROLE
    && !url.hash
    && [...url.searchParams.keys()].every((key) => key === "sslmode" || key === "channel_binding")
    && [...url.searchParams.getAll("sslmode")].every((mode) => mode === "require" || mode === "verify-full")
    && [...url.searchParams.getAll("channel_binding")].every((mode) => mode === "require" || mode === "prefer");
  if (!valid) throw new AppError("wrong_database_target", 403, { details: { endpoint: hostname || null } });
  return { database, operatorRole: url.username };
}

function assertDatabaseName(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(value)) {
    throw new AppError("invalid_input", 400, { field: "expectedDatabase" });
  }
  return value;
}

function assertOperatorRole(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_$]{0,62}$/.test(value)) {
    throw new AppError("invalid_input", 400, { field: "operatorRole" });
  }
  return value;
}

/**
 * Operator-only founder account recovery. It changes the normalized email and
 * the credential material of the SAME founder account atomically in one
 * transaction and nothing else: the UUID, privileges, memberships, stores,
 * invitations and history are never touched, and no user is inserted,
 * promoted or deleted.
 *
 * Guards, in order:
 *  - the operator-supplied database/role configuration must equal the
 *    canonical Staging target, and the LIVE connection identity (database and
 *    role) is verified against the same canonical constants before any write;
 *  - both email keys are serialized against every user-creation path;
 *  - the exact expected old identity and active founder status are re-checked
 *    under the account lock;
 *  - the singleton founder constraint must hold;
 *  - the normalized new email must be free of any other account and of any
 *    open invitation under the shared email lock;
 *  - the official reset path revokes every founder session, deletes pending
 *    and activation challenges, clears the MFA factor and recovery codes and
 *    replaces the password hash inside the same transaction;
 *  - a restricted operator change record is appended through the existing
 *    administrative audit mechanism (no schema change).
 *
 * Any failure, including a mandatory audit failure, rolls the whole
 * transaction back: the account is never left partially changed.
 */
export async function recoverFounderAccount(
  db: Database,
  input: RecoverFounderAccountInput,
): Promise<{ userId: string; email: string }> {
  const userId = assertUuid(input.rawUserId, "userId");
  const expectedOldEmail = normalizeEmail(input.expectedOldEmail);
  const email = normalizeEmail(input.newEmail);
  const password = assertPassword(input.password);
  const expectedDatabase = assertDatabaseName(input.expectedDatabase);
  const operatorRole = assertOperatorRole(input.operatorRole);
  const passwordHash = await hashPassword(password);

  return db.transaction(async (tx) => {
    // Operator-supplied configuration must agree with the canonical Staging
    // target; it can never widen the approved binding.
    if (expectedDatabase !== RECOVERY_STAGING_DATABASE) {
      throw new AppError("wrong_database_target", 403, { details: { database: expectedDatabase } });
    }
    if (operatorRole !== RECOVERY_STAGING_OPERATOR_ROLE) {
      throw new AppError("operator_role_mismatch", 403, { details: { role: operatorRole } });
    }

    // Independently verify the LIVE connection identity against the canonical
    // constants before any write: the actual database and the actual role of
    // this connection must be the approved Staging database and the approved
    // migrator role. This rejects Production or any other database, any other
    // role (including the runtime role), and any operator misconfiguration,
    // regardless of what the operator supplied above.
    const [target] = await tx.execute<{ database: string; role: string }>(
      sql`select current_database() as database, current_user as role`,
    );
    if (target.database !== RECOVERY_STAGING_DATABASE) {
      throw new AppError("wrong_database_target", 403, { details: { database: target.database } });
    }
    if (target.role !== RECOVERY_STAGING_OPERATOR_ROLE) {
      throw new AppError("operator_role_mismatch", 403, { details: { role: target.role } });
    }

    // Serialize both the old and the new normalized email with every user
    // creation and identity write. The unique index is case-sensitive; this
    // lock is the normalization-safe exclusion for the checks below.
    await lockEmailKey(tx, expectedOldEmail);
    await lockEmailKey(tx, email);

    // Exact expected old identity and active founder status under the lock.
    const founder = await lockFounder(tx, userId);
    if (founder.email !== expectedOldEmail) {
      throw new AppError("identity_mismatch", 409, { details: { email: founder.email } });
    }

    // Singleton constraint: this must be the only platform admin account.
    const [admins] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(eq(users.isPlatformAdmin, true));
    if (admins.count !== 1) throw new AppError("founder_singleton", 409, { details: { count: admins.count } });

    // Re-check normalized email availability under the shared email lock.
    const [collision] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email}`, ne(users.id, userId)))
      .limit(1);
    if (collision) throw new AppError("email_taken", 409);

    // An open invitation reserved the new email; accepting it later would
    // collide with the recovered account.
    const [reserved] = await tx
      .select({ id: invitations.id })
      .from(invitations)
      .where(and(
        sql`lower(${invitations.email}) = ${email}`,
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ))
      .limit(1);
    if (reserved) throw new AppError("email_taken", 409);

    // Reuse the official reset path inside this transaction: revoke every
    // founder session, delete pending/activation challenges, clear the MFA
    // factor and recovery codes, and replace the credential material.
    const now = await resetFounderInside(tx, userId, passwordHash, { clearFactor: true, reason: "recovery" });
    await tx.update(users).set({ email, updatedAt: now }).where(eq(users.id, userId));

    // Restricted operator change record through the existing audit mechanism.
    // The offline operator change record adds custody and identity verification.
    await appendAdministrativeAudit(tx, {
      action: "founder.mfa.recover", actorUserId: userId, targetId: userId, outcome: "succeeded", reason: "recovery",
    });

    return { userId, email };
  });
}
