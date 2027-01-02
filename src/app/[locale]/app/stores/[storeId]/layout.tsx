import { RestoreAppearance } from "@/ui/merchant-v2/shell/restore-appearance";
import "@/ui/merchant-v2/tokens.css";
import "./merchant-mobile.css";
import { matchStorefrontPreset } from "@/ui/merchant-v2/settings/storefront-presets";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { merchantReadCopy } from "@/i18n/merchant-read";
import { isMerchantWriter } from "@/modules/identity";
import { conversationsEnabled } from "@/modules/conversations";
import { isStoreRouteUnavailable } from "../../../_lib/store-route-unavailable";
import { getStoreSettings, listStoresForMerchant } from "@/modules/stores";
import { CSRF_COOKIE } from "@/shared/cookies";
import { MerchantShell } from "@/ui/merchant-v2";
import { optionalPageSession } from "../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function StoreWorkspaceLayout({
  children,
  params,
}: LayoutProps<"/[locale]/app/stores/[storeId]">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();

  // The shell never redirects: pages own login destinations so deep links keep
  // their return path. Without a session the header simply shows no store data.
  const principal = await optionalPageSession();

  let viewer = false;
  let courses = false;
  let storeName: string | null = null;
  let storeStatus: "draft" | "active" | "suspended" | null = null;
  let stores: Awaited<ReturnType<typeof listStoresForMerchant>> = [];
  if (principal) {
    try {
      const result = await getStoreSettings(database(), principal, storeId);
      courses = matchStorefrontPreset(result.settings.storefrontLabelOverrides) === "courses";
      storeName =
        locale === "ar"
          ? result.settings.nameAr || result.settings.name
          : result.settings.nameEn || result.settings.name;
      storeStatus = result.access.storeStatus;
      viewer = !isMerchantWriter(result.access.role);
      stores = await listStoresForMerchant(database(), principal);
    } catch (error) {
      if (isStoreRouteUnavailable(error)) {
        notFound();
      }
      throw error;
    }
  }

  const jar = await cookies();
  const csrf = jar.get(CSRF_COOKIE)?.value ?? null;
  const copy = dashboardCopy[locale];
  const identity = identityCopy[locale];
  const catalog = catalogCopy[locale];

  return (
    <MerchantShell
      locale={locale}
      storeId={storeId}
      storeName={storeName}
      storeStatus={storeStatus}
      stores={stores}
      userEmail={principal?.email ?? null}
      principalKey={`${principal?.userId ?? "guest"}:${storeId}`}
      csrf={csrf}
      brand={identity.common.brand}
      storeStatusLabels={catalog.labels.storeStatus}
      errors={identity.errors}
      isAdmin={principal?.isPlatformAdmin ?? false}
      viewerNotice={viewer ? identity.app.viewerNotice : null}
      skipToContentLabel={copy.header.skipToContent}
      backToStoresLabel={copy.header.backToStores}
      accountLabel={copy.header.account}
      switchStoreLabel={copy.header.switchStore}
      closeLabel={locale === "ar" ? "إغلاق" : "Close"}
      navLabels={courses ? { ...copy.nav, products: locale === "ar" ? "الدورات" : "Courses" } : copy.nav}
      navLoadingLabel={merchantReadCopy[locale].loading}
      showConversations={conversationsEnabled(storeId)}
    >
      <RestoreAppearance />
      {children}
    </MerchantShell>
  );
}
