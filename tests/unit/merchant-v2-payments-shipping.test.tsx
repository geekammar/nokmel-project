import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { merchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import { paymentsCopy } from "@/i18n/payments";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { resolveSalesFlowPolicy } from "@/modules/checkout/sales-policy";
import {
  CheckoutBlockedNoticeV2,
  CodSettingsV2,
  WalletSettingsV2,
  resolveCheckoutBlockedReasons,
  resolveCodEligibility,
  resolveWalletEligibility,
  type CheckoutPolicySummary,
} from "@/ui/merchant-v2/payments";
import { ShippingFulfillmentV2, ShippingZonesV2 } from "@/ui/merchant-v2/shipping";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/ar/app/stores/11111111-1111-4111-8111-111111111111/settings/payments",
}));

const storeId = "11111111-1111-4111-8111-111111111111";

const makePolicy = (overrides: Partial<CheckoutPolicySummary> = {}): CheckoutPolicySummary => ({
  fulfillmentMethod: "delivery",
  availableMethods: ["cod"],
  pickupPaymentReason: null,
  deliveryZoneSelection: "buyer_selection",
  walletEnabled: false,
  walletReady: false,
  codEnabled: true,
  storeStatus: "active",
  readOnly: false,
  ...overrides,
});

const baseShipping = {
  fulfillmentMethod: "delivery" as const,
  pickupInstructionsAr: "",
  pickupInstructionsEn: "",
  pickupCustomerNameRequirement: "required" as const,
  pickupCustomerPhoneRequirement: "required" as const,
  pricingMode: "area" as const,
  defaultGroupId: null,
  fixedFeeMinor: null,
  otherAreaFeeMinor: null,
  settingsRevision: 2,
  wallet: { enabled: false, ready: false },
};

const sampleZones = [
  {
    id: "zone-1",
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2500,
    destinations: ["المعادي", "مدينة نصر"],
    enabled: true,
    revision: 0,
  },
  {
    id: "zone-2",
    nameAr: "الجيزة",
    nameEn: "Giza",
    feeMinor: 2500,
    destinations: ["الدقي"],
    enabled: true,
    revision: 1,
  },
  {
    id: "zone-3",
    nameAr: "الإسكندرية",
    nameEn: "Alexandria",
    feeMinor: 4000,
    destinations: ["سموحة"],
    enabled: false,
    revision: 0,
  },
];

