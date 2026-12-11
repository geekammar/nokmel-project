"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";

export default function MerchantsError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : "ar";
  const copy = merchantDiscoveryCopy[locale];
  return (
    <div className="shell auth-shell founder-shell">
      <main className="admin-main">
        <section className="panel admin-error" role="alert">
          <h1>{copy.states.errorTitle}</h1>
          <p className="muted">{copy.states.errorBody}</p>
          <div className="actions">
            <button className="button" type="button" onClick={reset}>{copy.common.retry}</button>
            <Link className="button button-secondary" href={`/${locale}/admin/merchants`}>
              {copy.common.backToMerchants}
            </Link>
            <Link className="text-link" href={`/${locale}/admin`}>{copy.common.backToConsole}</Link>
          </div>
        </section>
      </main>
    </div>
  );
}
