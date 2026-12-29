import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { merchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { myStoreCopy } from "@/i18n/my-store";
import { salesProcessCopy } from "@/i18n/sales-process";
import {
  classifyCoverUploadError,
  MediaCoverFieldV2,
  resolveSmartPresentationState,
  SalesProcessV2,
  SettingsHubView,
  StorefrontSettingsV2,
  type SmartStorefrontEligibility,
} from "@/ui/merchant-v2/settings";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/ar/app/stores/11111111-1111-4111-8111-111111111111/settings/storefront",
}));

const storeId = "11111111-1111-4111-8111-111111111111";

const baseSettings = {
  id: storeId,
  nameAr: "متجر نكمل التجريبي",
  nameEn: "Nokmel Test Store",
  greetingAr: "مرحبًا بكم",
  greetingEn: "Welcome",
  supportPhone: "+201000000001",
  inquiryRecipient: "storefront" as const,
  hiddenStorefrontEntries: [],
  storefrontOrder: [
    "products",
    "cart",
    "offers",
    "categories",
    "contact",
    "search",
    "orders",
    "locale",
  ],
  storefrontLabelOverrides: {},
  categoryLayout: "grouped" as const,
  telegramStorefrontMode: "classic" as const,
  defaultLocale: "ar" as const,
  currency: "EGP" as const,
  coverMediaId: null,
  settingsRevision: 3,
  status: "active" as const,
};

const makeEligibility = (overrides: Partial<SmartStorefrontEligibility> = {}): SmartStorefrontEligibility => ({
  botLinked: true,
  inPilot: true,
  recoveryReady: true,
  richEligible: true,
  widgetEligible: true,
  richFlagEnabled: true,
  widgetFlagEnabled: true,
  readinessKnown: true,
  ...overrides,
});

