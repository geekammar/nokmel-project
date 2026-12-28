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
  galleryOptionalHint: string;
  galleryLimitsToggle: string;
  defaultCategoryHint: string;
  categoryDisableImpact: string;
  totalOnHandLabel: string;
  listedForSaleHint: string;
  preview: {
    openSheet: string;
    sheetTitle: string;
    close: string;
    openStorePreview: string;
    publishStatusLabel: string;
    saleStatusLabel: string;
    saleEnabled: string;
    saleDisabled: string;
    categoryStatusLabel: string;
    categoryEnabled: string;
    categoryDisabled: string;
    totalStockLabel: string;
    reservedStockLabel: string;
    availableStockLabel: string;
    stockNotTracked: string;
    stockAvailableUnknown: string;
    outOfStock: string;
    fullyReserved: string;
    inStockTemplate: string;
    storeIntakeLabel: string;
    storeIntake: {
      draft: string;
      active: string;
      paused: string;
      suspended: string;
    };
    draftNotLive: string;
    archivedNotLive: string;
    dirtyBannerTitle: string;
    dirtyHint: string;
    savedStateHeading: string;
    localPreviewHeading: string;
    invalidPriceLabel: string;
    noDescription: string;
    noImage: string;
    buyerVisibilityLabel: string;
    buyerVisibleInCatalog: string;
    buyerHiddenFromCatalog: string;
    buyerAvailabilityLabel: string;
    buyerAvailable: string;
    buyerNotAvailable: string;
    buyerAvailabilityUnverified: string;
    republishLabel: string;
    publishReasons: {
      offline: string;
      dirty: string;
      galleryBlocked: string;
      recovery: string;
      categoryDisabled: string;
      pending: string;
      readOnly: string;
    };
  };
  archive: {
    sheetTitle: string;
    close: string;
    confirm: string;
    cancel: string;
    impactCatalog: string;
    impactNotDeleted: string;
    impactOrders: string;
    dirtyHint: string;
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
    galleryOptionalHint: "الصور اختيارية — يمكنك حفظ المنتج الآن وإضافتها لاحقًا.",
    galleryLimitsToggle: "حدود الملفات والأبعاد",
    defaultCategoryHint: "عند ترك القسم تلقائيًا سيُربط المنتج بالقسم الافتراضي المتاح للمتجر.",
    categoryDisableImpact: "تعطيل قسم يخفي منتجاته المنشورة عن المشترين مؤقتًا حتى يُعاد تفعيله أو تُنقل المنتجات لقسم مفعّل.",
    totalOnHandLabel: "المخزون الكلي",
    listedForSaleHint: "معروض للبيع (تحقق من الحجوزات داخل المنتج)",
    preview: {
      openSheet: "معاينة المنتج",
      sheetTitle: "معاينة المنتج والنشر",
      close: "إغلاق المعاينة",
      openStorePreview: "فتح معاينة المتجر الكاملة",
      publishStatusLabel: "حالة النشر",
      saleStatusLabel: "إتاحة البيع",
      saleEnabled: "مُتاح للبيع",
      saleDisabled: "البيع متوقف",
      categoryStatusLabel: "حالة القسم",
      categoryEnabled: "قسم مفعّل",
      categoryDisabled: "قسم معطّل",
      totalStockLabel: "المخزون الكلي",
      reservedStockLabel: "المحجوز لطلبات نشطة",
      availableStockLabel: "المتاح للطلبات الجديدة",
      stockNotTracked: "تتبع المخزون غير مفعّل لهذا المتجر",
      stockAvailableUnknown: "غير محسوب في هذا العرض",
      outOfStock: "نفد المخزون",
      fullyReserved: "محجوز بالكامل (0 متاح)",
      inStockTemplate: "متاح للطلب ({count})",
      storeIntakeLabel: "استقبال طلبات المتجر",
      storeIntake: {
        draft: "مسودة إعداد (لا يستقبل طلبات بعد)",
        active: "نشط ويستقبل الطلبات",
        paused: "استقبال الطلبات متوقف مؤقتًا",
        suspended: "المتجر موقوف",
      },
      draftNotLive: "هذا المنتج مسودة ولا يظهر للمشترين بعد.",
      archivedNotLive: "هذا المنتج مؤرشف ولا يظهر للمشترين.",
      dirtyBannerTitle: "معاينة تعديلات غير محفوظة",
      dirtyHint: "الاسم والسعر والوصف والمخزون المعروضة هنا تمثل معاينتك المحلية فقط، وليست الحالة المنشورة الحالية حتى يتم الحفظ.",
      savedStateHeading: "الحالة الفعلية المحفوظة على الخادم",
      localPreviewHeading: "معاينة المحتوى المحلي",
      invalidPriceLabel: "السعر المدخل غير صالح",
      noDescription: "بدون وصف حاليًا.",
      noImage: "بدون صورة",
      buyerVisibilityLabel: "الظهور في كتالوج المشتري",
      buyerVisibleInCatalog: "ظاهر في الكتالوج",
      buyerHiddenFromCatalog: "غير ظاهر في الكتالوج",
      buyerAvailabilityLabel: "جاهزية الطلب الآن",
      buyerAvailable: "متاح للطلب الآن",
      buyerNotAvailable: "غير متاح للطلب الآن",
      buyerAvailabilityUnverified: "التوفر الفعلي غير متاح للتحقق هنا",
      republishLabel: "إعادة نشر المنتج",
      publishReasons: {
        offline: "لا يمكن النشر بدون اتصال بالإنترنت.",
        dirty: "لديك تعديلات غير محفوظة. احفظ التعديلات أولًا قبل النشر.",
        galleryBlocked: "انتظر اكتمال رفع الصور أو معالجة الصور المتعثرة قبل النشر.",
        recovery: "تحقق من نتيجة العملية السابقة قبل تنفيذ نشر جديد.",
        categoryDisabled: "القسم المرتبط معطّل. فعّله أو اختر قسمًا مفعّلًا قبل النشر.",
        pending: "جارٍ تنفيذ عملية أخرى على هذا المنتج.",
        readOnly: "لا تملك صلاحية نشر هذا المنتج.",
      },
    },
    archive: {
      sheetTitle: "تأكيد أرشفة المنتج",
      close: "إلغاء وإغلاق",
      confirm: "تأكيد الأرشفة",
      cancel: "إلغاء",
      impactCatalog: "سيُخفى هذا المنتج فورًا من الكتالوج ولن يتمكن المشترون الجدد من طلبه.",
      impactNotDeleted: "الأرشفة ليست حذفًا نهائيًا.",
      impactOrders: "تبقى جميع الطلبات السابقة وسجلاتها التاريخية محفوظة دون تغيير.",
      dirtyHint: "احفظ التعديلات غير المحفوظة أولًا قبل أرشفة المنتج.",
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
    galleryOptionalHint: "Images are optional — you can save this product now and add them later.",
    galleryLimitsToggle: "File & dimension limits",
    defaultCategoryHint: "Leaving category on automatic links the product to the store’s default available category.",
    categoryDisableImpact: "Disabling a category temporarily hides its published products from buyers until re-enabled or moved.",
    totalOnHandLabel: "Total on hand",
    listedForSaleHint: "Listed for sale (check reservations inside product)",
    preview: {
      openSheet: "Preview product",
      sheetTitle: "Product preview & publish",
      close: "Close preview",
      openStorePreview: "Open full store preview",
      publishStatusLabel: "Publish status",
      saleStatusLabel: "Sale availability",
      saleEnabled: "Open for sale",
      saleDisabled: "Not for sale",
      categoryStatusLabel: "Category status",
      categoryEnabled: "Category enabled",
      categoryDisabled: "Category disabled",
      totalStockLabel: "Total on hand",
      reservedStockLabel: "Reserved in active orders",
      availableStockLabel: "Available for new orders",
      stockNotTracked: "Inventory tracking is off for this store",
      stockAvailableUnknown: "Not calculated in this view",
      outOfStock: "Out of stock",
      fullyReserved: "Fully reserved (0 available)",
      inStockTemplate: "Available ({count})",
      storeIntakeLabel: "Store order intake",
      storeIntake: {
        draft: "Setup draft (not taking orders yet)",
        active: "Active and accepting orders",
        paused: "Order intake is paused",
        suspended: "Store is suspended",
      },
      draftNotLive: "This product is a draft and is not visible to buyers yet.",
      archivedNotLive: "This product is archived and hidden from buyers.",
      dirtyBannerTitle: "Previewing unsaved changes",
      dirtyHint: "The name, price, description, and stock shown here are local preview edits only — not the currently published state until saved.",
      savedStateHeading: "Current saved server state",
      localPreviewHeading: "Local content preview",
      invalidPriceLabel: "Entered price is invalid",
      noDescription: "No description yet.",
      noImage: "No image",
      buyerVisibilityLabel: "Buyer catalog visibility",
      buyerVisibleInCatalog: "Visible in catalog",
      buyerHiddenFromCatalog: "Hidden from catalog",
      buyerAvailabilityLabel: "Order readiness right now",
      buyerAvailable: "Ready to order now",
      buyerNotAvailable: "Not available to order right now",
      buyerAvailabilityUnverified: "Live availability not verified in this view",
      republishLabel: "Republish product",
      publishReasons: {
        offline: "Cannot publish while offline.",
        dirty: "You have unsaved changes. Save changes first before publishing.",
        galleryBlocked: "Wait for image uploads or resolve failed images before publishing.",
        recovery: "Review the previous operation outcome before publishing again.",
        categoryDisabled: "The linked category is disabled. Re-enable it or pick an enabled category first.",
        pending: "Another action is currently running on this product.",
        readOnly: "You do not have permission to publish this product.",
      },
    },
    archive: {
      sheetTitle: "Confirm archive product",
      close: "Cancel and close",
      confirm: "Confirm archive",
      cancel: "Cancel",
      impactCatalog: "This product will be hidden from the catalog immediately and new buyers cannot order it.",
      impactNotDeleted: "Archiving is not permanent deletion.",
      impactOrders: "All past orders and historical snapshots remain intact.",
      dirtyHint: "Save your unsaved changes before archiving this product.",
    },
  },
};
