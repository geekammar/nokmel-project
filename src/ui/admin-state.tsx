"use client";

import { usePathname } from "next/navigation";
import { identityCopy } from "@/i18n/identity";
import { BrandMark } from "./brand-mark";

function useAdminLocale() {
  return usePathname().startsWith("/en") ? "en" : "ar";
}

export function AdminLoading() {
  const locale = useAdminLocale();
  const copy = identityCopy[locale];
  return (
    <div className="shell auth-shell">
      <div className="topbar page-topbar">
        <span className="brand brand-lockup">
          <BrandMark />
          <span className="brand-wordmark">{copy.common.brand}</span>
        </span>
      </div>
      <main className="admin-main" aria-busy="true">
        <div className="status-panel admin-loading-panel" role="status">
          <span className="skeleton-line skeleton-title" aria-hidden="true" />
          <span className="skeleton-line" aria-hidden="true" />
          <span>{copy.admin.loading}</span>
        </div>
        <div className="panel admin-loading-panel" aria-hidden="true">
          <span className="skeleton-line skeleton-title" />
          <span className="skeleton-line" />
          <span className="skeleton-line skeleton-short" />
        </div>
      </main>
    </div>
  );
}

export function AdminError({ reset }: { reset: () => void }) {
  const locale = useAdminLocale();
  const copy = identityCopy[locale];
  return (
    <div className="shell auth-shell">
      <main className="auth-main">
        <section className="status-panel" role="alert">
          <h1>{copy.admin.errorTitle}</h1>
          <p>{copy.admin.errorBody}</p>
          <button className="button" type="button" onClick={reset}>
            {copy.admin.retry}
          </button>
        </section>
      </main>
    </div>
  );
}
