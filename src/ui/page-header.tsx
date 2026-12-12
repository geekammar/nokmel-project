import Link from "next/link";
import { BrandMark } from "./brand-mark";
import { LocaleSwitchLink } from "./locale-switch-link";
import { LogoutButton } from "./logout-button";

export function PageHeader({
  locale,
  path,
  copy,
  errors,
  csrf,
  isAdmin,
  localeHref,
}: {
  locale: "ar" | "en";
  path: string;
  copy: {
    brand: string;
    language: string;
    signOut: string;
    adminConsole: string;
    merchantHome: string;
  };
  errors?: Record<string, string>;
  csrf?: string;
  isAdmin?: boolean;
  localeHref?: string;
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
          <Link className="text-link" href={`/${locale}/app`}>
            {copy.merchantHome}
          </Link>
          <LogoutButton
            locale={locale}
            csrf={csrf}
            label={copy.signOut}
            errors={errors ?? { internal: copy.signOut }}
          />
        </>
      ) : null}
      <LocaleSwitchLink href={localeHref ?? `/${other}${path}`} lang={other} label={copy.language} />
    </>
  );
  return (
    <header className="topbar page-topbar">
      <Link className="brand brand-lockup" href={`/${locale}`}>
        <BrandMark />
        <span className="brand-wordmark">{copy.brand}</span>
      </Link>
      <nav className={`top-actions${csrf ? " desktop-account-actions" : ""}`} aria-label={locale === "ar" ? "الحساب" : "Account"}>
        {accountActions}
      </nav>
      {csrf ? (
        <details className="mobile-account-menu">
          <summary>{locale === "ar" ? "الحساب" : "Account"}</summary>
          <div className="mobile-account-actions">{accountActions}</div>
        </details>
      ) : null}
    </header>
  );
}
