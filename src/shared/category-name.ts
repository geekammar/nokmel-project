// A missing translation is an empty persisted slot, not a second copy of the original.
export function localizedCategoryName(nameAr: string, nameEn: string, locale: "ar" | "en") {
  const [preferred, alternative] = locale === "ar" ? [nameAr, nameEn] : [nameEn, nameAr];
  return preferred.trim() ? preferred : alternative;
}
