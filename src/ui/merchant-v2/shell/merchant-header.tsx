"use client";

import Link from "next/link";
import { useState } from "react";
import { MerchantBottomSheet } from "../components/bottom-sheet";
import { MerchantIcon } from "../components/icons";
import { MerchantList, MerchantListRow } from "../components/list-row";
import { MerchantStatusBadge } from "../components/status-indicator";
import { AccountPreferencesPanel } from "./account-preferences-panel";
import styles from "./merchant-shell.module.css";

export type MerchantSwitcherStore = {
  id: string;
  name: string;
  nameAr: string;
  nameEn: string;
  status: "draft" | "active" | "suspended";
};

function storeTone(status: "draft" | "active" | "suspended") {
  if (status === "active") return "success" as const;
  if (status === "suspended") return "error" as const;
  return "warning" as const;
}

export function MerchantHeader({
  locale,
  storeId,
  storeName,
  storeStatus,
  stores,
  userEmail,
  csrf,
  brand,
  labels,
  errors,
  isAdmin,
  backToStores,
  accountLabel,
  switchStoreLabel,
  closeLabel,
}: {
  locale: "ar" | "en";
  storeId: string;
  storeName: string | null;
  storeStatus: "draft" | "active" | "suspended" | null;
  stores: MerchantSwitcherStore[];
  userEmail: string | null;
  csrf: string | null;
  brand: string;
  labels: Record<"draft" | "active" | "suspended", string>;
  errors: Record<string, string>;
  isAdmin: boolean;
  backToStores: string;
  accountLabel: string;
  switchStoreLabel: string;
  closeLabel: string;
}) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // Single-store Starter merchants never see the store switcher.
  const canSwitchStore = storeName !== null && stores.length > 1;
  const accountSheetTitle = locale === "ar" ? "الحساب والتفضيلات" : "Account & preferences";

  return (
    <>
      <header className={styles.header} data-merchant-v2="header">
        <div className={styles.headerIdentity}>
          <Link
            href={`/${locale}/app`}
            className={styles.brandLink}
            aria-label={brand}
            data-merchant-v2="brand-link"
          >
            <span className={styles.markTile} aria-hidden="true">
              <img
                data-mv2-mark-light=""
                src="/nokmel-mark-light-surface.svg"
                alt=""
              />
              <img
                data-mv2-mark-dark=""
                src="/nokmel-mark-dark-surface.svg"
                alt=""
              />
            </span>
            <span className={styles.wordmark} data-merchant-v2="wordmark">
              {brand}
            </span>
          </Link>

          <p className={styles.storeContext} data-merchant-v2="header-context">
            {storeName !== null && storeStatus !== null ? (
              <>
                <span className={styles.storeDivider} aria-hidden="true">
                  /
                </span>
                <span className={styles.storeName} dir="auto" title={storeName} data-merchant-v2="store-name">
                  {storeName}
                </span>
              </>
            ) : (
              <Link className={styles.backLink} href={`/${locale}/app`}>
                {backToStores}
              </Link>
            )}
          </p>
        </div>

        <div className={styles.headerActions}>
          {canSwitchStore ? (
            <button
              type="button"
              className={styles.switcherTrigger}
              aria-label={switchStoreLabel}
              aria-expanded={switcherOpen}
              data-merchant-v2="store-switcher-trigger"
              onClick={() => {
                setAccountOpen(false);
                setSwitcherOpen(true);
              }}
            >
              <MerchantIcon name="switchStore" size={18} />
              <span className={styles.switcherText}>{switchStoreLabel}</span>
            </button>
          ) : null}

          <button
            type="button"
            className={styles.iconTrigger}
            aria-label={accountLabel}
            aria-expanded={accountOpen}
            data-merchant-v2="account-trigger"
            onClick={() => {
              setSwitcherOpen(false);
              setAccountOpen(true);
            }}
          >
            <MerchantIcon name="user" size={20} />
          </button>
        </div>
      </header>

      {canSwitchStore ? (
        <MerchantBottomSheet
          open={switcherOpen}
          onClose={() => setSwitcherOpen(false)}
          title={switchStoreLabel}
          closeLabel={closeLabel}
        >
          <MerchantList ariaLabel={switchStoreLabel}>
            <MerchantListRow
              href={`/${locale}/app`}
              title={backToStores}
              leading={<MerchantIcon name="myStore" size={18} />}
              leadingTone="neutral"
              dataTestAttr="switcher-all-stores"
            />
            {stores.map((store) => {
              const displayName = (locale === "ar" ? store.nameAr : store.nameEn) || store.name;
              const isCurrent = store.id === storeId;
              return (
                <MerchantListRow
                  key={store.id}
                  href={`/${locale}/app/stores/${store.id}`}
                  ariaCurrent={isCurrent ? "page" : undefined}
                  title={<span dir="auto">{displayName}</span>}
                  trailing={
                    <MerchantStatusBadge tone={storeTone(store.status)}>
                      {labels[store.status]}
                    </MerchantStatusBadge>
                  }
                  showChevron={false}
                  dataTestAttr={`switcher-store-${store.id}`}
                />
              );
            })}
          </MerchantList>
        </MerchantBottomSheet>
      ) : null}

      <MerchantBottomSheet
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        title={accountSheetTitle}
        closeLabel={closeLabel}
      >
        <AccountPreferencesPanel
          locale={locale}
          userEmail={userEmail}
          storeName={storeName}
          canSwitchStore={canSwitchStore}
          isAdmin={isAdmin}
          csrf={csrf}
          errors={errors}
          onNavigate={() => setAccountOpen(false)}
        />
      </MerchantBottomSheet>
    </>
  );
}
