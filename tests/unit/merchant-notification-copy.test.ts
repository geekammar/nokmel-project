import { describe, expect, test } from "vitest";
import {
  merchantNotificationMessage,
  parseMerchantNotificationPayload,
} from "../../src/modules/channels/notification-copy";
import { formatChannelPrice } from "../../src/modules/channels/copy";

describe("parseMerchantNotificationPayload", () => {
  const base = {
    aggregateId: "81b7cfc3-1c9e-4f5d-9f6e-1a2b3c4d5e6f",
    payload: {
      orderNumber: "NK-1042",
      totalMinor: 12_000,
      currency: "EGP",
    },
  };

  test("accepts every supported event type with a valid payload", () => {
    for (const eventType of [
      "order.placed",
      "order.ready_for_pickup",
      "order.collected",
      "payment.transfer_review",
      "payment.verified",
    ]) {
      const result = parseMerchantNotificationPayload({ ...base, eventType });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.parsed.eventType).toBe(eventType);
        expect(result.parsed.orderNumber).toBe("NK-1042");
        expect(result.parsed.totalMinor).toBe(12_000);
        expect(result.parsed.fulfillmentMethod).toBeNull();
      }
    }
  });

  test("maps fulfillment method and ignores unknown values", () => {
    expect(
      parseMerchantNotificationPayload({
        ...base,
        eventType: "order.placed",
        payload: { ...base.payload, fulfillmentMethod: "pickup" },
      }),
    ).toMatchObject({ ok: true, parsed: { fulfillmentMethod: "pickup" } });
    expect(
      parseMerchantNotificationPayload({
        ...base,
        eventType: "order.placed",
        payload: { ...base.payload, fulfillmentMethod: "delivery" },
      }),
    ).toMatchObject({ ok: true, parsed: { fulfillmentMethod: "delivery" } });
    expect(
      parseMerchantNotificationPayload({
        ...base,
        eventType: "order.placed",
        payload: { ...base.payload, fulfillmentMethod: "courier" },
      }),
    ).toMatchObject({ ok: true, parsed: { fulfillmentMethod: null } });
  });

  test("falls back to the aggregate id when the order number is missing", () => {
    const result = parseMerchantNotificationPayload({
      aggregateId: base.aggregateId,
      eventType: "order.placed",
      payload: { ...base.payload, orderNumber: "" },
    });
    expect(result).toMatchObject({ ok: true, parsed: { orderNumber: base.aggregateId } });
  });

  test("refuses an event type outside the catalog", () => {
    const result = parseMerchantNotificationPayload({
      ...base,
      eventType: "order.cancelled",
    });
    expect(result).toEqual({ ok: false, error: "notification_event_unsupported" });
  });

  test.each([
    ["missing total", { orderNumber: "NK-1", currency: "EGP" }],
    ["string total", { orderNumber: "NK-1", totalMinor: "12000", currency: "EGP" }],
    ["negative total", { orderNumber: "NK-1", totalMinor: -5, currency: "EGP" }],
    ["fractional total", { orderNumber: "NK-1", totalMinor: 12.5, currency: "EGP" }],
    ["unsafe total", { orderNumber: "NK-1", totalMinor: Number.MAX_SAFE_INTEGER + 1, currency: "EGP" }],
    ["missing currency", { orderNumber: "NK-1", totalMinor: 12_000 }],
  ])("refuses invalid monetary data: %s", (_label, payload) => {
    const result = parseMerchantNotificationPayload({
      ...base,
      eventType: "order.placed",
      payload,
    });
    expect(result).toEqual({ ok: false, error: "notification_payload_invalid" });
  });

  test("refuses a currency outside the supported catalog", () => {
    expect(
      parseMerchantNotificationPayload({
        ...base,
        eventType: "payment.transfer_review",
        payload: { ...base.payload, currency: "SAR" },
      }),
    ).toEqual({ ok: false, error: "notification_currency_unsupported" });
  });
});

describe("merchantNotificationMessage", () => {
  const orderInput = {
    locale: "ar" as const,
    eventType: "order.placed" as const,
    orderNumber: "NK-1042",
    totalMinor: 12_000,
  };

  test("renders the Arabic order alert with the canonical EGP price and open label", () => {
    const message = merchantNotificationMessage(orderInput);
    expect(message.text).toContain("طلب جديد");
    expect(message.text).toContain("رقم الطلب: NK-1042");
    expect(message.text).toContain(formatChannelPrice(12_000, "ar", "EGP"));
    expect(message.openLabel).toBe("فتح الطلب");
  });

  test("renders the English order alert with the canonical EGP price", () => {
    const message = merchantNotificationMessage({
      ...orderInput,
      locale: "en",
    });
    expect(message.text).toContain("New order");
    expect(message.text).toContain("Order: NK-1042");
    expect(message.text).toContain(formatChannelPrice(12_000, "en", "EGP"));
    expect(message.openLabel).toBe("Open order");
  });

  test("covers every supported event with a specific header and label in both locales", () => {
    const expectations: Record<
      string,
      { ar: string; en: string; openAr: string; openEn: string }
    > = {
      "order.placed": { ar: "طلب جديد", en: "New order", openAr: "فتح الطلب", openEn: "Open order" },
      "order.ready_for_pickup": {
        ar: "طلب جاهز للاستلام",
        en: "Order ready for pickup",
        openAr: "فتح الطلب",
        openEn: "Open order",
      },
      "order.collected": {
        ar: "تم استلام الطلب",
        en: "Order collected",
        openAr: "فتح الطلب",
        openEn: "Open order",
      },
      "payment.transfer_review": {
        ar: "تحويل بانتظار المراجعة",
        en: "Transfer awaiting review",
        openAr: "مراجعة التحويل",
        openEn: "Review transfer",
      },
      "payment.verified": {
        ar: "تم التحقق من التحويل",
        en: "Transfer verified",
        openAr: "فتح الطلب",
        openEn: "Open order",
      },
    };
    for (const [eventType, expected] of Object.entries(expectations)) {
      const ar = merchantNotificationMessage({
        locale: "ar",
        eventType: eventType as "order.placed",
        orderNumber: "NK-1042",
        totalMinor: 12_000,
      });
      expect(ar.text, `${eventType} ar header`).toContain(expected.ar);
      expect(ar.openLabel, `${eventType} ar label`).toBe(expected.openAr);
      const en = merchantNotificationMessage({
        locale: "en",
        eventType: eventType as "order.placed",
        orderNumber: "NK-1042",
        totalMinor: 12_000,
      });
      expect(en.text, `${eventType} en header`).toContain(expected.en);
      expect(en.openLabel, `${eventType} en label`).toBe(expected.openEn);
      // No invented amount or currency for any supported event.
      expect(ar.text).not.toContain("0.00");
      expect(en.text).not.toContain("0.00");
    }
  });

  test("includes the pickup fulfillment line only for pickup orders", () => {
    const pickup = merchantNotificationMessage({
      ...orderInput,
      fulfillmentMethod: "pickup",
    });
    expect(pickup.text).toContain("طريقة التنفيذ: استلام من المتجر");
    const delivery = merchantNotificationMessage({
      ...orderInput,
      fulfillmentMethod: "delivery",
    });
    expect(delivery.text).not.toContain("طريقة التنفيذ");
  });
});
