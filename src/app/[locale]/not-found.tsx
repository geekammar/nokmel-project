"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { dashboardCopy } from "@/i18n/dashboard";
import { isLocale } from "@/i18n/locale";

// Same response for a missing page and a store the account cannot open, so
// the page never confirms that another merchant's store exists.
export default function LocaleNotFound() {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : "ar";
  const copy = dashboardCopy[locale].notFound;
  return (
    <main className="shell not-found-main">
      <h1>{copy.title}</h1>
      <p className="muted">{copy.body}</p>
      <Link className="button" href={`/${locale}/app`}>
        {copy.back}
      </Link>
    </main>
  );
}