describe("Merchant V2 Settings CSS & i18n hygiene", () => {
  test("settings.module.css uses --mv2-* tokens with zero raw Stitch URLs or legacy vars", () => {
    const css = readFileSync("src/ui/merchant-v2/settings/settings.module.css", "utf8");
    expect(css).toContain("--mv2-surface");
    expect(css).toContain("--mv2-touch-min");
    expect(css).toContain(".smartBadgeCompact");
    expect(css).not.toMatch(/stitch|fonts\.googleapis|cdn\.tailwindcss/i);
    expect(css).not.toMatch(/var\(--(?!mv2-)/);
  });

  test("merchantV2SettingsCopy is strictly RSC-serializable and honest about store_cover limits", () => {
    const roundTripped = JSON.parse(JSON.stringify(merchantV2SettingsCopy));
    expect(roundTripped).toEqual(merchantV2SettingsCopy);
    expect(Object.keys(merchantV2SettingsCopy.ar)).toEqual(Object.keys(merchantV2SettingsCopy.en));
    // Must not falsely claim 8192px applies to store covers without clarifying product images only
    expect(merchantV2SettingsCopy.ar.coverLimitsHint).toContain("صور المنتجات");
    expect(merchantV2SettingsCopy.en.coverLimitsHint).toContain("product images only");
  });
});

describe("Settings Hub & M54 Help", () => {
  test("renders share link ONLY when active with buyerLink, separates M44 support from M54 Nokmel help", () => {
    const activeHtml = renderToStaticMarkup(
      <SettingsHubView
        locale="ar"
        storeId={storeId}
        storeName="متجر نكمل التجريبي"
        storeStatus="active"
        defaultLocale="ar"
        currency="EGP"
        buyerLink="https://t.me/fixture_store_bot"
        groups={[
          {
            id: "customer-experience",
            title: "تجربة العملاء",
            items: [
              {
                id: "storefront",
                href: `/ar/app/stores/${storeId}/settings/storefront`,
                title: "هوية المتجر والواجهة",
                summary: "الاسم والغلاف",
                icon: "edit",
              },
            ],
          },
        ]}
        helpItems={[
          {
            id: "help-support",
            href: `/ar/app/stores/${storeId}/settings/storefront#store-support`,
            title: "دعم عملاء المتجر",
            summary: "رقم هاتف تواصل العملاء",
            icon: "message",
          },
        ]}
        v2Copy={merchantV2SettingsCopy.ar}
        myStore={myStoreCopy.ar}
        labels={catalogCopy.ar.labels}
        common={catalogCopy.ar.common}
        refundNotice="نكمل لا ينفذ رد الأموال."
      />,
    );
    expect(activeHtml).toContain("https://t.me/fixture_store_bot");
    expect(activeHtml).toContain('data-merchant-v2="settings-hub"');
    expect(activeHtml).toContain('data-merchant-v2="m54-help-section"');
    expect(activeHtml).toContain("نكمل لا ينفذ رد الأموال");

    const draftHtml = renderToStaticMarkup(
      <SettingsHubView
        locale="en"
        storeId={storeId}
        storeName="Draft Shop"
        storeStatus="draft"
        defaultLocale="en"
        currency="EGP"
        buyerLink="https://t.me/fixture_store_bot"
        groups={[]}
        helpItems={[]}
        v2Copy={merchantV2SettingsCopy.en}
        myStore={myStoreCopy.en}
        labels={catalogCopy.en.labels}
        common={catalogCopy.en.common}
        refundNotice="Nokmel does not process refunds."
      />,
    );
    expect(draftHtml).not.toContain("https://t.me/fixture_store_bot");
    expect(draftHtml).not.toContain("storefront-sharing");
  });
});

describe("M51 Smart Eligibility Truth Source (all mandatory cases)", () => {
  const ar = merchantV2SettingsCopy.ar;
  const en = merchantV2SettingsCopy.en;

  test("1. Classic saved + Smart unsaved keeps savedMode=classic and shows draft effect", () => {
    const state = resolveSmartPresentationState("classic", "smart", makeEligibility(), en);
    expect(state.savedMode).toBe("classic");
    expect(state.draftMode).toBe("smart");
    expect(state.hasUnsavedChange).toBe(true);
    expect(state.badgeLabel).toBe(en.smartBadgeClassic);
    expect(state.draftEffectText).toBe(en.smartDraftEffectEligible);
    expect(state.showBuyerClassicNote).toBe(true);
  });

  test("2. Smart saved + Classic unsaved keeps savedMode=smart and shows Classic draft effect", () => {
    const state = resolveSmartPresentationState("smart", "classic", makeEligibility(), ar);
    expect(state.savedMode).toBe("smart");
    expect(state.hasUnsavedChange).toBe(true);
    expect(state.badgeLabel).toBe(ar.smartBadgeEligible);
    expect(state.draftEffectText).toBe(ar.smartDraftEffectClassic);
  });

  test("3. Bot not linked falls back honestly to Classic", () => {
    const state = resolveSmartPresentationState(
      "smart",
      "smart",
      makeEligibility({ botLinked: false, inPilot: false, recoveryReady: false, richEligible: false, widgetEligible: false }),
      en,
    );
    expect(state.badgeTone).toBe("warning");
    expect(state.badgeLabel).toBe(en.smartBadgeClassic);
    expect(state.reasonText).toBe(en.smartReasonNoBot);
    expect(state.showBuyerClassicNote).toBe(false);
  });

  test("4. Bot linked but NOT in pilot allowlist falls back honestly", () => {
    const state = resolveSmartPresentationState(
      "smart",
      "smart",
      makeEligibility({ inPilot: false, richEligible: false, widgetEligible: false }),
      ar,
    );
    expect(state.badgeLabel).toBe(ar.smartBadgeClassic);
    expect(state.reasonText).toBe(ar.smartReasonNotInPilot);
  });

  test("5. Bot in pilot with both feature flags disabled falls back honestly", () => {
    const state = resolveSmartPresentationState(
      "smart",
      "smart",
      makeEligibility({ richFlagEnabled: false, widgetFlagEnabled: false, richEligible: false, widgetEligible: false }),
      en,
    );
    expect(state.badgeLabel).toBe(en.smartBadgeClassic);
    expect(state.reasonText).toBe(en.smartReasonFlagsOff);
  });

  test("6. Bot in pilot with recoveryReady=false falls back honestly", () => {
    const state = resolveSmartPresentationState(
      "smart",
      "smart",
      makeEligibility({ recoveryReady: false, richEligible: false, widgetEligible: false }),
      ar,
    );
    expect(state.badgeTone).toBe("warning");
    expect(state.badgeLabel).toBe(ar.smartBadgeClassic);
    expect(state.reasonText).toBe(ar.smartReasonRecoveryNotReady);
    expect(state.reasonText).toContain("تيليجرام");
  });

  test("7. Rich only eligible distinguishes Rich from Quantity widget + includes buyer Classic note", () => {
    const state = resolveSmartPresentationState(
      "smart",
      "smart",
      makeEligibility({ richEligible: true, widgetEligible: false, widgetFlagEnabled: false }),
      en,
    );
    expect(state.badgeTone).toBe("info");
    expect(state.badgeLabel).toBe(en.smartBadgeRichOnly);
    expect(state.reasonText).toBe(en.smartReasonRichOnly);
    expect(state.showBuyerClassicNote).toBe(true);
  });

  test("8. Quantity widget only eligible distinguishes Widget from Rich + includes buyer Classic note", () => {
    const state = resolveSmartPresentationState(
      "smart",
      "smart",
      makeEligibility({ richEligible: false, richFlagEnabled: false, widgetEligible: true }),
      ar,
    );
    expect(state.badgeTone).toBe("info");
    expect(state.badgeLabel).toBe(ar.smartBadgeWidgetOnly);
    expect(state.reasonText).toBe(ar.smartReasonWidgetOnly);
    expect(state.showBuyerClassicNote).toBe(true);
  });

  test("9. Both Rich and Widget eligible shows compact Smart eligible badge + buyer Classic note", () => {
    const state = resolveSmartPresentationState("smart", "smart", makeEligibility(), en);
    expect(state.badgeTone).toBe("success");
    expect(state.badgeLabel).toBe(en.smartBadgeEligible);
    expect(state.reasonText).toBe(en.smartReasonBothEligible);
    expect(state.showBuyerClassicNote).toBe(true);
  });

  test("10. Unknown operational readiness shows conservative unverified status", () => {
    const state = resolveSmartPresentationState(
      "smart",
      "smart",
      makeEligibility({ readinessKnown: false, richEligible: false, widgetEligible: false }),
      ar,
    );
    expect(state.badgeTone).toBe("warning");
    expect(state.badgeLabel).toBe(ar.smartBadgeUnverified);
    expect(state.reasonText).toBe(ar.smartReasonUnverified);
  });

  test("renders StorefrontSettingsV2 with separated M51 status, compact badge, and locked required menu entries", () => {
    const html = renderToStaticMarkup(
      <StorefrontSettingsV2
        locale="ar"
        storeId={storeId}
        settings={{ ...baseSettings, telegramStorefrontMode: "smart" }}
        csrf="csrf-token"
        copy={catalogCopy.ar.setup}
        v2Copy={merchantV2SettingsCopy.ar}
        common={catalogCopy.ar.common}
        labels={catalogCopy.ar.labels}
        errors={identityCopy.ar.errors}
        disabled={false}
        mediaAvailable
        openAdvanced
        conversationsEnabled
        smartEligibility={makeEligibility({ inPilot: false, richEligible: false, widgetEligible: false })}
      />,
    );
    expect(html).toContain('data-merchant-v2="m44-customer-support"');
    expect(html).toContain('data-merchant-v2="m46-store-identity"');
    expect(html).toContain('data-merchant-v2="m47-cover-field"');
    expect(html).toContain('data-merchant-v2="m51-saved-pref"');
    expect(html).toContain('data-merchant-v2="m51-fallback-reason"');
    expect(html).toContain(merchantV2SettingsCopy.ar.smartBadgeClassic);
    expect(html).toContain(merchantV2SettingsCopy.ar.smartReasonNotInPilot);
  });
});

describe("M47 Cover Upload Lifecycle & Error Classification", () => {
  test("classifies definite vs uncertain errors accurately", () => {
    expect(classifyCoverUploadError("media_invalid")).toBe("definite");
    expect(classifyCoverUploadError("upload_disabled")).toBe("definite");
    expect(classifyCoverUploadError("forbidden")).toBe("definite");
    expect(classifyCoverUploadError("media_quota_reached")).toBe("definite");
    expect(classifyCoverUploadError("file_read_failed")).toBe("definite");
    expect(classifyCoverUploadError("offline_before_send", false)).toBe("definite");

    expect(classifyCoverUploadError("network")).toBe("uncertain");
    expect(classifyCoverUploadError("internal")).toBe("uncertain");
    expect(classifyCoverUploadError("offline_before_send", true)).toBe("uncertain");
  });

  test("shows pending-save notice (never copy.saved) when uploaded cover differs from savedCoverMediaId", () => {
    const html = renderToStaticMarkup(
      <MediaCoverFieldV2
        storeId={storeId}
        currentMediaId="22222222-2222-4222-8222-222222222222"
        savedMediaId={null}
        onUploaded={() => {}}
        onRemove={() => {}}
        copy={catalogCopy.en.common}
        v2Copy={merchantV2SettingsCopy.en}
        errors={identityCopy.en.errors}
        csrf="csrf-token"
        label="Cover"
      />,
    );
    expect(html).toContain('data-merchant-v2="m47-pending-save"');
    expect(html).toContain(merchantV2SettingsCopy.en.coverUploadedPendingSave);
    expect(html).not.toContain(`>${catalogCopy.en.common.saved}<`);
  });

  test("shows removal-pending-save when saved cover is cleared locally before saving", () => {
    const html = renderToStaticMarkup(
      <MediaCoverFieldV2
        storeId={storeId}
        currentMediaId={null}
        savedMediaId="22222222-2222-4222-8222-222222222222"
        onUploaded={() => {}}
        onRemove={() => {}}
        copy={catalogCopy.ar.common}
        v2Copy={merchantV2SettingsCopy.ar}
        errors={identityCopy.ar.errors}
        csrf="csrf-token"
        label="الغلاف"
      />,
    );
    expect(html).toContain('data-merchant-v2="m47-removal-pending"');
    expect(html).toContain(merchantV2SettingsCopy.ar.coverRemovalPendingSave);
  });

  test("shows detached success only after confirmed save", () => {
    const html = renderToStaticMarkup(
      <MediaCoverFieldV2
        storeId={storeId}
        currentMediaId={null}
        savedMediaId={null}
        justDetached
        onUploaded={() => {}}
        onRemove={() => {}}
        copy={catalogCopy.en.common}
        v2Copy={merchantV2SettingsCopy.en}
        errors={identityCopy.en.errors}
        csrf="csrf-token"
        label="Cover"
      />,
    );
    expect(html).toContain('data-merchant-v2="m47-detached-saved"');
    expect(html).toContain(merchantV2SettingsCopy.en.coverDetachedSuccess);
  });
});

describe("M50 SalesProcessV2", () => {
  test("shows read-only fulfillment method, reservation counts, and review required badge when tracking is off", () => {
    const html = renderToStaticMarkup(
      <SalesProcessV2
        locale="ar"
        storeId={storeId}
        settings={{
          fulfillmentMethod: "delivery",
          deliveryCustomerNameRequirement: "required",
          quantitySelectionEnabled: true,
          inventoryTrackingEnabled: false,
          inventoryTrackingReviewedAt: null,
          settingsRevision: 1,
          inventoryReservations: { active: 2, units: 5 },
        }}
        csrf="csrf-token"
        copy={salesProcessCopy.ar}
        v2Copy={merchantV2SettingsCopy.ar}
        common={catalogCopy.ar.common}
        errors={identityCopy.ar.errors}
        disabled={false}
        fulfillmentLabel="التوصيل"
      />,
    );
    expect(html).toContain('data-merchant-v2="m50-sales-process-form"');
    expect(html).toContain('data-merchant-v2="m50-fulfillment-method"');
    expect(html).toContain('data-merchant-v2="m50-inventory-impact"');
    expect(html).toContain(merchantV2SettingsCopy.ar.salesReviewBadge);
    expect(html).toContain(">2<");
    expect(html).toContain(">5<");
  });
});
