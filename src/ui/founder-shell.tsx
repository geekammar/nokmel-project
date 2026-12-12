import "./founder-shell.css";
import Link from "next/link";
import type { ReactNode } from "react";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { identityCopy } from "@/i18n/identity";
import type { Locale } from "@/i18n/locale";
import { BrandMark } from "./brand-mark";
import { FounderNav } from "./founder-nav";
import { RouteFocus } from "./route-focus";

/**
 * Per-page Founder Workspace shell.
 * Keeps per-page authorization guards intact, exposes exactly one <header>,
 * primary <nav>, and <main id="founder-main"> landmark, and never links to
 * the merchant workspace or caches private data across users.
 */
export function FounderShell({
  locale,
  csrf,
  children,
}: {
  locale: Locale;
  csrf?: string;
  children: ReactNode;
}) {
  const identity = identityCopy[locale];
  const founder = founderConsoleCopy[locale];

  return (
    <div className="founder-workspace founder-shell">
      <RouteFocus />
      <a className="skip-link" href="#founder-main">
        {founder.shell.skipToContent}
      </a>
      <header className="founder-header">
        <Link className="founder-header-brand" href={`/${locale}/admin`}>
          <BrandMark className="founder-header-mark" />
          <span className="brand-wordmark founder-header-wordmark">{identity.common.brand}</span>
          <span className="founder-header-tag">{founder.shell.workspace}</span>
        </Link>
      </header>
      <div className="founder-body">
        <FounderNav
          locale={locale}
          csrf={csrf}
          errors={identity.errors}
          copy={founder.shell}
        />
        <main id="founder-main" className="founder-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
