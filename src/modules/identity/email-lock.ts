import "server-only";

import { sql } from "drizzle-orm";
import type { Transaction } from "@/db/types";

const EMAIL_LOCK_PREFIX = "nokmel.email:";

/**
 * Serializes every identity write that creates or re-binds a user email.
 *
 * `users_email_unique` is case-sensitive, so a normalized (lowercase) email
 * collision is only excluded when all writers share one advisory lock key.
 * Creation paths (bootstrap, invitation acceptance) and the operator account
 * recovery take this lock before their availability check or insert, so a
 * case-variant collision can never slip between the check and the write.
 * The lock is transaction-scoped: it is released only with the caller's
 * commit or rollback, so availability checks made under it are race-free.
 */
export function lockEmailKey(tx: Transaction, email: string): Promise<unknown> {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${EMAIL_LOCK_PREFIX + email.trim().toLowerCase()}))`);
}
