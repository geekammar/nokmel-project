export const CATEGORY_CREATE_RECEIPT_HEADER = "x-nokmel-category-create-key";
export const CATEGORY_CREATE_EXPECTED_HEADER = "x-nokmel-category-create-expected";
export const CATEGORY_CREATE_TAB_PREFIX = "nokmel:category-create:v1:";

export type CategoryCreateInput = Readonly<{
  nameAr: string;
  nameEn: string;
  slug?: string;
  enabled: boolean;
}>;

export function categoryCreateIntent(input: CategoryCreateInput) {
  const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ");
  return [input.slug?.trim().toLowerCase() || null, normalizeName(input.nameAr), normalizeName(input.nameEn), input.enabled];
}
