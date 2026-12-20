/**
 * New snapshots contain only the original text and its authored language.
 * Pending quotes, orders and conversations may still carry two real historical values.
 * No language guessing and no synthetic translations on either write path.
 */
type Locale = "ar" | "en";
export type ProductNameSnapshot =
  | { name: string; nameLocale: Locale; nameAr?: never; nameEn?: never }
  | { name?: never; nameLocale?: never; nameAr: string; nameEn: string };
type NameSource = {
  name?: string | null; nameLocale?: Locale | null;
  nameAr?: string | null; nameEn?: string | null;
};

export function snapshotProductName(source: NameSource): ProductNameSnapshot {
  if (source.name != null && (source.nameLocale === "en" || source.nameLocale === "ar"))
    return { name: source.name, nameLocale: source.nameLocale };
  if (source.name == null && source.nameLocale == null && source.nameAr != null && source.nameEn != null)
    return { nameAr: source.nameAr, nameEn: source.nameEn };
  throw new Error("Invalid product name snapshot");
}

/** Some pre-0030 pending quote lines contained amounts/IDs but no title keys.
 * Do not synthesize translations or mutate the stored quote. Fall back to the
 * same validated SKU/product only when the entire name shape is absent.
 */
export function quoteNameSnapshot(source: NameSource, fallback?: NameSource): ProductNameSnapshot | null {
  if (["name", "nameLocale", "nameAr", "nameEn"].some((key) => Object.hasOwn(source, key)))
    return snapshotProductName(source);
  return fallback ? snapshotProductName(fallback) : null;
}

export function authoredLanguageNote(authored: Locale | null | undefined, locale: Locale): string {
  if (!authored || authored === locale) return "";
  return locale === "ar" ? "(بالإنجليزية)" : "(Arabic)";
}

export function displayAuthoredText(value: string, authored: Locale | null | undefined, locale: Locale): string {
  const note = authoredLanguageNote(authored, locale);
  return value && note ? `${value} ${note}` : value;
}

export function displaySnapshotName(source: NameSource, locale: Locale): string {
  const snap = snapshotProductName(source);
  if (snap.name !== undefined) return displayAuthoredText(snap.name, snap.nameLocale, locale);
  return locale === "ar" ? snap.nameAr : snap.nameEn;
}
