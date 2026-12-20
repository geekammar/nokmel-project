import type { Locale } from "@/i18n/locale";

type AuthoredProductText = {
  description: string;
  nameLocale: Locale;
  descriptionLocale: Locale;
};

export function hasSeparateDescriptionLanguage(text: AuthoredProductText): boolean {
  return Boolean(text.description.trim()) && text.descriptionLocale !== text.nameLocale;
}

/** An authored description locale is metadata. Do not infer it from its text or dashboard locale. */
export function changeProductContentLanguage(text: AuthoredProductText, locale: Locale) {
  return {
    nameLocale: locale,
    descriptionLocale: hasSeparateDescriptionLanguage(text) ? text.descriptionLocale : locale,
  };
}
