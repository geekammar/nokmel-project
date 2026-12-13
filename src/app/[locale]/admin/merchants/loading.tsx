"use client";

import { useParams } from "next/navigation";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { FounderLoadingSkeleton } from "@/ui/founder-state-panel";

export default function MerchantsLoading() {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : "ar";
  const copy = founderConsoleCopy[locale];
  return (
    <div className="founder-workspace founder-shell">
      <main id="founder-main" className="founder-main" tabIndex={-1}>
        <FounderLoadingSkeleton label={copy.states.loading} />
      </main>
    </div>
  );
}
