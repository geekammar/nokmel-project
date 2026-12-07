import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  categories, channelBuyers, channelConnections, checkoutCarts, checkoutQuotes, memberships,
  notificationBots, orders, products, storeShippingZones, users,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import type { ConversationActor, MessageSource, RelayRoute } from "../../src/modules/conversations";

export function conversationSource(endpoint = "fixture-store-bot"): Extract<MessageSource, { kind: "channel" }> {
  return { kind: "channel", endpoint, updateKey: randomUUID(), messageKey: randomUUID() };
}

export function conversationRoute(destination: string): RelayRoute {
  return { kind: "relay", destination, stamp: "fixture-activation-1" };
}

export async function seedConversationFixture(db: Database) {
  return db.transaction(async (tx) => {
    async function seedStore(botId: string, buyerCount: number) {
      const [user] = await tx.insert(users).values({
        email: `${randomUUID()}@example.test`, passwordHash: "fixture",
      }).returning();
      // Keep the fixture readable by legacy migration databases. Using the
      // current Drizzle insert would also write columns added after 0021.
      const [storeRow] = await tx.execute<{
        id: string;
        name: string;
        status: string;
        created_by: string;
      }>(sql`
        insert into stores (name, status, created_by)
        values (${`Fixture ${botId}`}, 'active', ${user.id})
        returning id, name, status, created_by
      `);
      const store = {
        id: storeRow.id,
        name: storeRow.name,
        status: storeRow.status,
        createdBy: storeRow.created_by,
      };
      await tx.insert(memberships).values({ storeId: store.id, userId: user.id, role: "owner" });
      const botFields = {
        storeId: store.id, botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
        webhookSecretCiphertext: "fixture", webhookUrl: "https://example.test",
        activatedAt: new Date(),
      };
      const [storeBot] = await tx.insert(channelConnections).values({
        ...botFields, providerBotId: botId, status: "active", linkedByUserId: user.id,
      }).returning();
      const [merchantBot] = await tx.insert(notificationBots).values({
        ...botFields, providerBotId: `${botId}9`, status: "active", createdByUserId: user.id,
      }).returning();
      const buyers = await tx.insert(channelBuyers).values(Array.from({ length: buyerCount }, (_, index) => ({
        storeId: store.id, connectionId: storeBot.id, providerBotId: botId,
        providerUserId: String(1000 + index), displayName: `Buyer ${index + 1}`,
      }))).returning();
      const actor: Extract<ConversationActor, { kind: "dashboard" }> = {
        kind: "dashboard",
        principal: {
          userId: user.id, email: user.email, isPlatformAdmin: false, sessionId: randomUUID(),
          csrfTokenHash: "fixture", sessionExpiresAt: new Date(Date.now() + 60_000),
        },
      };
      return { storeId: store.id, user, actor, storeBot, merchantBot, buyers };
    }

    const first = await seedStore("81101", 2);
    const second = await seedStore("81102", 1);
    const [buyer, otherBuyer] = first.buyers;
    const [category] = await tx.insert(categories).values({
      storeId: first.storeId, nameAr: "فئة", nameEn: "Fixture", slug: "fixture",
    }).returning();
    const [product] = await tx.insert(products).values({
      storeId: first.storeId, categoryId: category.id, nameAr: "منتج", nameEn: "Fixture product",
      createdBy: first.user.id, status: "published", slug: "fixture",
    }).returning();
    const [zone] = await tx.insert(storeShippingZones).values({
      storeId: first.storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 2000,
    }).returning();
    const details = { customerName: "Fixture name", customerPhone: "+201000000001", addressText: "Private street" };
    const money = { shippingFeeMinor: 2000, subtotalMinor: 3000, totalMinor: 5000 };
    const owner = { storeId: first.storeId, buyerId: buyer.id };
    const [cart] = await tx.insert(checkoutCarts).values({ ...owner, ...details, zoneId: zone.id }).returning();
    const scope = { ...owner, ...details, ...money, zoneId: zone.id, zoneNameAr: zone.nameAr, zoneNameEn: zone.nameEn };
    const [quote] = await tx.insert(checkoutQuotes).values({
      ...scope, cartId: cart.id, cartRevision: cart.revision, checkoutKey: randomUUID(), version: 1, lines: [],
    }).returning();
    const [order] = await tx.insert(orders).values({
      ...scope, quoteId: quote.id, quoteVersion: quote.version, checkoutKey: quote.checkoutKey, orderNumber: "1042",
    }).returning();
    // The test adapter supplies already authenticated actors. Production callers must provide real DB authorization.
    function buyerActor(buyerId: string): Extract<ConversationActor, { kind: "buyer" }> {
      return { kind: "buyer", buyerId, channel: async () => {} };
    }
    return {
      first, second, product, order,
      buyer: buyerActor(buyer.id), otherBuyer: buyerActor(otherBuyer.id), foreignBuyer: buyerActor(second.buyers[0].id),
    };
  });
}
