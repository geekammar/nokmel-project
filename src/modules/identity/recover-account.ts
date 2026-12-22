import "server-only";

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
 *  - the connection must be bound to the approved database and operator role;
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
    // Bind the operation to the approved target before any write. This rejects
    // Production and any other database, and any connection not made under the
    // approved operator role.
    const [target] = await tx.execute<{ database: string; role: string }>(
      sql`select current_database() as database, current_user as role`,
    );
    if (target.database !== expectedDatabase) {
      throw new AppError("wrong_database_target", 403, { details: { database: target.database } });
    }
    if (target.role !== operatorRole) {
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
