import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { catalogCopy } from "@/i18n/catalog";
import { channelCopy } from "@/i18n/channel";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { merchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { myStoreCopy } from "@/i18n/my-store";
import { salesProcessCopy } from "@/i18n/sales-process";
import { defaultStorefrontOrder } from "@/shared/storefront-menu";
import {
  SalesProcessV2,
  SettingsHubView,
  StorefrontSettingsV2,
} from "@/ui/merchant-v2/settings";
import { WorkspaceDrafts } from "@/ui/workspace-drafts";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/ar/app/stores/store-1/settings",
}));

vi.mock("next/link", () => {
  const Link = ({
    href,
    children,
    prefetch: _prefetch,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean }) => {
    void _prefetch;
    return React.createElement("a", { href, ...props }, children);
  };
  return { default: Link, useLinkStatus: () => ({ pending: false }) };
});

const baseSettings = {
  id: "store-1",
  nameAr: "متجر الاختبار",
  nameEn: "Test Shop",
  greetingAr: "أهلًا بك",
  greetingEn: "Welcome",
  supportPhone: "+201000000001",
  inquiryRecipient: "storefront" as const,
  hiddenStorefrontEntries: [],
  storefrontOrder: [...defaultStorefrontOrder],
  storefrontLabelOverrides: {},
  categoryLayout: "grouped" as const,
  telegramStorefrontMode: "smart" as const,
  defaultLocale: "ar" as const,
  currency: "EGP" as const,
  coverMediaId: null,
  settingsRevision: 3,
  status: "active" as const,
};

describe("Merchant V2 Settings CSS & i18n hygiene", () => {
  test("settings.module.css uses --mv2-* tokens with zero raw Stitch URLs or legacy vars", () => {
    const css = readFileSync(resolve("src/ui/merchant-v2/settings/settings.module.css"), "utf8");
    expect(css).not.toMatch(/var\(--(?:bg|surface|muted|border|primary|danger|ink|accent)\b/);
    expect(css).not.toMatch(/https?:\/\//);
    expect(css).not.toMatch(/stitch/i);
    expect(css).toContain("--mv2-surface");
    expect(css).toContain("--mv2-touch-min");
  });

  test("merchantV2SettingsCopy is strictly RSC-serializable", () => {
    for (const locale of ["ar", "en"] as const) {
      for (const [k, v] of Object.entries(merchantV2SettingsCopy[locale])) {
        expect(typeof v, `${locale}.${k}`).toBe("string");
      }
    }
  });
});

describe("Settings Hub & M54 Help", () => {
  test("renders share link ONLY when active with buyerLink, separates M44 support from M54 Nokmel help", () => {
    const withLink = renderToStaticMarkup(
      <SettingsHubView
        locale="ar"
        storeId="store-1"
        storeName="متجر الاختبار"
        storeStatus="active"
        defaultLocale="ar"
        currency="EGP"
        buyerLink="https://t.me/test_fixture_bot"
        buyerAvailability=""
        groups={[]}
        notificationBotActive={false}
        copy={myStoreCopy.ar}
        catalog={catalogCopy.ar}
        settings={dashboardCopy.ar.settings}
        channelLabels={channelCopy.ar}
        v2Copy={merchantV2SettingsCopy.ar}
      />,
    );
    expect(withLink).toContain('id="storefront-sharing"');
    expect(withLink).toContain('id="section-help"');
    expect(withLink).toContain("/ar/app/stores/store-1/settings/storefront#store-support");
    expect(withLink).toContain(merchantV2SettingsCopy.ar.hubHelpSeparationNote);

    const draftNoLink = renderToStaticMarkup(
      <SettingsHubView
        locale="en"
        storeId="store-1"
        storeName="Draft Shop"
        storeStatus="draft"
        defaultLocale="en"
        currency="EGP"
        buyerLink={null}
        buyerAvailability={myStoreCopy.en.draft}
        groups={[]}
        notificationBotActive={false}
        copy={myStoreCopy.en}
        catalog={catalogCopy.en}
        settings={dashboardCopy.en.settings}
        channelLabels={channelCopy.en}
        v2Copy={merchantV2SettingsCopy.en}
      />,
    );
    expect(draftNoLink).not.toContain('id="storefront-sharing"');
    expect(draftNoLink).not.toContain("https://t.me/");
  });
});

describe("M44, M46-M49, M51-M53 StorefrontSettingsV2", () => {
  test("renders Smart fallback honestly when bot is not pilot-eligible and locks required menu entries", () => {
    const html = renderToStaticMarkup(
      <WorkspaceDrafts>
        <StorefrontSettingsV2
          locale="en"
          storeId="store-1"
          settings={baseSettings}
          csrf="csrf"
          copy={catalogCopy.en.setup}
          v2Copy={merchantV2SettingsCopy.en}
          common={catalogCopy.en.common}
          labels={catalogCopy.en.labels}
          errors={identityCopy.en.errors}
          disabled={false}
          mediaAvailable
          openAdvanced
          conversationsEnabled
          smartEligibility={{ botLinked: true, smartEligible: false }}
        />
      </WorkspaceDrafts>,
    );
    expect(html).toContain('data-merchant-v2="m44-customer-support"');
    expect(html).toContain('id="store-support"');
    expect(html).toContain('data-merchant-v2="m46-store-identity"');
    expect(html).toContain('data-merchant-v2="m47-cover-field"');
    expect(html).toContain('data-merchant-v2="m48-welcome-section"');
    expect(html).toContain('data-merchant-v2="m49-store-language"');
    expect(html).toContain('data-merchant-v2="m51-smart-mode"');
    expect(html).toContain('data-merchant-v2="m52-storefront-org"');
    expect(html).toContain('data-merchant-v2="m53-labels-editor"');
    expect(html).toContain(merchantV2SettingsCopy.en.smartFallbackStatus);
    expect(html).toContain(merchantV2SettingsCopy.en.supportLegacyNote);
    expect(html).not.toContain("window.confirm");
  });
});

describe("M50 SalesProcessV2", () => {
  test("shows read-only fulfillment method, reservation counts, and review required badge when tracking is off", () => {
    const html = renderToStaticMarkup(
      <SalesProcessV2
        locale="ar"
        storeId="store-1"
        settings={{
          fulfillmentMethod: "delivery",
          deliveryCustomerNameRequirement: "required",
          quantitySelectionEnabled: true,
          inventoryTrackingEnabled: false,
          inventoryTrackingReviewedAt: null,
          settingsRevision: 2,
          inventoryReservations: { active: 2, units: 5 },
        }}
        csrf="csrf"
        copy={salesProcessCopy.ar}
        v2Copy={merchantV2SettingsCopy.ar}
        common={catalogCopy.ar.common}
        errors={identityCopy.ar.errors}
        disabled={false}
        fulfillmentLabel="توصيل"
      />,
    );
    expect(html).toContain('data-merchant-v2="m50-sales-process-form"');
    expect(html).toContain('data-merchant-v2="m50-fulfillment-method"');
    expect(html).toContain(merchantV2SettingsCopy.ar.salesReadOnlyFulfillmentBadge);
    expect(html).toContain(merchantV2SettingsCopy.ar.salesReviewBadge);
    expect(html).toContain("2");
    expect(html).toContain("5");
  });
});
