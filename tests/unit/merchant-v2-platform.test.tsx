import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import {
  MERCHANT_RECOVERY_CONTRACTS,
  MerchantInstallPanelV2,
  PlatformStatusBannerV2,
  ResumeShieldV2,
  SHARED_UI_STATES,
  SafeUpdateSheetV2,
} from "@/ui/merchant-v2/platform";
import {
  MerchantAccessState,
  MerchantEmptyState,
  MerchantErrorState,
  MerchantLoadingState,
} from "@/ui/merchant-v2/components/states";

describe("Merchant V2 platform (M83–M90) SSR & contracts", () => {
  test("M83 native install renders button and hides when installed or unavailable", () => {
    const nativeHtml = renderToStaticMarkup(
      <MerchantInstallPanelV2 locale="ar" mode="native" onPromptNative={() => {}} />,
    );
    expect(nativeHtml).toContain('data-merchant-v2="m83-install-native"');
    expect(nativeHtml).toContain(merchantV2PlatformCopy.ar.install.nativeButton);
    expect(nativeHtml).toContain(merchantV2PlatformCopy.ar.install.optionalNote);

    expect(
      renderToStaticMarkup(<MerchantInstallPanelV2 locale="ar" mode="installed" onPromptNative={() => {}} />),
    ).toBe("");
    expect(
      renderToStaticMarkup(<MerchantInstallPanelV2 locale="en" mode="unavailable" onPromptNative={() => {}} />),
    ).toBe("");
  });

  test("M83 manual & M84 iOS render honest guidance without fake native button", () => {
    const manualHtml = renderToStaticMarkup(
      <MerchantInstallPanelV2 locale="en" mode="manual" dismissed onPromptNative={() => {}} />,
    );
    expect(manualHtml).toContain('data-merchant-v2="m83-install-manual"');
    expect(manualHtml).toContain('data-merchant-v2="install-dismissed-note"');
    expect(manualHtml).toContain("Telegram");
    expect(manualHtml).not.toContain('data-merchant-v2="install-native-button"');

    const iosHtml = renderToStaticMarkup(
      <MerchantInstallPanelV2 locale="ar" mode="ios" onPromptNative={() => {}} />,
    );
    expect(iosHtml).toContain('data-merchant-v2="m84-install-ios"');
    expect(iosHtml).toContain("Safari");
    expect(iosHtml).not.toContain('data-merchant-v2="install-native-button"');
  });

  test("M85 offline/reconnecting and M89 update banners are distinct and non-intrusive", () => {
    expect(
      renderToStaticMarkup(
        <PlatformStatusBannerV2
          locale="en"
          online
          updateAvailable={false}
          reconnected={false}
          onOpenUpdate={() => {}}
          onDeferUpdate={() => {}}
          onDismissReconnected={() => {}}
        />,
      ),
    ).toBe("");

    const offlineHtml = renderToStaticMarkup(
      <PlatformStatusBannerV2
        locale="ar"
        online={false}
        updateAvailable
        reconnected={false}
        onOpenUpdate={() => {}}
        onDeferUpdate={() => {}}
        onDismissReconnected={() => {}}
      />,
    );
    expect(offlineHtml).toContain('data-merchant-v2="m85-offline-banner"');
    expect(offlineHtml).not.toContain("m89-update-banner");

    const updateHtml = renderToStaticMarkup(
      <PlatformStatusBannerV2
        locale="en"
        online
        updateAvailable
        reconnected={false}
        onOpenUpdate={() => {}}
        onDeferUpdate={() => {}}
        onDismissReconnected={() => {}}
      />,
    );
    expect(updateHtml).toContain('data-merchant-v2="m89-update-banner"');
    expect(updateHtml).toContain('data-merchant-v2="m89-reopen-trigger"');
    expect(updateHtml).toContain('data-merchant-v2="m89-defer-update"');
  });

  test("M86 ResumeShieldV2 hides private data and disables retry while offline", () => {
    const checkingHtml = renderToStaticMarkup(
      <ResumeShieldV2 locale="ar" state="checking" online onRetry={() => {}} />,
    );
    expect(checkingHtml).toContain('data-merchant-v2="m86-resume-checking"');
    expect(checkingHtml).not.toContain('data-merchant-v2="m86-retry-access"');

    const offlineHtml = renderToStaticMarkup(
      <ResumeShieldV2 locale="en" state="offline" online={false} onRetry={() => {}} />,
    );
    expect(offlineHtml).toContain('data-merchant-v2="m86-resume-offline"');
    expect(offlineHtml).toContain("disabled");

    const unverifiedHtml = renderToStaticMarkup(
      <ResumeShieldV2 locale="en" state="unverified" online onRetry={() => {}} />,
    );
    expect(unverifiedHtml).toContain('data-merchant-v2="m86-resume-unverified"');
    expect(unverifiedHtml).not.toContain("disabled");
  });

  test("M89 SafeUpdateSheetV2 renders confirmation controls without window.confirm", () => {
    const html = renderToStaticMarkup(
      <SafeUpdateSheetV2 locale="en" open={false} onClose={() => {}} onConfirmReload={() => {}} />,
    );
    expect(html).toContain('data-merchant-v2="m89-update-sheet"');
    expect(html).toContain('data-merchant-v2="m89-confirm-reopen"');
    expect(html).toContain('data-merchant-v2="m89-cancel-reopen"');
  });

  test("M87/M88/M90 recovery registry and shared states stay declarative with zero auto-retry", () => {
    expect(MERCHANT_RECOVERY_CONTRACTS.length).toBeGreaterThanOrEqual(8);
    for (const entry of MERCHANT_RECOVERY_CONTRACTS) {
      expect(entry.safeAutoRetry).toBe(false);
      expect(entry.persistsSensitiveDraftInStorage).toBe(false);
    }
    expect(SHARED_UI_STATES).toContain("empty");
    expect(SHARED_UI_STATES).toContain("no_search_results");
    expect(SHARED_UI_STATES).toContain("failed_read");
    expect(SHARED_UI_STATES).toContain("unauthorized");
    expect(SHARED_UI_STATES).toContain("suspended_read_only");
    expect(SHARED_UI_STATES).toContain("unknown_outcome");

    expect(renderToStaticMarkup(<MerchantLoadingState label="Loading" rows={2} />)).toContain('role="status"');
    expect(renderToStaticMarkup(<MerchantEmptyState title="Empty" />)).toContain("Empty");
    expect(renderToStaticMarkup(<MerchantErrorState message="Failed" retryLabel="Retry" onRetry={() => {}} />)).toContain("Failed");
    expect(renderToStaticMarkup(<MerchantAccessState title="Restricted" description="No access" />)).toContain('role="alert"');
  });

  test("MerchantPlatform avoids window.alert/window.confirm and preserves security invariants", () => {
    const source = readFileSync("src/ui/merchant-platform.tsx", "utf8");
    expect(source).not.toContain("window.alert");
    expect(source).not.toContain("window.confirm");
    expect(source).toContain("checkMerchantResume");
    expect(source).toContain("redactMerchantTabDrafts");
    expect(source).toContain("data-merchant-resume-hold");
    expect(source).toContain("view.inert = next !== \"ready\"");
    expect(source).toContain("initialCsrf !== readCookie(CSRF_COOKIE)");
    expect(source).toContain("setUpdateSheetOpen(false)");
  });

  test("platform layer imports no server modules, DB, service worker, or offline mutation queue", () => {
    const files = [
      "src/ui/merchant-v2/platform/install-panel-v2.tsx",
      "src/ui/merchant-v2/platform/platform-status-banner-v2.tsx",
      "src/ui/merchant-v2/platform/resume-shield-v2.tsx",
      "src/ui/merchant-v2/platform/safe-update-sheet-v2.tsx",
      "src/ui/merchant-v2/platform/recovery-contracts.ts",
      "src/ui/merchant-v2/platform/index.ts",
    ];
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content, file).not.toMatch(/from\s+["']@\/(db|modules|channels|agents)\//);
      expect(content, file).not.toMatch(/serviceWorker\.register|BackgroundSync|indexedDB/i);
      expect(content, file).not.toMatch(/fonts\.googleapis\.com|cdn\.tailwindcss\.com/);
    }
  });
});
