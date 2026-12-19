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

export function displaySnapshotName(source: NameSource, locale: Locale): string {
  const snap = snapshotProductName(source);
  if (snap.name !== undefined) {
    if (snap.nameLocale === locale) return snap.name;
    return locale === "ar" ? `${snap.name} (بالإنجليزية)` : `${snap.name} (Arabic)`;
  }
  return locale === "ar" ? snap.nameAr : snap.nameEn;
}
