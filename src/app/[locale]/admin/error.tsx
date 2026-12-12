"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { FounderStatePanel } from "@/ui/founder-state-panel";

export default function AdminError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : "ar";
  const copy = founderConsoleCopy[locale];
  return (
    <div className="founder-workspace founder-shell">
      <main id="founder-main" className="founder-main" tabIndex={-1}>
        <FounderStatePanel
          kind="error"
          headingLevel={1}
          title={copy.states.errorTitle}
          body={copy.states.errorBody}
          action={
            <>
              <button className="button" type="button" onClick={reset}>
                {copy.states.retry}
              </button>
              <Link className="button button-secondary" href={`/${locale}/admin`}>
                {copy.states.backToConsole}
              </Link>
            </>
          }
        />
      </main>
    </div>
  );
}
