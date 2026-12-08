import Link from "next/link";
import { StoreLocaleSwitch } from "./store-locale-switch";
import { AppearanceSettings } from "./appearance-settings";
import { LogoutButton } from "./logout-button";

export function StoreHeader({
  locale,
  storeName,
  storeStatus,
  csrf,
  copy,
  labels,
  errors,
  isAdmin,
  backToStores,
  accountLabel,
}: {
  locale: "ar" | "en";
  storeName: string | null;
  storeStatus: "draft" | "active" | "suspended" | null;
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
}) {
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
      <StoreLocaleSwitch lang={other} label={copy.language} />
    </>
  );
  return (
    <header className="store-header">
      <Link className="store-header-brand" href={`/${locale}/app`}>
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
        <Link className="store-header-back" href={`/${locale}/app`}>
          {backToStores}
        </Link>
        {storeName !== null && storeStatus !== null ? (
          <>
            <span aria-hidden="true">/</span>
            <span className="store-header-name" dir="auto">
              {storeName}
            </span>
            <span className={`badge badge-${storeStatus}`}>{labels[storeStatus]}</span>
          </>
        ) : null}
      </p>
      <details className="store-account-menu">
        <summary>{accountLabel}</summary>
        <div className="store-account-actions">{accountActions}</div>
      </details>
    </header>
  );
}
