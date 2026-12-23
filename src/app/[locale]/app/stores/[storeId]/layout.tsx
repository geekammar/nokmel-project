import "./store-header.css";
import "./merchant-mobile.css";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { isMerchantWriter } from "@/modules/identity";
import { conversationsEnabled } from "@/modules/conversations";
import { isStoreRouteUnavailable } from "../../../_lib/store-route-unavailable";
import { getStoreSettings, listStoresForMerchant } from "@/modules/stores";
import { CSRF_COOKIE } from "@/shared/cookies";
import { WorkspaceDrafts } from "@/ui/workspace-drafts";
import { RouteFocus } from "@/ui/route-focus";
import { StoreHeader } from "@/ui/store-header";
import { StoreNav } from "@/ui/store-nav";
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
  let storeName: string | null = null;
  let storeStatus: "draft" | "active" | "suspended" | null = null;
  let stores: Awaited<ReturnType<typeof listStoresForMerchant>> = [];
  if (principal) {
    try {
      const result = await getStoreSettings(database(), principal, storeId);
      storeName = locale === "ar"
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
    <div className="store-shell">
      <RouteFocus />
      <a className="skip-link" href="#store-main">
        {copy.header.skipToContent}
      </a>
      <StoreHeader
        locale={locale}
        storeId={storeId}
        storeName={storeName}
        storeStatus={storeStatus}
        stores={stores}
        csrf={csrf}
        copy={identity.common}
        labels={catalog.labels.storeStatus}
        errors={identity.errors}
        isAdmin={principal?.isPlatformAdmin ?? false}
        backToStores={copy.header.backToStores}
        accountLabel={copy.header.account}
        switchStoreLabel={copy.header.switchStore}
      />
      <div className="store-body">
        <StoreNav
          locale={locale}
          storeId={storeId}
          copy={copy}
          showConversations={conversationsEnabled(storeId)}
        />
        <main id="store-main" className="store-main" tabIndex={-1}>
          {viewer ? <p className="form-notice" role="status">{identity.app.viewerNotice}</p> : null}
          <WorkspaceDrafts key={`${principal?.userId ?? "guest"}:${storeId}`}>{children}</WorkspaceDrafts>
        </main>
      </div>
    </div>
  );
}
