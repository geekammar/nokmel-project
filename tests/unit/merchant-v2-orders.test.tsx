import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { merchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { merchantV2OrdersCopy } from "@/i18n/merchant-v2-orders";
import { orderDetailCopy } from "@/i18n/order-detail";
import { ordersCopy } from "@/i18n/orders";
import { paymentsCopy } from "@/i18n/payments";
import type { getMerchantOrder, MerchantOrderListItem } from "@/modules/orders";
import { ProductEditView } from "@/ui/merchant-v2/catalog";
import { OrderDetailView, OrdersListView } from "@/ui/merchant-v2/orders";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/ar/app/stores/store-1/orders",
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
    React.createElement("a", { href, ...props }, children),
}));

type OrderDetail = Awaited<ReturnType<typeof getMerchantOrder>>;

function makeListItem(overrides: Partial<MerchantOrderListItem> = {}): MerchantOrderListItem {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    orderNumber: "ORD-1001",
    fulfillmentStatus: "pending",
    fulfillmentMethod: "delivery",
    paymentMethod: "cod",
    paymentStatus: "cod_pending",
    customerName: "سارة أحمد",
    subtotalMinor: 10000,
    shippingFeeMinor: 3500,
    totalMinor: 13500,
    currency: "EGP",
    revision: 1,
    controlledCod: false,
    needsAttention: true,
    paymentException: false,
    nextAction: { action: "accept", reason: "awaiting_acceptance" },
    createdAt: new Date("2026-01-10T12:00:00.000Z"),
    updatedAt: new Date("2026-01-10T12:00:00.000Z"),
    ...overrides,
  };
}

function makeOrder(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    storeId: "22222222-2222-4222-8222-222222222222",
    orderNumber: "ORD-1001",
    fulfillmentStatus: "pending",
    fulfillmentMethod: "delivery",
    paymentStatus: "cod_pending",
    currency: "EGP",
    subtotalMinor: 10000,
    shippingFeeMinor: 3500,
    totalMinor: 13500,
    inventoryTracking: true,
    customerName: "سارة أحمد",
    customerPhone: "+201000000001",
    addressText: "10 شارع التحرير، القاهرة",
    zoneNameAr: "وسط البلد",
    zoneNameEn: "Downtown",
    pickupInstructionsAr: "",
    pickupInstructionsEn: "",
    carrier: null,
    trackingNumber: null,
    cancellationReason: null,
    deliveryFailureReason: null,
    codFollowUpNote: null,
    stockReturnedAt: null,
    revision: 1,
    controlledCod: false,
    needsAttention: true,
    canOperate: true,
    availableCommands: ["accept", "cancel", "correct_address"],
    nextAction: { action: "accept", reason: "awaiting_acceptance" },
    createdAt: new Date("2026-01-10T12:00:00.000Z"),
    updatedAt: new Date("2026-01-10T12:00:00.000Z"),
    access: {
      userId: "33333333-3333-4333-8333-333333333333",
      storeId: "22222222-2222-4222-8222-222222222222",
      role: "owner",
      storeStatus: "active",
    },
    payment: {
      method: "cod",
      status: "cod_pending",
      recipientName: "",
      recipientPhone: "",
      instructionsAr: "",
      instructionsEn: "",
      expiresAt: null,
      exceptionOpen: false,
      evidence: null,
      lateEvidence: null,
    },
    lines: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        skuId: "55555555-5555-4555-8555-555555555555",
        productId: "66666666-6666-4666-8666-666666666666",
        skuCode: "SNAP-01",
        nameAr: "قميص قطن وقت الشراء",
        nameEn: "Cotton Shirt Snapshot",
        nameLocale: "ar",
        quantity: 2,
        unitPriceMinor: 5000,
        lineTotalMinor: 10000,
      },
    ],
    events: [
      {
        id: "77777777-7777-4777-8777-777777777777",
        command: "accept",
        fromFulfillmentStatus: "pending",
        toFulfillmentStatus: "accepted",
        fromPaymentStatus: "cod_pending",
        toPaymentStatus: "cod_pending",
        orderRevision: 2,
        source: "merchant_dashboard",
        actorEmail: "owner@example.test",
        note: null,
        addressBefore: null,
        addressAfter: null,
        createdAt: new Date("2026-01-10T12:05:00.000Z"),
      },
    ],
    ...overrides,
  } as unknown as OrderDetail;
}

