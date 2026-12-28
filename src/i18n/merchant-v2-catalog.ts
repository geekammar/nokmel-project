import type { Locale } from "./locale";

export type MerchantV2CatalogCopy = {
  readOnlyNotice: string;
  suspendedNotice: string;
  emptyCatalogTitle: string;
  emptyCatalogBody: string;
  emptyCatalogCta: string;
  emptySearchTitle: string;
  emptySearchBody: string;
  clearFilters: string;
  filterLabel: string;
  mediaDetachHint: string;
  gallerySheetTitle: string;
  galleryEmpty: string;
  defaultCategoryHint: string;
  categoryDisableImpact: string;
  preview: {
    openSheet: string;
    sheetTitle: string;
    close: string;
    openStorePreview: string;
    publishStatusLabel: string;
    saleStatusLabel: string;
    saleEnabled: string;
    saleDisabled: string;
    stockStatusLabel: string;
    stockNotTracked: string;
    outOfStock: string;
    inStock: (count: string) => string;
    storeIntakeLabel: string;
    storeIntake: {
      draft: string;
      active: string;
      paused: string;
      suspended: string;
    };
    draftNotLive: string;
    archivedNotLive: string;
    dirtyHint: string;
    noDescription: string;
    noImage: string;
    buyerAvailabilityLabel: string;
    buyerAvailable: string;
    buyerNotAvailable: string;
  };
  archive: {
    sheetTitle: string;
    close: string;
    confirm: string;
    cancel: string;
    impactCatalog: string;
    impactNotDeleted: string;
    impactOrders: string;
  };
};