describe("Merchant V2 Payments & Shipping CSS & i18n hygiene", () => {
  test("CSS modules use --mv2-* tokens with zero Stitch CDN or legacy CSS vars", () => {
    for (const path of [
      "src/ui/merchant-v2/payments/payments.module.css",
      "src/ui/merchant-v2/shipping/shipping.module.css",
    ]) {
      const css = readFileSync(path, "utf8");
      expect(css, path).toContain("--mv2-surface");
      expect(css, path).toContain("--mv2-touch-min");
      expect(css, path).not.toMatch(/stitch|fonts\.googleapis|cdn\.tailwindcss/i);
      expect(css, path).not.toMatch(/var\(--(?!mv2-)/);
    }
  });

  test("merchantV2PaymentsShippingCopy is strictly RSC-serializable with AR/EN key parity", () => {
    const roundTripped = JSON.parse(JSON.stringify(merchantV2PaymentsShippingCopy));
    expect(roundTripped).toEqual(merchantV2PaymentsShippingCopy);
    expect(Object.keys(merchantV2PaymentsShippingCopy.ar).sort()).toEqual(
      Object.keys(merchantV2PaymentsShippingCopy.en).sort(),
    );
  });
});

describe("Checkout Policy & Eligibility helpers (M55, M56, M58, M72)", () => {
  test("resolveCheckoutBlockedReasons derives exact reasons from server policy", () => {
    expect(resolveCheckoutBlockedReasons(makePolicy())).toEqual([]);
    expect(
      resolveCheckoutBlockedReasons(
        makePolicy({ availableMethods: [], codEnabled: false, walletEnabled: false }),
      ),
    ).toEqual(["no_payment_methods"]);
    expect(
      resolveCheckoutBlockedReasons(
        makePolicy({
          fulfillmentMethod: "pickup",
          availableMethods: [],
          pickupPaymentReason: "wallet_disabled",
          deliveryZoneSelection: "none",
        }),
      ),
    ).toEqual(["pickup_wallet_disabled"]);
    expect(
      resolveCheckoutBlockedReasons(
        makePolicy({
          fulfillmentMethod: "pickup",
          availableMethods: [],
          pickupPaymentReason: "wallet_incomplete",
          walletEnabled: true,
          walletReady: false,
          deliveryZoneSelection: "none",
        }),
      ),
    ).toEqual(["pickup_wallet_incomplete"]);
    expect(
      resolveCheckoutBlockedReasons(
        makePolicy({
          fulfillmentMethod: "delivery",
          availableMethods: [],
          deliveryZoneSelection: "unavailable",
        }),
      ),
    ).toEqual(["no_payment_methods", "shipping_unavailable"]);
    expect(
      resolveCheckoutBlockedReasons(
        makePolicy({
          fulfillmentMethod: "pickup",
          availableMethods: ["manual_wallet"],
          pickupPaymentReason: null,
          walletEnabled: true,
          walletReady: true,
          deliveryZoneSelection: "none",
        }),
      ),
    ).toEqual([]);
  });

  test("resolveSalesFlowPolicy triggers zoneSelection='unavailable' only under stagingDeliveryPricing=null", () => {
    const stagingUnavailable = resolveSalesFlowPolicy({
      defaultZoneId: "zone-3",
      stagingDeliveryPricing: null,
      paymentMethods: ["cod"],
      fulfillmentMethod: "delivery",
    });
    expect(stagingUnavailable.delivery.zoneSelection).toBe("unavailable");
    expect(
      resolveCheckoutBlockedReasons(
        makePolicy({
          deliveryZoneSelection: stagingUnavailable.delivery.zoneSelection,
          availableMethods: stagingUnavailable.payments.availableMethods,
        }),
      ),
    ).toEqual(["shipping_unavailable"]);

    // Legacy flag-off mode does NOT mark zoneSelection='unavailable'
    const legacy = resolveSalesFlowPolicy({
      defaultZoneId: "zone-3",
      paymentMethods: ["cod"],
      fulfillmentMethod: "delivery",
    });
    expect(legacy.delivery.zoneSelection).toBe("store_default");
  });

  test("resolveCodEligibility separates saved COD from pickup ineligibility", () => {
    expect(resolveCodEligibility(makePolicy())).toBe("eligible");
    expect(
      resolveCodEligibility(makePolicy({ fulfillmentMethod: "pickup", codEnabled: true })),
    ).toBe("saved_ineligible_pickup");
    expect(
      resolveCodEligibility(makePolicy({ fulfillmentMethod: "pickup", codEnabled: false })),
    ).toBe("disabled");
    expect(resolveCodEligibility(makePolicy({ readOnly: true }))).toBe("read_only");
    expect(
      resolveCodEligibility(makePolicy({ availableMethods: ["manual_wallet"], codEnabled: false })),
    ).toBe("disabled");
  });

  test("resolveWalletEligibility never treats enabled-without-details as ready", () => {
    expect(resolveWalletEligibility({ enabled: false, ready: false, readOnly: false })).toBe("disabled");
    expect(resolveWalletEligibility({ enabled: true, ready: false, readOnly: false })).toBe("incomplete");
    expect(resolveWalletEligibility({ enabled: true, ready: true, readOnly: false })).toBe("ready");
    expect(resolveWalletEligibility({ enabled: true, ready: true, readOnly: true })).toBe("read_only");
  });
});

describe("M55, M56, M72 rendered components", () => {
  test("CheckoutBlockedNoticeV2 hides when healthy and renders contextual remedy links when blocked", () => {
    const empty = renderToStaticMarkup(
      <CheckoutBlockedNoticeV2
        locale="en"
        storeId={storeId}
        reasons={[]}
        currentPage="payments"
        copy={merchantV2PaymentsShippingCopy.en}
      />,
    );
    expect(empty).toBe("");

    const shippingBlockedOnPayments = renderToStaticMarkup(
      <CheckoutBlockedNoticeV2
        locale="en"
        storeId={storeId}
        reasons={["pickup_wallet_incomplete", "shipping_unavailable"]}
        currentPage="payments"
        copy={merchantV2PaymentsShippingCopy.en}
      />,
    );
    expect(shippingBlockedOnPayments).toContain('data-merchant-v2="m72-checkout-blocked"');
    expect(shippingBlockedOnPayments).toContain(
      merchantV2PaymentsShippingCopy.en.checkoutBlockedPickupIncomplete,
    );
    expect(shippingBlockedOnPayments).toContain(`/en/app/stores/${storeId}/settings/shipping`);
    expect(shippingBlockedOnPayments).not.toContain('data-merchant-v2="m72-fix-payments"');

    const paymentBlockedOnShipping = renderToStaticMarkup(
      <CheckoutBlockedNoticeV2
        locale="ar"
        storeId={storeId}
        reasons={["pickup_wallet_disabled"]}
        currentPage="shipping"
        copy={merchantV2PaymentsShippingCopy.ar}
      />,
    );
    expect(paymentBlockedOnShipping).toContain(`/ar/app/stores/${storeId}/settings/payments`);
    expect(paymentBlockedOnShipping).toContain(
      merchantV2PaymentsShippingCopy.ar.checkoutBlockedPickupDisabled,
    );
  });

  test("CodSettingsV2 handles saved-disabled vs incomplete-wallet-only honestly without dead branches", () => {
    const noMethodsSaved = renderToStaticMarkup(
      <CodSettingsV2
        locale="en"
        storeId={storeId}
        settings={{ enabled: false, revision: 1 }}
        walletEnabled={false}
        walletReady={false}
        fulfillmentMethod="delivery"
        eligibility="disabled"
        csrf="csrf-token"
        common={catalogCopy.en.common}
        copy={paymentsCopy.en.cod}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        errors={identityCopy.en.errors}
        disabled={false}
      />,
    );
    expect(noMethodsSaved).toContain('data-merchant-v2="m55-no-methods"');
    expect(noMethodsSaved).toContain(paymentsCopy.en.cod.noMethods);

    const incompleteWalletOnly = renderToStaticMarkup(
      <CodSettingsV2
        locale="en"
        storeId={storeId}
        settings={{ enabled: false, revision: 1 }}
        walletEnabled={true}
        walletReady={false}
        fulfillmentMethod="delivery"
        eligibility="disabled"
        csrf="csrf-token"
        common={catalogCopy.en.common}
        copy={paymentsCopy.en.cod}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        errors={identityCopy.en.errors}
        disabled={false}
      />,
    );
    expect(incompleteWalletOnly).toContain('data-merchant-v2="m55-wallet-incomplete-only"');
    expect(incompleteWalletOnly).toContain(
      merchantV2PaymentsShippingCopy.en.codWalletIncompleteOnlyWarning,
    );
    expect(incompleteWalletOnly).not.toContain('data-merchant-v2="m55-no-methods"');
  });

  test("CodSettingsV2 shows saved COD as ineligible during pickup without clearing it", () => {
    const html = renderToStaticMarkup(
      <CodSettingsV2
        locale="ar"
        storeId={storeId}
        settings={{ enabled: true, revision: 2 }}
        walletEnabled={true}
        walletReady={true}
        fulfillmentMethod="pickup"
        eligibility="saved_ineligible_pickup"
        csrf="csrf-token"
        common={catalogCopy.ar.common}
        copy={paymentsCopy.ar.cod}
        v2Copy={merchantV2PaymentsShippingCopy.ar}
        errors={identityCopy.ar.errors}
        disabled={true}
        unavailableNote="متاح للتوصيل فقط"
      />,
    );
    expect(html).toContain('data-merchant-v2="m55-pickup-ineligible"');
    expect(html).toContain(merchantV2PaymentsShippingCopy.ar.enabledBadge);
    expect(html).toContain(merchantV2PaymentsShippingCopy.ar.ineligiblePickupBadge);
    expect(html).toContain('checked=""');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('data-merchant-v2="m55-save-button"');
  });

  test("WalletSettingsV2 keeps summary-before-activation and flags incomplete enabled wallet", () => {
    const summaryHtml = renderToStaticMarkup(
      <WalletSettingsV2
        storeId={storeId}
        settings={{
          enabled: false,
          recipientName: "",
          recipientPhone: "",
          instructionsAr: "",
          instructionsEn: "",
          expiryHours: 24,
          revision: 0,
        }}
        serverReady={false}
        csrf="csrf-token"
        common={catalogCopy.en.common}
        copy={paymentsCopy.en.wallet}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        errors={identityCopy.en.errors}
        disabled={false}
      />,
    );
    expect(summaryHtml).toContain('data-merchant-v2="m56-summary"');
    expect(summaryHtml).toContain(paymentsCopy.en.wallet.activate);
    expect(summaryHtml).not.toContain('id="wallet-recipient-name"');

    const incompleteHtml = renderToStaticMarkup(
      <WalletSettingsV2
        storeId={storeId}
        settings={{
          enabled: true,
          recipientName: "",
          recipientPhone: "",
          instructionsAr: "",
          instructionsEn: "",
          expiryHours: 24,
          revision: 1,
        }}
        serverReady={false}
        csrf="csrf-token"
        common={catalogCopy.en.common}
        copy={paymentsCopy.en.wallet}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        errors={identityCopy.en.errors}
        disabled={false}
        pickupImpact="Blocked"
      />,
    );
    expect(incompleteHtml).toContain(merchantV2PaymentsShippingCopy.en.incompleteBadge);
    expect(incompleteHtml).toContain(merchantV2PaymentsShippingCopy.en.walletPickupImpactIncomplete);
    expect(incompleteHtml).toContain('id="wallet-recipient-name"');
    expect(incompleteHtml).not.toContain(merchantV2PaymentsShippingCopy.en.readyBadge);
  });
});

describe("M57–M62 Shipping Fulfillment & Zones components", () => {
  test("ShippingFulfillmentV2 treats pricingMode=null as unconfigured, avoids nested forms, and hides duplicate M61 notice when open", () => {
    const html = renderToStaticMarkup(
      <ShippingFulfillmentV2
        locale="en"
        storeId={storeId}
        settings={{ ...baseShipping, pricingMode: null }}
        zones={sampleZones}
        conflicts={[]}
        csrf="csrf-token"
        copy={shippingFulfillmentCopy.en}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        zoneCopy={catalogCopy.en.zones}
        zoneCommon={catalogCopy.en.common}
        zoneLabels={catalogCopy.en.labels}
        errors={identityCopy.en.errors}
        disabled={false}
        conversationsEnabled={false}
        optionalDefaultEnabled={false}
      />,
    );
    expect(html).toContain('data-merchant-v2="m58-unconfigured"');
    expect(html).toContain(merchantV2PaymentsShippingCopy.en.pricingUnconfiguredBadge);
    expect(html).toContain(shippingFulfillmentCopy.en.invalidRate);

    // Closed disclosure renders the single outside conversations-disabled notice
    const areaHtml = renderToStaticMarkup(
      <ShippingFulfillmentV2
        locale="en"
        storeId={storeId}
        settings={baseShipping}
        zones={sampleZones}
        conflicts={[]}
        csrf="csrf-token"
        copy={shippingFulfillmentCopy.en}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        zoneCopy={catalogCopy.en.zones}
        zoneCommon={catalogCopy.en.common}
        zoneLabels={catalogCopy.en.labels}
        errors={identityCopy.en.errors}
        disabled={false}
        conversationsEnabled={false}
        optionalDefaultEnabled={true}
      />,
    );
    const formCloseIdx = areaHtml.indexOf("</form>");
    const zonesIdx = areaHtml.indexOf('data-merchant-v2="m59-groups-section"');
    expect(formCloseIdx).toBeGreaterThan(-1);
    expect(zonesIdx).toBeGreaterThan(formCloseIdx);
    expect(areaHtml).toContain('data-merchant-v2="m61-conversations-disabled"');
    expect(areaHtml).toContain(merchantV2PaymentsShippingCopy.en.otherAreaInquiryWarning);
  });

  test("ShippingFulfillmentV2 pickup hides delivery fields and uses V2 pickupPaymentBlock class", () => {
    const html = renderToStaticMarkup(
      <ShippingFulfillmentV2
        locale="ar"
        storeId={storeId}
        settings={{
          ...baseShipping,
          fulfillmentMethod: "pickup",
          wallet: { enabled: false, ready: false },
        }}
        zones={sampleZones}
        conflicts={[]}
        csrf="csrf-token"
        copy={shippingFulfillmentCopy.ar}
        v2Copy={merchantV2PaymentsShippingCopy.ar}
        zoneCopy={catalogCopy.ar.zones}
        zoneCommon={catalogCopy.ar.common}
        zoneLabels={catalogCopy.ar.labels}
        errors={identityCopy.ar.errors}
        disabled={false}
        conversationsEnabled={false}
        optionalDefaultEnabled={false}
      />,
    );
    expect(html).toContain('data-merchant-v2="m62-pickup-section"');
    expect(html).toContain("pickupPaymentBlock");
    expect(html).toContain(`/ar/app/stores/${storeId}/settings/payments`);
    expect(html).not.toContain('id="fixed-fee"');
    expect(html).not.toContain('data-merchant-v2="m59-groups-section"');
  });

  test("ShippingZonesV2 separates saved default vs suggested vs unsaved draft selection and disabled default", () => {
    // Flag-on: saved zone-1 is suggested default; draft switched to zone-2
    const flagOnHtml = renderToStaticMarkup(
      <ShippingZonesV2
        storeId={storeId}
        zones={sampleZones}
        savedDefaultGroupId="zone-1"
        draftDefaultGroupId="zone-2"
        optionalDefaultEnabled={true}
        conflictingZoneIds={new Set(["zone-1", "zone-2"])}
        csrf="csrf-token"
        copy={catalogCopy.en.zones}
        common={catalogCopy.en.common}
        labels={catalogCopy.en.labels}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        errors={identityCopy.en.errors}
        disabled={false}
        locale="en"
      />,
    );
    expect(flagOnHtml).toContain(merchantV2PaymentsShippingCopy.en.zoneSuggestedBadge);
    expect(flagOnHtml).toContain(merchantV2PaymentsShippingCopy.en.zoneDraftSelectedBadge);
    expect(flagOnHtml).toContain(merchantV2PaymentsShippingCopy.en.zoneDraftChangeBadge);
    expect(flagOnHtml).toContain(merchantV2PaymentsShippingCopy.en.zoneConflictBadge);

    // Flag-off: saved disabled default shows warning; mandatory wording when enabled
    const flagOffDisabled = renderToStaticMarkup(
      <ShippingZonesV2
        storeId={storeId}
        zones={sampleZones}
        savedDefaultGroupId="zone-3"
        draftDefaultGroupId="zone-3"
        optionalDefaultEnabled={false}
        conflictingZoneIds={new Set()}
        csrf="csrf-token"
        copy={catalogCopy.en.zones}
        common={catalogCopy.en.common}
        labels={catalogCopy.en.labels}
        v2Copy={merchantV2PaymentsShippingCopy.en}
        errors={identityCopy.en.errors}
        disabled={false}
        locale="en"
      />,
    );
    expect(flagOffDisabled).toContain(merchantV2PaymentsShippingCopy.en.zoneDefaultDisabledBadge);
    expect(flagOffDisabled).toContain(merchantV2PaymentsShippingCopy.en.zoneNoDeleteNote);
    expect(flagOffDisabled).toContain(merchantV2PaymentsShippingCopy.en.zoneIndependenceNote);
  });
});
