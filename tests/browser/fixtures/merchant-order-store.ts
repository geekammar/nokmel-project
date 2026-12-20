import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../../src/db/create-database";
import {
  checkoutCarts,
  checkoutQuotes,
  memberships,
  orders,
  stores,
  users,
} from "../../../src/db/schema";

// Keep high-volume settings scenarios separate from the legacy Store D
// merchant; browser runs share a database and the chooser shows the newest 50.
export const SETTINGS_FIXTURE_OWNER_EMAIL = "merchant-settings-fixture@example.test";

type OrderFixture = Pick<typeof orders.$inferInsert,
  "paymentMethod" | "paymentStatus" | "fulfillmentMethod" | "customerName"
> & { orderNumber: string };

// Each scenario gets a new store under a catalog fixture merchant. Only the
// purchase snapshots needed for read-only browser coverage are synthesized.
export async function createOrderStore(
  status: "draft" | "active" | "suspended",
  fixtures: OrderFixture[],
  email = "merchant-d@example.test",
) {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("E2E_DATABASE_URL is required.");
  const { db, close } = createDatabase(url);
  try {
    return await db.transaction(async (tx) => {
      const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (!owner) throw new Error(`Missing catalog fixture user: ${email}`);
      const storeId = randomUUID();
      await tx.insert(stores).values({
        id: storeId,
        status,
        name: "MX-B Orders Fixture",
        nameAr: status === "draft" ? "" : "متجر اختبار الطلبات",
        nameEn: status === "draft" ? "" : "MX-B Orders Fixture",
        createdBy: owner.id,
      });
      await tx.insert(memberships).values({ storeId, userId: owner.id, role: "owner" });

      for (const [index, fixture] of fixtures.entries()) {
        const buyerId = randomUUID();
        const cartId = randomUUID();
        const quoteId = randomUUID();
        const checkoutKey = randomUUID();
        const { paymentStatus, orderNumber, ...snapshot } = fixture;
        const shippingFeeMinor = snapshot.fulfillmentMethod === "pickup" ? 0 : 3500;
        const purchase = {
          ...snapshot,
          buyerId,
          storeId,
          checkoutKey,
          shippingFeeMinor,
          subtotalMinor: 10000,
          totalMinor: 10000 + shippingFeeMinor,
        };
        await tx.insert(checkoutCarts).values({ id: cartId, storeId, buyerId, status: "converted" });
        await tx.insert(checkoutQuotes).values({
          ...purchase, id: quoteId, cartId, cartRevision: 0, version: 1, status: "confirmed", lines: [],
        });
        await tx.insert(orders).values({
          ...purchase, quoteId, quoteVersion: 1, paymentStatus, orderNumber,
          createdAt: new Date(Date.UTC(2026, 0, 10, 12, index)),
        });
      }
      return storeId;
    });
  } finally {
    await close();
  }
}
