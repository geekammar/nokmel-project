import type { ReactNode } from "react";
import { RouteFocus } from "../../route-focus";
import { WorkspaceDrafts } from "../../workspace-drafts";
import { MerchantNotice } from "../components/status-indicator";
import { MerchantBottomNav } from "./merchant-bottom-nav";
import { MerchantHeader, type MerchantSwitcherStore } from "./merchant-header";
import styles from "./merchant-shell.module.css";

export function MerchantShell({
  locale,
  storeId,
  storeName,
  storeStatus,
  stores,
  userEmail,
  principalKey,
  csrf,
  brand,
  storeStatusLabels,
  errors,
  isAdmin,
  viewerNotice,
  skipToContentLabel,
  backToStoresLabel,
  accountLabel,
  switchStoreLabel,
  closeLabel,
  navLabels,
  navLoadingLabel,
  showConversations,
  children,
}: {
  locale: "ar" | "en";
  storeId: string;
  storeName: string | null;
  storeStatus: "draft" | "active" | "suspended" | null;
  stores: MerchantSwitcherStore[];
  userEmail: string | null;
  principalKey: string;
  csrf: string | null;
  brand: string;
  storeStatusLabels: Record<"draft" | "active" | "suspended", string>;
  errors: Record<string, string>;
  isAdmin: boolean;
  viewerNotice: string | null;
  skipToContentLabel: string;
  backToStoresLabel: string;
  accountLabel: string;
  switchStoreLabel: string;
  closeLabel: string;
  navLabels: {
    label: string;
    home: string;
    orders: string;
    conversations: string;
    products: string;
    myStore: string;
  };
  navLoadingLabel: string;
  showConversations: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`store-shell ${styles.shell}`}
      data-merchant-v2-scope=""
      data-merchant-v2="shell"
    >
      <RouteFocus />
      <a className={styles.skipLink} href="#store-main">
        {skipToContentLabel}
      </a>
      <MerchantHeader
        locale={locale}
        storeId={storeId}
        storeName={storeName}
        storeStatus={storeStatus}
        stores={stores}
        userEmail={userEmail}
        csrf={csrf}
        brand={brand}
        labels={storeStatusLabels}
        errors={errors}
        isAdmin={isAdmin}
        backToStores={backToStoresLabel}
        accountLabel={accountLabel}
        switchStoreLabel={switchStoreLabel}
        closeLabel={closeLabel}
      />
      <div className={styles.body} data-merchant-v2="body">
        <MerchantBottomNav
          locale={locale}
          storeId={storeId}
          labels={navLabels}
          loadingLabel={navLoadingLabel}
          showConversations={showConversations}
        />
        <main id="store-main" className={`store-main ${styles.main}`} tabIndex={-1}>
          {viewerNotice ? (
            <MerchantNotice tone="info" icon="lock" role="status" className={styles.viewerBanner}>
              {viewerNotice}
            </MerchantNotice>
          ) : null}
          <WorkspaceDrafts key={principalKey}>{children}</WorkspaceDrafts>
        </main>
      </div>
    </div>
  );
}
