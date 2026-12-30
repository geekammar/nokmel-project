import Link from "next/link";
import type { ReactNode } from "react";
import type { Locale } from "@/i18n/locale";
import { myStoreCopy } from "@/i18n/my-store";
import { MerchantIcon, MerchantPageHeading } from "../index";
import styles from "./settings.module.css";

export function SettingsHeadingV2({
  locale,
  storeId,
  title,
  description,
  children,
}: {
  locale: Locale;
  storeId: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className={styles.subHeader} data-merchant-v2="settings-sub-header">
      <Link
        className={`text-link workspace-back ${styles.backLink}`}
        href={`/${locale}/app/stores/${storeId}/settings`}
      >
        <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
        <span>{myStoreCopy[locale].back}</span>
      </Link>
      <MerchantPageHeading title={title} description={description} />
      {children ? <div className={styles.subHeaderActions}>{children}</div> : null}
    </header>
  );
}
