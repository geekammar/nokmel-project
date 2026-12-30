import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { buildMerchantHomeCopy } from "../../src/i18n/merchant-v2-home";
import {
  MerchantBottomNav,
  MerchantHomeView,
  MerchantShell,
  SharedStatesShowcase,
  type MerchantActiveHomeModel,
  type MerchantDraftHomeModel,
  type MerchantSuspendedHomeModel,
} from "../../src/ui/merchant-v2";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ar/app/stores/store-1",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));

const baseNavLabels = {
  label: "التنقل في المتجر",
  home: "الرئيسية",
  orders: "الطلبات",
  conversations: "المحادثات",
  products: "المنتجات",
  myStore: "متجري",
};

describe("Merchant v2 design system tokens & hygiene", () => {
  test("defines unified Deep Sapphire + Calm Dark tokens with zero CDN or sample data", () => {
    const tokens = readFileSync(new URL("../../src/ui/merchant-v2/tokens.css", import.meta.url), "utf8");
    expect(tokens).toContain("#192b50");
    expect(tokens).toContain("#a9bce5");
    expect(tokens).toContain("#f5f7fb");
    expect(tokens).toContain("#121a29");
    expect(tokens).toContain("#1d293b");
    expect(tokens).toContain("light-dark(");
    expect(tokens).toContain("data-merchant-v2-scope");
    expect(tokens).not.toContain("cdn.tailwindcss.com");
    expect(tokens).not.toContain("fonts.googleapis.com");

    const homeSource = readFileSync(new URL("../../src/ui/merchant-v2/home/home-view.tsx", import.meta.url), "utf8");
    expect(homeSource).not.toContain("روح وريحان");
    expect(homeSource).not.toContain("roohwarihan_bot");
    expect(homeSource).not.toContain("NM-1042");
    expect(homeSource).not.toContain("cdn.tailwindcss.com");
  });
});

describe("Merchant v2 Shell & Navigation", () => {
  test("renders 4 tabs when conversations are not eligible and 5 when eligible", () => {
    const four = renderToStaticMarkup(
      <MerchantBottomNav
        locale="ar"
        storeId="store-1"
        labels={baseNavLabels}
        loadingLabel="جارٍ التحميل"
        showConversations={false}
      />,
    );
    expect(four).toContain("الرئيسية");
    expect(four).toContain("الطلبات");
    expect(four).toContain("المنتجات");
    expect(four).toContain("متجري");
    expect(four).not.toContain("المحادثات");
    expect(four).toContain("--nav-count:4");

    const five = renderToStaticMarkup(
      <MerchantBottomNav
        locale="ar"
        storeId="store-1"
        labels={baseNavLabels}
        loadingLabel="جارٍ التحميل"
        showConversations={true}
      />,
    );
    expect(five).toContain("المحادثات");
    expect(five).toContain("--nav-count:5");
  });

  test("hides store switcher for single-store Starter merchant and shows it for multi-store", () => {
    const single = renderToStaticMarkup(
      <MerchantShell
        locale="ar"
        storeId="store-1"
        storeName="متجر واحد"
        storeStatus="active"
        stores={[{ id: "store-1", name: "Store 1", nameAr: "متجر واحد", nameEn: "Store 1", status: "active" }]}
        userEmail="owner@example.test"
        principalKey="u1:store-1"
        csrf="csrf-token"
        brand="نكمل"
        storeStatusLabels={{ draft: "إعداد", active: "نشط", suspended: "موقوف" }}
        errors={{ internal: "خطأ" }}
        isAdmin={false}
        viewerNotice={null}
        skipToContentLabel="تخطَّ"
        backToStoresLabel="متاجري"
        accountLabel="الحساب"
        switchStoreLabel="تبديل المتجر"
        closeLabel="إغلاق"
        navLabels={baseNavLabels}
        navLoadingLabel="جارٍ التحميل"
        showConversations={false}
      >
        <div>content</div>
      </MerchantShell>,
    );
    expect(single).not.toContain('data-merchant-v2="store-switcher-trigger"');
    expect(single).toContain('src="/nokmel-mark-light-surface.svg"');
    expect(single).toContain('src="/nokmel-mark-dark-surface.svg"');
    expect(single).toContain("owner@example.test");

    const multi = renderToStaticMarkup(
      <MerchantShell
        locale="ar"
        storeId="store-1"
        storeName="متجر واحد"
        storeStatus="active"
        stores={[
          { id: "store-1", name: "Store 1", nameAr: "متجر واحد", nameEn: "Store 1", status: "active" },
          { id: "store-2", name: "Store 2", nameAr: "متجر ثانٍ", nameEn: "Store 2", status: "draft" },
        ]}
        userEmail="owner@example.test"
        principalKey="u1:store-1"
        csrf="csrf-token"
        brand="نكمل"
        storeStatusLabels={{ draft: "إعداد", active: "نشط", suspended: "موقوف" }}
        errors={{ internal: "خطأ" }}
        isAdmin={false}
        viewerNotice={null}
        skipToContentLabel="تخطَّ"
        backToStoresLabel="متاجري"
        accountLabel="الحساب"
        switchStoreLabel="تبديل المتجر"
        closeLabel="إغلاق"
        navLabels={baseNavLabels}
        navLoadingLabel="جارٍ التحميل"
        showConversations={true}
      >
        <div>content</div>
      </MerchantShell>,
    );
    expect(multi).toContain('data-merchant-v2="store-switcher-trigger"');
    expect(multi).toContain("المحادثات");
  });
});