export const merchantV2CatalogCopy: Record<Locale, MerchantV2CatalogCopy> = {
  ar: {
    readOnlyNotice: "وضع قراءة فقط: لا تملك صلاحية تعديل المنتجات أو الأقسام.",
    suspendedNotice: "المتجر موقوف حاليًا. يمكنك مراجعة الكتالوج دون تعديل أو نشر.",
    emptyCatalogTitle: "أضف أول منتج للبيع",
    emptyCatalogBody: "ابدأ بمنتج واحد باسم وسعر فقط. يمكنك إضافة الصور والأقسام والتفاصيل في أي وقت.",
    emptyCatalogCta: "إضافة أول منتج",
    emptySearchTitle: "لا توجد منتجات مطابقة",
    emptySearchBody: "جرّب تعديل كلمة البحث أو مسح الفلتر لعرض جميع المنتجات.",
    clearFilters: "مسح البحث والفلتر",
    filterLabel: "تصفية حسب حالة النشر",
    mediaDetachHint: "إزالة الصورة تفصلها عن هذا المنتج فقط ولا تحذف الملف من التخزين.",
    gallerySheetTitle: "معاينة وترتيب الصورة",
    galleryEmpty: "يمكنك حفظ المنتج الآن وإضافة الصور لاحقًا.",
    defaultCategoryHint: "عند ترك القسم تلقائيًا سيُربط المنتج بالقسم الافتراضي المتاح للمتجر.",
    categoryDisableImpact: "تعطيل قسم يخفي منتجاته المنشورة عن المشترين مؤقتًا حتى يُعاد تفعيله أو تُنقل المنتجات لقسم مفعّل.",
    preview: {
      openSheet: "معاينة المنتج",
      sheetTitle: "معاينة المنتج والنشر",
      close: "إغلاق المعاينة",
      openStorePreview: "فتح معاينة المتجر الكاملة",
      publishStatusLabel: "حالة النشر",
      saleStatusLabel: "إتاحة البيع",
      saleEnabled: "مُتاح للبيع",
      saleDisabled: "البيع متوقف",
      stockStatusLabel: "المخزون",
      stockNotTracked: "تتبع المخزون غير مفعّل لهذا المتجر",
      outOfStock: "نفد المخزون",
      inStock: (count) => `متوفر (${count})`,
      storeIntakeLabel: "استقبال طلبات المتجر",
      storeIntake: {
        draft: "مسودة إعداد (لا يستقبل طلبات بعد)",
        active: "نشط ويستقبل الطلبات",
        paused: "استقبال الطلبات متوقف مؤقتًا",
        suspended: "المتجر موقوف",
      },
      draftNotLive: "هذا المنتج مسودة ولا يظهر للمشترين بعد.",
      archivedNotLive: "هذا المنتج مؤرشف ولا يظهر للمشترين.",
      dirtyHint: "لديك تعديلات غير محفوظة. احفظ التعديلات أولًا قبل نشر المنتج.",
      noDescription: "بدون وصف حاليًا.",
      noImage: "بدون صورة",
      buyerAvailabilityLabel: "الظهور للمشتري",
      buyerAvailable: "ظاهر ومُتاح للطلب الآن",
      buyerNotAvailable: "غير متاح للطلب الآن",
    },
    archive: {
      sheetTitle: "تأكيد أرشفة المنتج",
      close: "إلغاء وإغلاق",
      confirm: "تأكيد الأرشفة",
      cancel: "إلغاء",
      impactCatalog: "سيُخفى هذا المنتج فورًا من الكتالوج ولن يتمكن المشترون الجدد من طلبه.",
      impactNotDeleted: "الأرشفة ليست حذفًا نهائيًا.",
      impactOrders: "تبقى جميع الطلبات السابقة وسجلاتها التاريخية محفوظة دون تغيير.",
    },
  },
  en: {
    readOnlyNotice: "Read-only access: you do not have permission to edit products or categories.",
    suspendedNotice: "This store is suspended. You can review the catalog without editing or publishing.",
    emptyCatalogTitle: "Add your first product",
    emptyCatalogBody: "Start with one product using just a name and price. Add images, categories, and details anytime.",
    emptyCatalogCta: "Add first product",
    emptySearchTitle: "No matching products",
    emptySearchBody: "Try adjusting your search or clearing the filter to view all products.",
    clearFilters: "Clear search & filter",
    filterLabel: "Filter by publish status",
    mediaDetachHint: "Removing an image only detaches it from this product and does not delete the file from storage.",
    gallerySheetTitle: "Preview & reorder image",
    galleryEmpty: "You can save this product now and add images later.",
    defaultCategoryHint: "Leaving category on automatic links the product to the store’s default available category.",
    categoryDisableImpact: "Disabling a category temporarily hides its published products from buyers until re-enabled or moved.",
    preview: {
      openSheet: "Preview product",
      sheetTitle: "Product preview & publish",
      close: "Close preview",
      openStorePreview: "Open full store preview",
      publishStatusLabel: "Publish status",
      saleStatusLabel: "Sale availability",
      saleEnabled: "Open for sale",
      saleDisabled: "Not for sale",
      stockStatusLabel: "Inventory",
      stockNotTracked: "Inventory tracking is off for this store",
      outOfStock: "Out of stock",
      inStock: (count) => `In stock (${count})`,
      storeIntakeLabel: "Store order intake",
      storeIntake: {
        draft: "Setup draft (not taking orders yet)",
        active: "Active and accepting orders",
        paused: "Order intake is paused",
        suspended: "Store is suspended",
      },
      draftNotLive: "This product is a draft and is not visible to buyers yet.",
      archivedNotLive: "This product is archived and hidden from buyers.",
      dirtyHint: "You have unsaved changes. Save changes first before publishing.",
      noDescription: "No description yet.",
      noImage: "No image",
      buyerAvailabilityLabel: "Buyer availability",
      buyerAvailable: "Visible and ready to order now",
      buyerNotAvailable: "Not available to order right now",
    },
    archive: {
      sheetTitle: "Confirm archive product",
      close: "Cancel and close",
      confirm: "Confirm archive",
      cancel: "Cancel",
      impactCatalog: "This product will be hidden from the catalog immediately and new buyers cannot order it.",
      impactNotDeleted: "Archiving is not permanent deletion.",
      impactOrders: "All past orders and historical snapshots remain intact.",
    },
  },
};
