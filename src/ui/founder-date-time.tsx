import type { Locale } from "@/i18n/locale";
import { formatFounderDateTime, founderDateTimeIso } from "./founder-format";

/**
 * Renders a UTC instant with semantic <time> markup and clean bidi isolation
 * in both Arabic RTL and English LTR layouts.
 */
export function FounderDateTime({
  locale,
  value,
}: {
  locale: Locale;
  value: string | Date;
}) {
  const formatted = formatFounderDateTime(locale, value);
  if (formatted === "—") return <>—</>;
  const iso = founderDateTimeIso(value);
  return (
    <time dateTime={iso}>
      {locale === "ar" ? (
        <>
          <bdi dir="rtl">{formatted}</bdi> <bdi dir="ltr">UTC</bdi>
        </>
      ) : (
        <bdi dir="ltr">{formatted} UTC</bdi>
      )}
    </time>
  );
}