describe("Merchant v2 Home M09–M15 & M90", () => {
  test("M09: derives next step from server and shows only one fulfillment method", () => {
    const model: MerchantDraftHomeModel = {
      kind: "draft",
      storeName: "متجر التجربة",
      canWrite: true,
      next: { key: "catalog", href: "/ar/app/stores/s1/products?new=1" },
      steps: {
        identityDone: true,
        catalogDone: false,
        botDone: false,
        botState: "unlinked",
        botUsername: null,
        catalogHref: "/ar/app/stores/s1/products?new=1",
      },
      assistantState: "unconfigured",
      checkout: {
        fulfillment: "pickup",
        paymentMethods: ["manual_wallet"],
        pickupPaymentBlocked: false,
      },
      allRequiredDone: false,
    };
    const html = renderToStaticMarkup(
      <MerchantHomeView
        model={model}
        copy={buildMerchantHomeCopy("ar", model.assistantState)}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(html).toContain('data-merchant-v2="home-m09"');
    expect(html).toContain('href="/ar/app/stores/s1/products?new=1"');
    expect(html).toContain("الاستلام من المتجر");
    expect(html).toContain("يتطلب محفظة يدوية جاهزة فقط");
    expect(html).not.toContain("تُطبّق سياسة الشحن ووسائل الدفع المفعّلة");
    expect(html).toContain("اختياري");
    expect(html).toContain('data-merchant-v2="setup-progress"');
    expect(html).toContain('value="1"');
    expect(html).toContain("customize=labels");
  });

  test("M10: shows launch CTA only when selfLaunch and csrf exist, with honest independent copy", () => {
    const ready: MerchantDraftHomeModel = {
      kind: "draft",
      storeName: "متجر جاهز",
      canWrite: true,
      next: { key: "preview", href: "/ar/app/stores/s1/preview" },
      steps: {
        identityDone: true,
        catalogDone: true,
        botDone: true,
        botState: "connected",
        botUsername: "sample_store_bot",
        catalogHref: "/ar/app/stores/s1/products",
      },
      assistantState: "ready",
      checkout: {
        fulfillment: "delivery",
        paymentMethods: ["cod"],
        pickupPaymentBlocked: false,
      },
      allRequiredDone: true,
    };

    const withoutLaunch = renderToStaticMarkup(
      <MerchantHomeView
        model={ready}
        copy={buildMerchantHomeCopy("ar", ready.assistantState)}
        locale="ar"
        storeId="s1"
        selfLaunch={false}
        csrf={null}
      />,
    );
    expect(withoutLaunch).toContain('data-merchant-v2="home-m10"');
    expect(withoutLaunch).toContain("@sample_store_bot");
    expect(withoutLaunch).toContain('data-merchant-v2="setup-progress"');
    expect(withoutLaunch).toContain('value="3"');
    expect(withoutLaunch).toContain('return=merchant#notifications-title');
    expect(withoutLaunch).not.toContain('data-merchant-v2="launch-action"');

    const withLaunch = renderToStaticMarkup(
      <MerchantHomeView
        model={ready}
        copy={buildMerchantHomeCopy("ar", ready.assistantState)}
        locale="ar"
        storeId="s1"
        selfLaunch={true}
        csrf="csrf-123"
      />,
    );
    expect(withLaunch).toContain('data-merchant-v2="launch-action"');
    expect(withLaunch).toContain("نشر المتجر");
    expect(withLaunch).not.toContain("شغّل متجرك واستقبل الطلبات");
  });

  test("M11: renders independent real counters and hides conversations when ineligible", () => {
    const model: MerchantActiveHomeModel = {
      kind: "active",
      storeName: "متجر نشط",
      canWrite: true,
      orderIntakePaused: false,
      canShareStorefront: false,
      buyerLink: null,
      conversationsEligible: false,
      attentionTransfersCount: 1,
      attentionOrdersCount: 3,
      attentionConversationsCount: 2,
      needsAttention: true,
      ordersState: "attention",
    };

    const ineligible = renderToStaticMarkup(
      <MerchantHomeView
        model={model}
        copy={buildMerchantHomeCopy("ar", "unconfigured")}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(ineligible).toContain('data-merchant-v2="home-m11"');
    expect(ineligible).toContain("attention-transfers");
    expect(ineligible).toContain("attention-orders");
    expect(ineligible).not.toContain("attention-conversations");
    expect(ineligible).toContain("كل عدد مستقل عن الآخر");

    const eligible = renderToStaticMarkup(
      <MerchantHomeView
        model={{ ...model, conversationsEligible: true }}
        copy={buildMerchantHomeCopy("ar", "unconfigured")}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(eligible).toContain("attention-conversations");
    expect(eligible).toContain("/conversations?view=waiting");
  });

  test("M12: shares storefront only when verified buyerLink exists and intake is active", () => {
    const noLink: MerchantActiveHomeModel = {
      kind: "active",
      storeName: "متجر جديد",
      canWrite: true,
      orderIntakePaused: false,
      canShareStorefront: false,
      buyerLink: null,
      conversationsEligible: false,
      attentionOrdersCount: null,
      attentionTransfersCount: null,
      attentionConversationsCount: null,
      needsAttention: false,
      ordersState: "none",
    };
    const hidden = renderToStaticMarkup(
      <MerchantHomeView model={noLink} copy={buildMerchantHomeCopy("ar", "unconfigured")} locale="ar" storeId="s1" />,
    );
    expect(hidden).toContain('data-merchant-v2="home-m12"');
    expect(hidden).not.toContain('data-merchant-v2="share-box"');
    expect(hidden).not.toContain("https://t.me/");

    const withVerified = renderToStaticMarkup(
      <MerchantHomeView
        model={{ ...noLink, canShareStorefront: true, buyerLink: "https://t.me/verified_fixture_bot" }}
        copy={buildMerchantHomeCopy("ar", "unconfigured")}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(withVerified).toContain('data-merchant-v2="share-box"');
    expect(withVerified).toContain("https://t.me/verified_fixture_bot");
  });

  test("M13: renders calm state with no zero-count badges", () => {
    const calm: MerchantActiveHomeModel = {
      kind: "active",
      storeName: "متجر هادئ",
      canWrite: true,
      orderIntakePaused: false,
      canShareStorefront: false,
      buyerLink: null,
      conversationsEligible: false,
      attentionOrdersCount: null,
      attentionTransfersCount: null,
      attentionConversationsCount: null,
      needsAttention: false,
      ordersState: "calm",
    };
    const html = renderToStaticMarkup(
      <MerchantHomeView model={calm} copy={buildMerchantHomeCopy("en", "unconfigured")} locale="en" storeId="s1" />,
    );
    expect(html).toContain('data-merchant-v2="home-m13"');
    expect(html).toContain("/orders?view=all");
    expect(html).toContain("Nothing needs your attention");
  });

  test("M14: active paused without attention shows pause notice, allowed links, no share or reopen", () => {
    const paused: MerchantActiveHomeModel = {
      kind: "active",
      storeName: "متجر متوقف استقباله",
      canWrite: true,
      orderIntakePaused: true,
      canShareStorefront: true,
      buyerLink: "https://t.me/should_not_show_bot",
      conversationsEligible: false,
      attentionOrdersCount: null,
      attentionTransfersCount: null,
      attentionConversationsCount: null,
      needsAttention: false,
      ordersState: "none",
    };
    const html = renderToStaticMarkup(
      <MerchantHomeView model={paused} copy={buildMerchantHomeCopy("ar", "unconfigured")} locale="ar" storeId="s1" />,
    );
    expect(html).toContain('data-merchant-v2="home-m14"');
    expect(html).toContain("استقبال الطلبات متوقف");
    expect(html).not.toContain('data-merchant-v2="attention-section"');
    expect(html).not.toContain('data-merchant-v2="share-box"');
    expect(html).not.toContain('data-merchant-v2="launch-action"');
    expect(html).not.toContain("المتجر موقوف");
  });

  test("M14: active paused with pending orders, transfers and eligible conversations reuses attention list", () => {
    const basePaused: MerchantActiveHomeModel = {
      kind: "active",
      storeName: "متجر متوقف بمهام",
      canWrite: true,
      orderIntakePaused: true,
      canShareStorefront: true,
      buyerLink: "https://t.me/should_not_show_bot",
      conversationsEligible: false,
      attentionOrdersCount: 3,
      attentionTransfersCount: null,
      attentionConversationsCount: null,
      needsAttention: true,
      ordersState: "attention",
    };

    const withOrders = renderToStaticMarkup(
      <MerchantHomeView model={basePaused} copy={buildMerchantHomeCopy("ar", "unconfigured")} locale="ar" storeId="s1" />,
    );
    expect(withOrders).toContain('data-merchant-v2="home-m14"');
    expect(withOrders).toContain('data-merchant-v2="attention-section"');
    expect(withOrders).toContain('data-merchant-v2-row="attention-orders"');
    expect(withOrders).toContain("/orders?view=attention");
    expect(withOrders).not.toContain('data-merchant-v2-row="attention-transfers"');
    expect(withOrders).not.toContain('data-merchant-v2-row="attention-conversations"');
    expect(withOrders).not.toContain('data-merchant-v2="share-box"');
    expect(withOrders).not.toContain('data-merchant-v2="launch-action"');

    const withTransfers = renderToStaticMarkup(
      <MerchantHomeView
        model={{ ...basePaused, attentionOrdersCount: 3, attentionTransfersCount: 1 }}
        copy={buildMerchantHomeCopy("ar", "unconfigured")}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(withTransfers).toContain('data-merchant-v2-row="attention-transfers"');
    expect(withTransfers).toContain("/orders?view=transfers");
    expect(withTransfers).toContain('data-merchant-v2-row="attention-orders"');
    expect(withTransfers).toContain("كل عدد مستقل عن الآخر");
    // Priority order: transfers row renders before orders row.
    expect(withTransfers.indexOf("attention-transfers")).toBeLessThan(
      withTransfers.indexOf("attention-orders"),
    );

    const withConversations = renderToStaticMarkup(
      <MerchantHomeView
        model={{
          ...basePaused,
          conversationsEligible: true,
          attentionTransfersCount: 1,
          attentionConversationsCount: 2,
        }}
        copy={buildMerchantHomeCopy("ar", "unconfigured")}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(withConversations).toContain('data-merchant-v2-row="attention-conversations"');
    expect(withConversations).toContain("/conversations?view=waiting");
    expect(withConversations.indexOf("attention-orders")).toBeLessThan(
      withConversations.indexOf("attention-conversations"),
    );

    const ineligibleConversations = renderToStaticMarkup(
      <MerchantHomeView
        model={{
          ...basePaused,
          conversationsEligible: false,
          attentionOrdersCount: null,
          attentionConversationsCount: 2,
        }}
        copy={buildMerchantHomeCopy("ar", "unconfigured")}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(ineligibleConversations).not.toContain('data-merchant-v2-row="attention-conversations"');
    expect(ineligibleConversations).not.toContain('data-merchant-v2="attention-section"');

    const viewerPaused = renderToStaticMarkup(
      <MerchantHomeView
        model={{ ...basePaused, canWrite: false }}
        copy={buildMerchantHomeCopy("ar", "unconfigured")}
        locale="ar"
        storeId="s1"
      />,
    );
    expect(viewerPaused).toContain('data-merchant-v2="home-m14"');
    expect(viewerPaused).toContain("عرض كتالوج المنتجات");
    expect(viewerPaused).toContain("عرض الطلبات السابقة");
    expect(viewerPaused).not.toContain("/products?new=1");
    expect(viewerPaused).not.toContain('data-merchant-v2="launch-action"');
    expect(viewerPaused).not.toContain('data-merchant-v2="share-box"');
  });

  test("M15: suspended store renders read-only view with zero write actions", () => {
    const suspended: MerchantSuspendedHomeModel = {
      kind: "suspended",
      storeName: "متجر موقوف",
      canWrite: false,
    };
    const html = renderToStaticMarkup(
      <MerchantHomeView model={suspended} copy={buildMerchantHomeCopy("ar", "unconfigured")} locale="ar" storeId="s1" />,
    );
    expect(html).toContain('data-merchant-v2="home-m15"');
    expect(html).not.toContain("/products?new=1");
    expect(html).not.toContain('data-merchant-v2="launch-action"');
    expect(html).toContain("/settings#section-help");
  });

  test("M90: renders shared loading, empty/restricted, error and field validation states", () => {
    const html = renderToStaticMarkup(<SharedStatesShowcase locale="ar" />);
    expect(html).toContain('data-merchant-v2="m90-shared-states"');
    expect(html).toContain("لا توجد بيانات بعد");
    expect(html).toContain("الوصول مقيد");
    expect(html).toContain("إعادة المحاولة");
    expect(html).toContain('aria-invalid="true"');
  });
});
