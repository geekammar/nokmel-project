import {
  normalizeStorefrontLabelOverrides,
  storefrontLabelKeys,
  type StorefrontLabelOverridesByLocale,
} from "@/shared/storefront-labels";

export type StorefrontPresetId = "physical" | "digital" | "courses" | "services" | "general";
type Localized = Record<"ar" | "en", string>;
type Preset = { id: StorefrontPresetId; title: Localized; example: Localized; overrides: StorefrontLabelOverridesByLocale };

// Presets affect text only. No product kind, digital delivery, booking, payment,
// fulfillment, bot state, menu visibility, or order is changed by this list.
export const storefrontPresets: readonly Preset[] = [
  {
    id: "physical",
    title: { ar: "منتجات مادية", en: "Physical products" },
    example: { ar: "ملابس، عطور، إكسسوارات", en: "Clothing, perfumes, accessories" },
    overrides: { ar: { search: "بحث عن منتج", productDetails: "تفاصيل المنتج" }, en: { search: "Search products", productDetails: "Product details" } },
  },
  {
    id: "digital",
    title: { ar: "منتجات رقمية", en: "Digital products" },
    example: { ar: "كتب، ملفات، قوالب", en: "Books, files, templates" },
    overrides: { ar: { browse: "المنتجات الرقمية", search: "بحث عن منتج رقمي", productDetails: "تفاصيل المنتج الرقمي" }, en: { browse: "Digital products", search: "Search digital products", productDetails: "Digital product details" } },
  },
  {
    id: "courses",
    title: { ar: "دورات تعليمية", en: "Courses" },
    example: { ar: "دورات، تدريب", en: "Courses, training" },
    overrides: { ar: { browse: "كل الدورات", categories: "مجالات التدريب", search: "بحث عن دورة", offers: "عروض الدورات", productDetails: "تفاصيل الدورة", addToCart: "أضف الدورة للسلة", askSeller: "اسألنا" }, en: { browse: "All courses", categories: "Training topics", search: "Search courses", offers: "Course offers", productDetails: "Course details", addToCart: "Add course to cart", askSeller: "Ask us" } },
  },
  {
    id: "services",
    title: { ar: "خدمات", en: "Services" },
    example: { ar: "استشارات، تصميم", en: "Consulting, design" },
    overrides: { ar: { browse: "كل الخدمات", categories: "أنواع الخدمات", search: "بحث عن خدمة", offers: "عروض الخدمات", productDetails: "تفاصيل الخدمة", addToCart: "أضف الخدمة للسلة", askSeller: "استفسر عن خدمة" }, en: { browse: "All services", categories: "Service types", search: "Search services", offers: "Service offers", productDetails: "Service details", addToCart: "Add service to cart", askSeller: "Ask about a service" } },
  },
  {
    id: "general",
    title: { ar: "متجر متنوع", en: "General store" },
    example: { ar: "مسميات نكمل العامة", en: "Nokmel default labels" },
    overrides: {},
  },
];

export function presetLabelOverrides(id: StorefrontPresetId): StorefrontLabelOverridesByLocale {
  const preset = storefrontPresets.find((entry) => entry.id === id);
  if (!preset) throw new Error("Unknown storefront label preset");
  return normalizeStorefrontLabelOverrides(preset.overrides);
}

// Derive the selected preset from existing persisted/draft overrides, rather
// than storing a new activity value. Manual changes must not claim a preset.
export function matchStorefrontPreset(value: StorefrontLabelOverridesByLocale): StorefrontPresetId | null {
  try {
    const current = normalizeStorefrontLabelOverrides(value);
    return storefrontPresets.find(({ id }) => {
      const target = presetLabelOverrides(id);
      return (["ar", "en"] as const).every((lang) =>
        storefrontLabelKeys.every((key) => current[lang]?.[key] === target[lang]?.[key]),
      );
    })?.id ?? null;
  } catch {
    return null;
  }
}
