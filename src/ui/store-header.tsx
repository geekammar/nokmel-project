import Link from "next/link";
import { StoreLocaleSwitch } from "./store-locale-switch";
import { AppearanceSettings } from "./appearance-settings";
import { MerchantInstallAction } from "./merchant-platform";
import { LogoutButton } from "./logout-button";
import { StoreHeaderMenuBehavior } from "./store-header-menu-behavior";

type StoreSwitcherItem = {
  id: string;
  name: string;
  nameAr: string;
  nameEn: string;
  status: "draft" | "active" | "suspended";
};

export function StoreHeader({
  locale,
  storeId,
  storeName,
  storeStatus,
  stores,
  csrf,
  copy,
  labels,
  errors,
  isAdmin,
  backToStores,
  accountLabel,
  switchStoreLabel,
}: {
  locale: "ar" | "en";
  storeId: string;
  storeName: string | null;
  storeStatus: "draft" | "active" | "suspended" | null;
  stores: StoreSwitcherItem[];
  csrf: string | null;
  copy: {
    brand: string;
    language: string;
    signOut: string;
    adminConsole: string;
  };
  labels: Record<"draft" | "active" | "suspended", string>;
  errors: Record<string, string>;
  isAdmin: boolean;
  backToStores: string;
  accountLabel: string;
  switchStoreLabel: string;
}) {
  const canSwitchStore = storeName !== null && stores.length > 1;
  const other = locale === "ar" ? "en" : "ar";
  const accountActions = (
    <>
      {csrf ? (
        <>
          {isAdmin ? (
            <Link className="text-link" href={`/${locale}/admin`}>
              {copy.adminConsole}
            </Link>
          ) : null}
          <LogoutButton
            locale={locale}
            csrf={csrf}
            label={copy.signOut}
            errors={errors ?? { internal: copy.signOut }}
          />
        </>
      ) : null}
      {csrf ? <AppearanceSettings locale={locale} /> : null}
      {csrf ? <MerchantInstallAction locale={locale} /> : null}
      <StoreLocaleSwitch lang={other} label={copy.language} />
    </>
  );
  return (
    <header className={canSwitchStore ? "store-header" : "store-header store-header-single"}>
      <StoreHeaderMenuBehavior />
      <Link className="store-header-brand" href={`/${locale}/app`} aria-label={copy.brand}>
        <span className="store-header-mark" aria-hidden="true">
          <img
            className="store-header-mark-light"
            src="/nokmel-mark-light-surface.svg"
            alt=""
          />
          <img
            className="store-header-mark-dark"
            src="/nokmel-mark-dark-surface.svg"
            alt=""
          />
        </span>
        <span className="store-header-wordmark">{copy.brand}</span>
      </Link>
      <p className="store-header-context">
        {storeName !== null && storeStatus !== null ? (
          <span className="store-header-name" dir="auto" title={storeName}>
            {storeName}
          </span>
        ) : <Link className="store-header-back" href={`/${locale}/app`}>{backToStores}</Link>}
      </p>
      {canSwitchStore ? (
        <details className="store-switcher">
          <summary aria-label={switchStoreLabel} title={switchStoreLabel}><span className="store-switcher-label">{switchStoreLabel}</span><span className="store-switcher-chevron" aria-hidden="true" /></summary>
          <nav className="store-switcher-list" aria-label={switchStoreLabel}>
            <Link className="store-switcher-back" href={`/${locale}/app`}>{backToStores}</Link>
            {stores.map((store) => (
              <Link
                key={store.id}
                href={`/${locale}/app/stores/${store.id}`}
                aria-current={store.id === storeId ? "page" : undefined}
              >
                <span dir="auto">{(locale === "ar" ? store.nameAr : store.nameEn) || store.name}</span>
                <span className={`badge badge-${store.status}`}>{labels[store.status]}</span>
              </Link>
            ))}
          </nav>
        </details>
      ) : null}
      <details className="store-account-menu">
        <summary>{accountLabel}</summary>
        <div className="store-account-actions">{accountActions}</div>
      </details>
    </header>
  );
}
