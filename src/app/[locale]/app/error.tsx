"use client";

import { useParams } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { merchantReadCopy } from "@/i18n/merchant-read";
import { StateMessage } from "@/ui/state-message";

// This boundary also catches a failed store-layout read. Keep it independent
// of the session, the store model and the thrown value.
export default function MerchantReadError({ retry }: { retry: () => void }) {
  const { locale } = useParams<{ locale: string }>();
  const copy = merchantReadCopy[isLocale(locale) ? locale : "ar"];
  return (
    <section className="panel" aria-labelledby="merchant-read-heading">
      <h1 id="merchant-read-heading">{copy.title}</h1>
      <StateMessage kind="error">{copy.error}</StateMessage>
      <button className="button button-secondary" type="button" onClick={retry}>{copy.retry}</button>
    </section>
  );
}
