"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";

export default function AdminError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : "ar";
  const copy = founderConsoleCopy[locale];
  return (
    <div className="shell auth-shell founder-shell">
      <main className="admin-main">
        <section className="panel admin-error" role="alert">
          <h1>{copy.states.errorTitle}</h1>
          <p className="muted">{copy.states.errorBody}</p>
          <div className="actions">
            <button className="button" type="button" onClick={reset}>
              {copy.states.retry}
            </button>
            <Link className="button button-secondary" href={`/${locale}/admin`}>
              {copy.states.backToConsole}
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
