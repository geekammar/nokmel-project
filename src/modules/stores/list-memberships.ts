import { desc, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { memberships, users } from "@/db/schema";
import { assertUuid, requirePlatformAdmin, type Principal } from "../identity";

export type StoreMember = {
  membershipId: string;
  userId: string;
  email: string;
  role: (typeof memberships.$inferSelect)["role"];
  status: "active" | "revoked";
  userStatus: "active" | "disabled";
  createdAt: Date;
};

export async function listStoreMemberships(
  db: Database,
  actor: Principal | null,
  storeId: unknown,
): Promise<StoreMember[]> {
  requirePlatformAdmin(actor);
  const id = assertUuid(storeId, "storeId");
  return db
    .select({
      membershipId: memberships.id,
      userId: users.id,
      email: users.email,
      role: memberships.role,
      status: memberships.status,
      userStatus: users.status,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.storeId, id))
    .orderBy(desc(memberships.createdAt))
    .limit(50);
}
