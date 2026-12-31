import { expect, test, vi } from "vitest";
import { eq } from "drizzle-orm";
import { notificationIntents, orders, orderLines, productSkus, products, stores } from "../../src/db/schema";
import { createProduct, getProductDelivery, saveProductDelivery, getBuyerProduct, getBuyerCatalog, getMerchantProduct, publishProduct } from "../../src/modules/catalog";
import { loadReleasedOrderDelivery, releasePaidOrderDeliveryTx, snapshotOrderDeliveryTx } from "../../src/modules/fulfillment";
import { seedConversationFixture } from "../fixtures/conversations";
import { createDisposableDatabase, openDatabase } from "./support";
import { randomUUID } from "node:crypto";
import { createNotificationTransport } from "../../src/modules/channels/notification-transport";
import { dispatchBuyerIntentById } from "../../src/modules/notifications";
import type { TelegramProvider } from "../../src/modules/channels/telegram-provider";

vi.mock("../../src/modules/channels/connections", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/modules/channels/connections")>()),
  botTokenFor: () => "synthetic-fixture-only",
}));

test("digital default, private immutable snapshot, verified release and buyer isolation", async () => {
  const disposable = await createDisposableDatabase("digital_fulfillment");
  const { db, close } = openDatabase(disposable.url);
  try {
    const fixture = await seedConversationFixture(db);
    const storeId = fixture.first.storeId;
    const actor = fixture.first.actor.principal;
    const [existing] = await db.select({ categoryId: products.categoryId }).from(products).where(eq(products.id, fixture.product.id));
    await db.update(stores).set({ automaticDeliveryDefault: true }).where(eq(stores.id, storeId));
    const product = await createProduct(db, actor, {
      storeId, categoryId: existing.categoryId, slug: "digital-course",
      nameAr: "دورة", nameEn: "Course", descriptionAr: "", descriptionEn: "",
      priceMinor: 100, onHand: 1, operationKey: randomUUID(),
    });
    expect(await getProductDelivery(db, actor, storeId, product.id)).toMatchObject({ enabled: true, revision: 0 });
    expect(await getProductDelivery(db, actor, storeId, fixture.product.id)).toMatchObject({ enabled: false });
    await saveProductDelivery(db, actor, storeId, product.id, {
      enabled: true, expectedRevision: 0, message: "Original", url: "https://example.test/original",
      fileAction: "replace", fileName: "lesson.pdf", fileBase64: Buffer.from("%PDF-1.7 fixture").toString("base64"),
    });
    await publishProduct(db, actor, { storeId, productId: product.id, expectedRevision: 0, operationKey: randomUUID() });
    expect(await getBuyerProduct(db, storeId, { productId: product.id, locale: "ar" })).toBeNull();
    expect((await getBuyerCatalog(db, storeId, { locale: "en" })).items.some((item) => item.id === product.id)).toBe(false);
    expect(JSON.stringify(await getMerchantProduct(db, actor, storeId, product.id))).not.toContain("https://example.test/original");
    await expect(getProductDelivery(db, fixture.second.actor.principal, storeId, product.id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveProductDelivery(db, actor, storeId, product.id, {
      enabled: true, expectedRevision: 0, message: "Stale", fileAction: "keep",
    })).rejects.toMatchObject({ code: "stale_revision" });
    // Simulate the future compatible checkout with a disposable DB fixture only;
    // the real current checkout must still reject digital items.
    const [sku] = await db.select().from(productSkus).where(eq(productSkus.productId, product.id));
    const [line] = await db.insert(orderLines).values({
      storeId, orderId: fixture.order.id, productId: product.id, skuId: sku.id,
      skuCode: sku.code, name: "Course", nameLocale: "en", unitPriceMinor: 100, quantity: 1, lineTotalMinor: 100,
    }).returning();
    await db.transaction((tx) => snapshotOrderDeliveryTx(tx, storeId, fixture.order.id));
    await saveProductDelivery(db, actor, storeId, product.id, {
      enabled: true, expectedRevision: 1, message: "Changed", fileAction: "remove",
    });
    const buyer = { storeId, buyerId: fixture.first.buyers[0].id };
    expect(await loadReleasedOrderDelivery(db, buyer, fixture.order.id)).toEqual([]);
    expect(await db.select().from(notificationIntents).where(eq(notificationIntents.orderId, fixture.order.id))).toHaveLength(0);
    expect(await db.transaction((tx) => releasePaidOrderDeliveryTx(tx, storeId, fixture.order.id, new Date()))).toEqual([]);
    await db.update(orders).set({ paymentMethod: "manual_wallet", paymentStatus: "wallet_verified", paymentRecipientName: "Fixture", paymentRecipientPhone: "+201000000001", paymentInstructionsAr: "fixture", paymentInstructionsEn: "fixture", paymentExpiresAt: new Date(Date.now() + 60_000) }).where(eq(orders.id, fixture.order.id));
    expect(await db.transaction((tx) => releasePaidOrderDeliveryTx(tx, storeId, fixture.order.id, new Date()))).toEqual([{ orderLineId: line.id }]);
    expect(await db.transaction((tx) => releasePaidOrderDeliveryTx(tx, storeId, fixture.order.id, new Date()))).toEqual([]);
    expect(await loadReleasedOrderDelivery(db, buyer, fixture.order.id)).toEqual([{
      orderLineId: line.id, message: "Original", url: "https://example.test/original", fileName: "lesson.pdf", fileBytes: Buffer.from("%PDF-1.7 fixture"),
    }]);
    expect(await loadReleasedOrderDelivery(db, { storeId, buyerId: fixture.first.buyers[1].id }, fixture.order.id)).toEqual([]);
    expect(await loadReleasedOrderDelivery(db, { storeId: fixture.second.storeId, buyerId: fixture.second.buyers[0].id }, fixture.order.id)).toEqual([]);
    const [intent] = await db.select().from(notificationIntents).where(eq(notificationIntents.orderId, fixture.order.id));
    expect(intent).toMatchObject({ buyerId: buyer.buyerId, storeId, kind: "digital_delivery", status: "pending", payload: { deliveryLineId: line.id } });
    expect(JSON.stringify(intent.payload)).not.toContain("Original");
    const sendMessage = vi.fn();
    const sendDocument = vi.fn().mockResolvedValue({ messageId: 123 });
    const transport = createNotificationTransport(db, { appOrigin: "https://example.test", provider: { sendMessage, sendDocument } as unknown as TelegramProvider });
    expect(await transport.deliverBuyer({ intent: { ...intent, buyerId: fixture.first.buyers[1].id } })).toMatchObject({ outcome: "terminal" });
    expect(sendDocument).not.toHaveBeenCalled();
    const dispatch = () => dispatchBuyerIntentById(db, { intentId: intent.id, transport, now: new Date(Date.now() + 1000) });
    expect(await dispatch()).toBe("sent");
    expect(await dispatch()).toBe("skipped");
    expect(sendDocument).toHaveBeenCalledTimes(1);
    expect(sendDocument.mock.calls[0][0]).toMatchObject({
      chatId: fixture.first.buyers[0].providerUserId, caption: "Original", filename: "lesson.pdf",
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(Buffer.from(await sendDocument.mock.calls[0][0].document.arrayBuffer())).toEqual(Buffer.from("%PDF-1.7 fixture"));
    const [sent] = await db.select().from(notificationIntents).where(eq(notificationIntents.id, intent.id));
    expect(sent).toMatchObject({ status: "sent", deliveryMessageId: 123 });

  } finally {
    await close();
    await disposable.drop();
  }
});
