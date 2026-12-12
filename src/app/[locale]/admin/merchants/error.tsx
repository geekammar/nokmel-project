"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { FounderStatePanel } from "@/ui/founder-state-panel";

export default function MerchantsError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : "ar";
  const copy = merchantDiscoveryCopy[locale];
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
              <button className="button" type="button" onClick={reset}>{copy.common.retry}</button>
              <Link className="button button-secondary" href={`/${locale}/admin/merchants`}>
                {copy.common.backToMerchants}
              </Link>
              <Link className="text-link" href={`/${locale}/admin`}>{copy.common.backToConsole}</Link>
            </>
          }
        />
      </main>
    </div>
  );
}
