import { catalogCopy } from "@/i18n/catalog";
import { merchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { matchStorefrontPreset } from "../settings/storefront-presets";

export function catalogLanguage(locale: "ar" | "en", settings: {
  storefrontLabelOverrides: Parameters<typeof matchStorefrontPreset>[0];
}, digital: boolean) {
  const courses = matchStorefrontPreset(settings.storefrontLabelOverrides) === "courses";
  const t = (ar: string, en: string) => locale === "ar" ? ar : en;
  const base = catalogCopy[locale];
  const view = merchantV2CatalogCopy[locale];
  const notice = t("حُفظ النشر في لوحة التحكم. العرض والشراء الرقمي غير متاحين للعملاء حاليًا.", "Published in your dashboard. Digital listings and purchases are not available to buyers yet.");
  const product = {
    ...base.product,
    ...(courses && {
      publish: t("نشر الدورة", "Publish course"), title: t("تعديل الدورة", "Edit course"),
      saved: t("تم حفظ الدورة.", "Course saved."), slug: t("رابط الدورة", "Course link"),
      description: t("راجع بيانات الدورة واحفظ أي تعديل قبل النشر.", "Review your course and save changes before publishing."),
      stock: t("عدد المقاعد", "Seats"), revision: t("إصدار الدورة", "Course revision"),
      archive: t("أرشفة الدورة", "Archive course"), draftVisibility: t("الدورة مسودة خاصة بك.", "This course is a private draft."),
    }),
    ...(digital && { publishedNotice: notice, publishedVisibility: notice,
      nextActionDraft: t("احفظ رسالة التسليم قبل النشر. الشراء الرقمي غير متاح حاليًا.", "Save a delivery message before publishing. Digital checkout is unavailable.") }),
  };
  if (!courses) return { copy: { ...base, product }, v2Copy: view };
  return {
    copy: {
      ...base, product,
      products: { ...base.products, title: t("الدورات", "Courses"), createTitle: t("إضافة دورة", "Add course"),
        description: t("ابحث عن دورة أو أضف دورة جديدة.", "Find or add a course."),
        createDescription: t("اكتب اسم الدورة والسعر وعدد المقاعد إن ظهر. الصور اختيارية.", "Enter the course name, price and seats if shown. Images are optional."),
        backToProducts: t("العودة إلى الدورات", "Back to courses"), empty: t("لا توجد دورات بعد", "No courses yet"),
        stock: t("عدد المقاعد", "Seats"), openProduct: t("تعديل الدورة", "Edit course"), slug: t("رابط الدورة", "Course link") },
      common: { ...base.common, fieldErrors: { ...base.common.fieldErrors, name: t("أدخل اسم الدورة.", "Enter a course name.") },
        productForm: { ...base.common.productForm, name: t("اسم الدورة", "Course name"), description: t("وصف الدورة", "Course description"),
          contentLocale: t("لغة الدورة", "Course language"), addPublish: t("إضافة الدورة ونشرها", "Add and publish course") } },
    },
    v2Copy: { ...view, totalOnHandLabel: t("عدد المقاعد", "Seats"), emptyCatalogTitle: t("أضف أول دورة", "Add your first course"), emptyCatalogCta: t("إضافة دورة", "Add course"),
      emptyCatalogBody: t("ابدأ باسم الدورة وسعرها.", "Start with the course name and price."),
      defaultCategoryHint: t("يمكنك ترك القسم تلقائيًا.", "You can leave the category on automatic.") },
  };
}
