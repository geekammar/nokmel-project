import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  channelBuyers, channelConnections, memberships,
  notificationBots, storeShippingZones, users,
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
      // Keep this fixture readable against older migration cut points. New
      // storefront columns must not make legacy upgrade tests insert them.
      const [store] = await tx.execute<{ id: string }>(sql`
        insert into stores (name, status, created_by)
        values (${`Fixture ${botId}`}, 'active', ${user.id})
        returning id
      `);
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
    // As with products below, historical migration tests cannot insert future columns.
    const [category] = await tx.execute<{ id: string }>(sql`
      insert into categories (store_id, name_ar, name_en, slug)
      values (${first.storeId}, 'فئة', 'Fixture', 'fixture') returning id
    `);
    // Also runs at pre-0034 cut points: never project or insert future columns.
    const [product] = await tx.execute<{ id: string }>(sql`
      insert into products (store_id, category_id, name_ar, name_en, created_by, status, slug)
      values (${first.storeId}, ${category.id}, 'منتج', 'Fixture product',
              ${first.user.id}, 'published', 'fixture')
      returning id
    `);
    const [zone] = await tx.insert(storeShippingZones).values({
      storeId: first.storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 2000,
    }).returning();
    const details = { customerName: "Fixture name", customerPhone: "+201000000001", addressText: "Private street" };
    const money = { shippingFeeMinor: 2000, subtotalMinor: 3000, totalMinor: 5000 };
    const owner = { storeId: first.storeId, buyerId: buyer.id };
    // Legacy upgrade tests run this fixture against older migration cut points.
    // Use the original columns so the current Drizzle schema cannot make the
    // fixture write through columns that batch 03 adds later.
    const [cart] = await tx.execute<{ id: string; revision: number }>(sql`
      insert into checkout_carts
        (store_id, buyer_id, customer_name, customer_phone, address_text, zone_id)
      values (${owner.storeId}, ${owner.buyerId}, ${details.customerName},
        ${details.customerPhone}, ${details.addressText}, ${zone.id})
      returning id, revision
    `);
    const [quote] = await tx.execute<{ id: string; version: number; checkout_key: string }>(sql`
      insert into checkout_quotes
        (store_id, buyer_id, cart_id, cart_revision, version, checkout_key,
         customer_name, customer_phone, address_text, zone_id, zone_name_ar,
         zone_name_en, shipping_fee_minor, subtotal_minor, total_minor, lines)
      values (${owner.storeId}, ${owner.buyerId}, ${cart.id}, ${cart.revision}, 1,
        ${randomUUID()}, ${details.customerName}, ${details.customerPhone},
        ${details.addressText}, ${zone.id}, ${zone.nameAr}, ${zone.nameEn},
        ${money.shippingFeeMinor}, ${money.subtotalMinor}, ${money.totalMinor},
        ${JSON.stringify([])}::jsonb)
      returning id, version, checkout_key
    `);
    const [order] = await tx.execute<{ id: string; storeId: string }>(sql`
      insert into orders
        (store_id, buyer_id, order_number, customer_name, customer_phone,
         address_text, zone_id, zone_name_ar, zone_name_en, shipping_fee_minor,
         subtotal_minor, total_minor, quote_id, quote_version, checkout_key)
      values (${owner.storeId}, ${owner.buyerId}, '1042', ${details.customerName},
        ${details.customerPhone}, ${details.addressText}, ${zone.id},
        ${zone.nameAr}, ${zone.nameEn}, ${money.shippingFeeMinor},
        ${money.subtotalMinor}, ${money.totalMinor}, ${quote.id},
        ${quote.version}, ${quote.checkout_key})
      returning id
    `);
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
