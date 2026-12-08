import Link from "next/link";
import type { ReactNode } from "react";
import type { Locale } from "@/i18n/locale";
import { myStoreCopy } from "@/i18n/my-store";

export function SettingsHeading({
  locale, storeId, title, description, children,
}: {
  locale: Locale;
  storeId: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="section-heading store-heading">
      <p>
        <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/settings`}>
          {myStoreCopy[locale].back}
        </Link>
      </p>
      <h1>{title}</h1>
      <p className="muted">{description}</p>
      {children}
    </div>
  );
}