describe("Merchant V2 Orders CSS & i18n hygiene", () => {
  test("orders.module.css uses --mv2-* tokens and has no raw Stitch references or legacy var leaks", () => {
    const css = readFileSync(resolve("src/ui/merchant-v2/orders/orders.module.css"), "utf8");
    expect(css).not.toMatch(/var\(--(?:bg|surface|muted|border|primary|danger|ink|accent)\b/);
    expect(css).not.toMatch(/https?:\/\//);
    expect(css).not.toMatch(/stitch/i);
    expect(css).toContain("--mv2-surface");
    expect(css).toContain("--mv2-touch-min");
  });

  test("merchantV2OrdersCopy is strictly RSC-serializable (no functions)", () => {
    for (const locale of ["ar", "en"] as const) {
      for (const [k, v] of Object.entries(merchantV2OrdersCopy[locale])) {
        expect(typeof v, `${locale}.${k}`).toBe("string");
      }
    }
  });
});

describe("Carry-over 3.1: M20 stock label honesty", () => {
  test("uses honest on-hand labels in AR and EN and never equates onHand with availableQuantity", () => {
    expect(merchantV2CatalogCopy.ar.totalOnHandLabel).toBe("المخزون الكلي");
    expect(merchantV2CatalogCopy.en.totalOnHandLabel).toBe("On-hand stock");
    expect(merchantV2CatalogCopy.ar.totalOnHandLabel).not.toBe(merchantV2CatalogCopy.ar.preview.availableStockLabel);
    expect(merchantV2CatalogCopy.en.totalOnHandLabel).not.toBe(merchantV2CatalogCopy.en.preview.availableStockLabel);

    for (const locale of ["ar", "en"] as const) {
      const html = renderToStaticMarkup(
        React.createElement(ProductEditView, {
          storeId: "store-1",
          locale,
          csrf: "csrf",
          currency: "EGP",
          currencyName: locale === "ar" ? "ج.م" : "EGP",
          storeStatus: "active",
          orderIntakeEnabled: true,
          trackingEnabled: true,
          canWrite: true,
          mediaUploadsEnabled: false,
          categories: [{ id: "cat-1", nameAr: "مشروبات", nameEn: "Drinks", enabled: true }],
          product: {
            id: "prod-1",
            categoryId: "cat-1",
            name: "قهوة",
            description: "",
            nameLocale: locale,
            descriptionLocale: locale,
            nameAr: "قهوة",
            nameEn: "Coffee",
            slug: "coffee",
            descriptionAr: "",
            descriptionEn: "",
            priceMinor: 10000,
            onHand: 5,
            reservedQuantity: 5,
            availableQuantity: 0,
            saleEnabled: true,
            status: "published",
            revision: 1,
            imageMediaIds: [],
          },
          copy: catalogCopy[locale].form,
          labels: catalogCopy[locale].labels,
          listCopy: catalogCopy[locale].list,
          v2Copy: merchantV2CatalogCopy[locale],
          errors: identityCopy[locale].errors,
          backHref: `/${locale}/app/stores/store-1/products`,
          previewHref: `/${locale}/app/stores/store-1/preview`,
        }),
      );
      expect(html).toContain(locale === "ar" ? "المخزون الكلي" : "On-hand stock");
      if (locale === "ar") {
        expect(html).not.toContain('for="product-stock">المخزون المتاح');
      }
      expect(html).toContain(merchantV2CatalogCopy[locale].preview.availableStockLabel);
      expect(html).toContain(merchantV2CatalogCopy[locale].preview.reservedStockLabel);
    }
  });
});

describe("M27 OrdersListView", () => {
  test("distinguishes empty all vs filtered vs paginated states", () => {
    const emptyAll = renderToStaticMarkup(
      React.createElement(OrdersListView, {
        locale: "ar",
        basePath: "/ar/app/stores/s1",
        storeStatus: "active",
        orderIntakeEnabled: true,
        activeView: "all",
        orders: { items: [], nextCursor: null },
        copy: ordersCopy.ar,
        detailCopy: orderDetailCopy.ar,
        paymentsCopy: paymentsCopy.ar,
        v2Copy: merchantV2OrdersCopy.ar,
      }),
    );
    expect(emptyAll).toContain('data-merchant-v2="orders-empty-all"');
    expect(emptyAll).toContain("/ar/app/stores/s1/products");

    const emptyFiltered = renderToStaticMarkup(
      React.createElement(OrdersListView, {
        locale: "en",
        basePath: "/en/app/stores/s1",
        storeStatus: "active",
        orderIntakeEnabled: true,
        activeView: "transfers",
        orders: { items: [], nextCursor: null },
        copy: ordersCopy.en,
        detailCopy: orderDetailCopy.en,
        paymentsCopy: paymentsCopy.en,
        v2Copy: merchantV2OrdersCopy.en,
      }),
    );
    expect(emptyFiltered).toContain('data-merchant-v2="orders-empty-filtered"');
    expect(emptyFiltered).toContain("View all orders");
  });

  test("separates suspended read-only notice from active+paused notice", () => {
    const suspended = renderToStaticMarkup(
      React.createElement(OrdersListView, {
        locale: "ar",
        basePath: "/ar/app/stores/s1",
        storeStatus: "suspended",
        orderIntakeEnabled: false,
        activeView: "all",
        orders: { items: [makeListItem()], nextCursor: null },
        copy: ordersCopy.ar,
        detailCopy: orderDetailCopy.ar,
        paymentsCopy: paymentsCopy.ar,
        v2Copy: merchantV2OrdersCopy.ar,
      }),
    );
    expect(suspended).toContain('data-merchant-v2="orders-suspended-notice"');
    expect(suspended).not.toContain('data-merchant-v2="orders-paused-notice"');

    const paused = renderToStaticMarkup(
      React.createElement(OrdersListView, {
        locale: "ar",
        basePath: "/ar/app/stores/s1",
        storeStatus: "active",
        orderIntakeEnabled: false,
        activeView: "all",
        orders: { items: [makeListItem()], nextCursor: null },
        copy: ordersCopy.ar,
        detailCopy: orderDetailCopy.ar,
        paymentsCopy: paymentsCopy.ar,
        v2Copy: merchantV2OrdersCopy.ar,
      }),
    );
    expect(paused).toContain('data-merchant-v2="orders-paused-notice"');
    expect(paused).not.toContain('data-merchant-v2="orders-suspended-notice"');
  });

  test("does not leak private full address or proof data into order list cards", () => {
    const html = renderToStaticMarkup(
      React.createElement(OrdersListView, {
        locale: "ar",
        basePath: "/ar/app/stores/s1",
        storeStatus: "active",
        orderIntakeEnabled: true,
        activeView: "all",
        orders: { items: [makeListItem()], nextCursor: "cursor-next" },
        copy: ordersCopy.ar,
        detailCopy: orderDetailCopy.ar,
        paymentsCopy: paymentsCopy.ar,
        v2Copy: merchantV2OrdersCopy.ar,
      }),
    );
    expect(html).toContain("ORD-1001");
    expect(html).toContain("badge-order-pending");
    expect(html).toContain("badge-payment-cod_pending");
    expect(html).not.toContain("10 شارع التحرير");
    expect(html).not.toContain("payment-evidence");
    expect(html).toContain("orderCursor=cursor-next");
  });
});

describe("M28–M36 OrderDetailView shared template", () => {
  const renderDetail = (order: OrderDetail, locale: "ar" | "en" = "ar") =>
    renderToStaticMarkup(
      React.createElement(OrderDetailView, {
        locale,
        storeId: order.storeId,
        backHref: `/${locale}/app/stores/${order.storeId}/orders`,
        order,
        csrf: "csrf",
        readStamp: "stamp-1",
        copy: ordersCopy[locale],
        detail: orderDetailCopy[locale],
        payments: paymentsCopy[locale],
        v2Copy: merchantV2OrdersCopy[locale],
        helpLabel: locale === "ar" ? "مساعدة" : "Help",
        errors: identityCopy[locale].errors,
      }),
    );

  test("M28 COD pending explicitly notes payment is not collected yet", () => {
    const html = renderDetail(makeOrder());
    expect(html).toContain('data-merchant-v2="order-detail-m28"');
    expect(html).toContain(merchantV2OrdersCopy.ar.codNotPrepaidHint);
    expect(html).toContain("badge-payment-cod_pending");
    expect(html).toContain("قميص قطن وقت الشراء");
  });

  test("M30 pickup preparing never mixes shipping terms", () => {
    const html = renderDetail(
      makeOrder({
        fulfillmentMethod: "pickup",
        fulfillmentStatus: "preparing",
        pickupInstructionsAr: "الاستلام من الفرع الرئيسي",
        shippingFeeMinor: 0,
        totalMinor: 10000,
        availableCommands: ["ready_for_pickup", "cancel"],
        nextAction: { action: "ready_for_pickup", reason: "awaiting_pickup_ready" },
      }),
      "en",
    );
    expect(html).toContain('data-merchant-v2="order-detail-m30"');
    expect(html).toContain("Mark ready for pickup");
    expect(html).not.toContain("Tracking");
    expect(html).not.toContain("Carrier");
  });

  test("M32 delivered COD keeps delivered and payment pending distinct", () => {
    const html = renderDetail(
      makeOrder({
        fulfillmentStatus: "delivered",
        paymentStatus: "cod_pending",
        availableCommands: ["collect", "cod_follow_up", "return_stock"],
        nextAction: { action: "collect", reason: "cod_pending" },
      }),
    );
    expect(html).toContain('data-merchant-v2="order-detail-m32"');
    expect(html).toContain("badge-order-delivered");
    expect(html).toContain("badge-payment-cod_pending");
    expect(html).toContain(orderDetailCopy.ar.codDelivered);
  });

  test("M33 wallet review protects screenshot URL and exposes verify + reject sheet trigger", () => {
    const html = renderDetail(
      makeOrder({
        paymentStatus: "wallet_under_review",
        availableCommands: ["accept"],
        nextAction: { action: "review_transfer", reason: "transfer_under_review" },
        payment: {
          method: "manual_wallet",
          status: "wallet_under_review",
          recipientName: "متجر اختبار",
          recipientPhone: "01000000000",
          instructionsAr: "",
          instructionsEn: "",
          expiresAt: new Date(Date.now() + 3_600_000),
          exceptionOpen: false,
          evidence: {
            evidence: {
              id: "ev-1",
              kind: "screenshot",
              senderPhone: "01100000009",
              referenceText: null,
              submittedAt: new Date("2026-01-10T12:10:00.000Z"),
              late: false,
            },
            review: null,
          },
          lateEvidence: null,
        } as OrderDetail["payment"],
      }),
    );
    expect(html).toContain('data-merchant-v2="order-detail-m33"');
    expect(html).toContain("/api/stores/22222222-2222-4222-8222-222222222222/payment-evidence/ev-1");
    expect(html).toContain('data-merchant-v2="m33-verify-button"');
    expect(html).toContain('data-merchant-v2="m33-open-reject-sheet"');
  });

  test("M36 refund_due shows explicit settlement warning and hides disallowed actions", () => {
    const html = renderDetail(
      makeOrder({
        fulfillmentStatus: "returned",
        paymentStatus: "wallet_refund_due",
        availableCommands: [],
        nextAction: { action: null, reason: "refund_due" },
        stockReturnedAt: new Date("2026-01-11T10:00:00.000Z"),
      }),
      "en",
    );
    expect(html).toContain('data-merchant-v2="order-detail-m36"');
    expect(html).toContain(merchantV2OrdersCopy.en.refundDueBannerTitle);
    expect(html).toContain(orderDetailCopy.en.refundDue);
    expect(html).not.toContain('data-merchant-v2="order-primary-cta"');
    expect(html).not.toContain('data-merchant-v2="order-open-cancel-sheet"');
  });

  test("viewer role renders read-only notice and hides all command controls", () => {
    const html = renderDetail(
      makeOrder({
        canOperate: false,
        availableCommands: [],
        access: {
          userId: "33333333-3333-4333-8333-333333333333",
          storeId: "22222222-2222-4222-8222-222222222222",
          role: "viewer",
          storeStatus: "active",
        },
      }),
    );
    expect(html).toContain(merchantV2OrdersCopy.ar.viewerReadOnlyNotice);
    expect(html).not.toContain('data-merchant-v2="order-primary-cta"');
  });
});
