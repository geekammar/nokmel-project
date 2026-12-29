"use client";

import { useParams } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { merchantReadCopy } from "@/i18n/merchant-read";
import { MerchantButton, MerchantCard, MerchantIcon, MerchantNotice } from "@/ui/merchant-v2";
import "@/ui/merchant-v2/tokens.css";
import authStyles from "@/ui/merchant-v2/auth/auth.module.css";

// This boundary also catches a failed store-layout read. Keep it independent
// of the session, the store model and the thrown value.
export default function MerchantReadError({ retry }: { retry: () => void }) {
  const { locale: rawLocale } = useParams<{ locale: string }>();
  const locale = isLocale(rawLocale) ? rawLocale : "ar";
  const copy = merchantReadCopy[locale];
  const brand = identityCopy[locale].common.brand;

  return (
    <div
      className={authStyles.shell}
      data-merchant-v2-scope=""
      data-merchant-v2="m07-error-page"
    >
      <span hidden data-merchant-appearance-scope="" />
      <main id="auth-main" className={authStyles.main}>
        <MerchantCard aria-labelledby="merchant-read-heading">
          <div className={authStyles.stateHero}>
            <span className={`${authStyles.stateIconCircle} ${authStyles.stateIconError}`} aria-hidden="true">
              <MerchantIcon name="error" size={26} />
            </span>
            <h1 id="merchant-read-heading" className={authStyles.stateTitle}>{copy.title}</h1>
          </div>
          <MerchantNotice tone="error" icon="error" role="alert">
            {copy.error}
          </MerchantNotice>
          <div className={authStyles.actionsStack}>
            <MerchantButton type="button" variant="primary" fullWidth onClick={retry}>
              <MerchantIcon name="refresh" size={18} />
              <span>{copy.retry}</span>
            </MerchantButton>
          </div>
        </MerchantCard>
        <p className={authStyles.note}>{brand}</p>
      </main>
    </div>
  );
}
