import { eq, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { users } from "@/db/schema";
import { lockEmailKey } from "./email-lock";
import { AppError } from "./errors";
import { hashPassword } from "./password";
import { assertPassword, normalizeEmail } from "./validation";

export async function bootstrapFirstAdmin(
  db: Database,
  input: { email: unknown; password: unknown },
): Promise<{ id: string; email: string }> {
  const email = normalizeEmail(input.email);
  const password = assertPassword(input.password);
  const passwordHash = await hashPassword(password);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('nokmel_bootstrap_admin'))`);
    await lockEmailKey(tx, email);
    const [adminCount] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(eq(users.isPlatformAdmin, true));
    if (adminCount.count > 0) throw new AppError("admin_exists", 409);

    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existing) throw new AppError("email_taken", 409);

    const [created] = await tx
      .insert(users)
      .values({ email, passwordHash, isPlatformAdmin: true })
      .returning({ id: users.id, email: users.email });

    return created;
  });
}
