import { existsSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test } from "vitest";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import {
  clearAllUncertainOperations,
  clearUncertainOperation,
  getUncertainDomainsKey,
  hasUncertainOperation,
  setUncertainOperation,
} from "@/ui/api";
import {
  MERCHANT_RECOVERY_OPERATION_MATRIX,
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

describe("Merchant V2 platform (M83–M90) SSR, guards & contracts", () => {
  beforeEach(() => {
    clearAllUncertainOperations();
  });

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

  test("M89 SafeUpdateSheetV2 separates offline, pending, uncertain recovery, and unsaved draft states", () => {
    const normalHtml = renderToStaticMarkup(
      <SafeUpdateSheetV2
        locale="en"
        open={false}
        online
        resumeReady
        scope="store-a"
        onClose={() => {}}
        onConfirmReload={() => {}}
      />,
    );
    expect(normalHtml).toContain('data-merchant-v2="m89-update-sheet"');
    expect(normalHtml).toContain('data-merchant-v2="m89-unsaved-warning"');
    expect(normalHtml).not.toContain('data-merchant-v2="m89-offline-warning"');

    const offlineHtml = renderToStaticMarkup(
      <SafeUpdateSheetV2
        locale="ar"
        open={false}
        online={false}
        resumeReady
        scope="store-a"
        onClose={() => {}}
        onConfirmReload={() => {}}
      />,
    );
    expect(offlineHtml).toContain('data-merchant-v2="m89-offline-warning"');
    expect(offlineHtml).toContain("disabled");

    // Store-scoped uncertain holds do NOT leak to other stores
    setUncertainOperation({ id: "op-1", scope: "store-a", domain: "payment_review" });
    expect(hasUncertainOperation("store-a")).toBe(true);
    expect(hasUncertainOperation("store-b")).toBe(false);
    expect(getUncertainDomainsKey("store-a")).toBe("payment_review");
    expect(getUncertainDomainsKey("store-b")).toBe("");
    clearUncertainOperation("op-1");
    expect(hasUncertainOperation("store-a")).toBe(false);
  });

  test("M87/M88/M90 documentation-only recovery matrix matches real repo files and contracts", () => {
    expect(MERCHANT_RECOVERY_OPERATION_MATRIX.length).toBeGreaterThanOrEqual(20);
    const byId = new Map(MERCHANT_RECOVERY_OPERATION_MATRIX.map((entry) => [entry.id, entry]));

    // Explicitly separated Telegram contracts
    expect(byId.get("store_bot_disconnect")?.idempotencyMechanism).toBe("none");
    expect(byId.get("store_bot_disconnect")?.reuseSameOperationKey).toBe("not_applicable");
    expect(byId.get("notification_event_recover")?.idempotencyMechanism).toBe("operationKey");
    expect(byId.get("notification_event_recover")?.reuseSameOperationKey).toBe(true);

    // Media upload has no dedicated status read endpoint
    expect(byId.get("media_upload")?.statusReadOrReceipt).toBeNull();

    // Concurrency control separated from idempotency (corrected in 08B F-003)
    expect(byId.get("order_command")?.idempotencyMechanism).toBe("operationKey");
    expect(byId.get("order_command")?.concurrencyControl).toBe("expectedVersion");
    expect(byId.get("settings_storefront_save")?.idempotencyMechanism).toBe("operationKey");
    expect(byId.get("settings_storefront_save")?.concurrencyControl).toBe("expectedRevision");

    // Verify every cited component path exists in repository
    for (const entry of MERCHANT_RECOVERY_OPERATION_MATRIX) {
      for (const rawPath of entry.componentPath.split(";")) {
        const clean = rawPath.trim();
        expect(existsSync(clean), `${entry.id} missing ${clean}`).toBe(true);
      }
    }

    expect(SHARED_UI_STATES).toHaveLength(13);
    expect(renderToStaticMarkup(<MerchantLoadingState label="Loading" rows={2} />)).toContain('role="status"');
    expect(renderToStaticMarkup(<MerchantEmptyState title="Empty" />)).toContain("Empty");
    expect(renderToStaticMarkup(<MerchantErrorState message="Failed" retryLabel="Retry" onRetry={() => {}} />)).toContain("Failed");
    expect(renderToStaticMarkup(<MerchantAccessState title="Restricted" description="No access" />)).toContain('role="alert"');
  });

  test("MerchantPlatform avoids window.alert/window.confirm and preserves security & revision invariants", () => {
    const source = readFileSync("src/ui/merchant-platform.tsx", "utf8");
    expect(source).not.toContain("window.alert");
    expect(source).not.toContain("window.confirm");
    expect(source).toContain("checkMerchantResume");
    expect(source).toContain("redactMerchantTabDrafts");
    expect(source).toContain("clearAllUncertainOperations");
    expect(source).toContain("hasUncertainOperation");
    expect(source).toContain("navigator.onLine === false");
    expect(source).toContain('status: "unknown"');
    expect(source).toContain("data-merchant-resume-hold");
    expect(source).toContain('view.inert = next !== "ready"');
    expect(source).toContain("initialCsrf !== readCookie(CSRF_COOKIE)");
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
