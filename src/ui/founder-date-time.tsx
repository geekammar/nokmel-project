import type { Locale } from "@/i18n/locale";
import { formatFounderDateTime, founderDateTimeIso } from "./founder-format";

/**
 * Renders a UTC instant with one semantic <time> element and clean bidi
 * isolation in both Arabic RTL and English LTR layouts. Optional className
 * and dir props replace any wrapping time element a consumer used to keep.
 */
export function FounderDateTime({
  locale,
  value,
  className,
  dir,
}: {
  locale: Locale;
  value: string | Date;
  className?: string;
  dir?: "ltr" | "rtl";
}) {
  const formatted = formatFounderDateTime(locale, value);
  if (formatted === "—") return <>—</>;
  const iso = founderDateTimeIso(value);
  return (
    <time dateTime={iso} className={className} dir={dir}>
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
