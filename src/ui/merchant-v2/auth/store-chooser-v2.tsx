"use client";

import { useRef, useState } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import { merchantV2AuthCopy } from "@/i18n/merchant-v2-auth";
import { postJson } from "../../api";
import { errorMessage } from "../../error-message";
import { useMerchantOnline } from "../../merchant-online";
import { MerchantInstallAction } from "../../merchant-platform";
import { redactMerchantTabDrafts } from "../../merchant-tab-privacy";
import { MerchantButton, MerchantLinkButton } from "../components/button";
import { MerchantCard } from "../components/card";
import { MerchantIcon } from "../components/icons";
import { MerchantNotice, MerchantStatusBadge, type StatusTone } from "../components/status-indicator";
import { resolveStoreDisplayName } from "./helpers";
import styles from "./auth.module.css";

export type ChooserStore = {
  id: string;
  name: string;
  nameAr: string;
  nameEn: string;
  status: "draft" | "active" | "suspended";
  role: "owner" | "member" | "viewer";
  href: string;
};

function storeStatusTone(status: ChooserStore["status"]): StatusTone {
  if (status === "active") return "success";
  if (status === "suspended") return "error";
  return "warning";
}

export function StoreChooserV2({
  locale,
  destination,
  userEmail,
  csrf,
  isAdmin,
  stores,
  showInstallAction,
  copy,
  labels,
  errors,
  openLabel,
}: {
  locale: "ar" | "en";
  destination?: "orders" | "conversations";
  userEmail: string;
  csrf: string;
  isAdmin: boolean;
  stores: ChooserStore[];
  showInstallAction: boolean;
  copy: IdentityCopy["app"];
  labels: IdentityCopy["labels"];
  errors: IdentityCopy["errors"];
  openLabel: string;
}) {
  const v2 = merchantV2AuthCopy[locale].chooser;
  const online = useMerchantOnline();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function handleSignOut() {
    if (busyRef.current) return;
    if (!online) {
      setSignOutError(v2.offlineNotice);
      return;
    }
    busyRef.current = true;
    setSigningOut(true);
    setSignOutError(null);
    try {
      await postJson("/api/auth/logout", {}, { csrf });
      redactMerchantTabDrafts();
      window.location.replace(`/${locale}/login`);
    } catch (caught) {
      setSignOutError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setSigningOut(false);
      busyRef.current = false;
    }
  }

  const heading = destination === "orders"
    ? v2.shortcutOrdersTitle
    : destination === "conversations"
      ? v2.shortcutConversationsTitle
      : copy.title;
  const subtitle = destination ? v2.shortcutDescription : copy.description;

  return (
    <div
      className={styles.form}
      data-merchant-v2={stores.length === 0 ? "m07-no-access" : "m06-store-chooser"}
    >
      <div className={styles.intro}>
        <h1 className={styles.title}>{heading}</h1>
        <p className={styles.description}>{subtitle}</p>
      </div>

      <section className={styles.chooserMeta} aria-label={v2.accountActions}>
        <div className={styles.chooserEmailWrap}>
          <span className={styles.chooserEmailLabel}>{v2.emailLabel}</span>
          <p className={styles.chooserEmail} dir="ltr">
            {userEmail}
          </p>
        </div>
        <div className={styles.chooserActions}>
          {isAdmin ? (
            <MerchantLinkButton
              href={`/${locale}/admin`}
              variant="ghost"
              compact
              data-merchant-v2="chooser-admin-link"
            >
              <MerchantIcon name="admin" size={16} />
              <span>{locale === "ar" ? "لوحة المنصة" : "Admin console"}</span>
            </MerchantLinkButton>
          ) : null}
          <MerchantButton
            type="button"
            variant="secondary"
            compact
            loading={signingOut}
            disabled={signingOut || !online}
            onClick={() => void handleSignOut()}
            data-merchant-v2="chooser-sign-out"
          >
            <MerchantIcon name="signOut" size={16} />
            <span>{signingOut ? v2.signingOut : locale === "ar" ? "تسجيل الخروج" : "Sign out"}</span>
          </MerchantButton>
        </div>
      </section>

      {signOutError ? (
        <p className={`form-error ${styles.errorBox}`} role="alert">
          {signOutError}
        </p>
      ) : null}

      {stores.length === 0 ? (
        <MerchantCard data-merchant-v2="m07-empty-card">
          <div className={styles.stateHero}>
            <span className={styles.stateIconCircle} aria-hidden="true">
              <MerchantIcon name="lock" size={24} />
            </span>
            <h2 className={styles.stateTitle}>{v2.noAccessTitle}</h2>
            <p className={styles.stateBody}>{v2.noAccessBody}</p>
          </div>
          <MerchantNotice tone="info" icon="info" role="status">
            {v2.noAccessHint}
          </MerchantNotice>
          <div className={styles.actionsStack}>
            <MerchantButton
              type="button"
              variant="primary"
              fullWidth
              loading={signingOut}
              disabled={signingOut || !online}
              onClick={() => void handleSignOut()}
              data-merchant-v2="m07-sign-out"
            >
              <MerchantIcon name="signOut" size={18} />
              <span>{signingOut ? v2.signingOut : v2.noAccessSignInOther}</span>
            </MerchantButton>
          </div>
        </MerchantCard>
      ) : (
        <>
          <ul className={styles.storeList} data-merchant-v2="m06-store-list">
            {stores.map((store) => (
              <li key={store.id}>
                <MerchantCard data-merchant-v2="m06-store-card">
                  <div className={styles.storeCardInner}>
                    <div className={styles.storeHeader}>
                      <h2 className={styles.storeTitle} dir="auto">
                        {resolveStoreDisplayName(store, locale)}
                      </h2>
                      <div className={styles.storeBadges}>
                        <MerchantStatusBadge tone={storeStatusTone(store.status)}>
                          {labels.storeStatus[store.status]}
                        </MerchantStatusBadge>
                        {store.status === "suspended" ? (
                          <MerchantStatusBadge tone="warning" icon="lock">
                            {copy.readOnly}
                          </MerchantStatusBadge>
                        ) : null}
                      </div>
                    </div>
                    <p className={styles.storeRole}>
                      {copy.role}: {labels.role[store.role]}
                    </p>
                    <MerchantLinkButton
                      href={store.href}
                      variant="primary"
                      fullWidth
                      data-merchant-v2="m06-open-store"
                    >
                      <span>{openLabel}</span>
                      <span className={styles.chevronFlip} aria-hidden="true">
                        <MerchantIcon name="chevronEnd" size={16} />
                      </span>
                    </MerchantLinkButton>
                  </div>
                </MerchantCard>
              </li>
            ))}
          </ul>

          <p className={styles.note}>{v2.singleStoreHint}</p>

          {showInstallAction ? (
            <div className={styles.installWrap} data-merchant-v2="m06-install">
              <MerchantInstallAction locale={locale} />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
