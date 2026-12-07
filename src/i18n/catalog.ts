import type { StorefrontLabelKey } from "@/shared/storefront-labels";
import type { Locale } from "./locale";

type ProductStatus = "draft" | "published" | "archived";

export type CatalogCopy = {
  common: {
    save: string;
    saving: string;
    saved: string;
    add: string;
    adding: string;
    cancel: string;
    back: string;
    preview: string;
    open: string;
    remove: string;
    upload: string;
    uploading: string;
    edit: string;
    currency: string;
    noValue: string;
    next: string;
    previous: string;
    fieldErrors: {
      nameAr: string;
      nameEn: string;
      slug: string;
      descriptionAr: string;
      descriptionEn: string;
      categoryId: string;
      priceMinor: string;
      onHand: string;
      imageMediaId: string;
    };
  };
  labels: {
    productStatus: Record<ProductStatus, string>;
    locale: Record<"ar" | "en", string>;
    enabled: string;
    disabled: string;
    storeStatus: Record<"draft" | "active" | "suspended", string>;
  };
  labelEditor: {
    title: string;
    description: string;
    hint: string;
    defaultLabel: string;
    restore: string;
    restoreAll: string;
    restored: string;
    previewTitle: string;
    previewHint: string;
    surfaces: { home: string; product: string; cart: string };
    languages: { ar: string; en: string };
    names: Record<StorefrontLabelKey, string>;
  };
  setup: {
    title: string;
    description: string;
    nameAr: string;
    nameEn: string;
    greetingAr: string;
    greetingEn: string;
    supportPhone: string;
    defaultLocale: string;
    currency: string;
    cover: string;
    coverHint: string;
    save: string;
    saved: string;
    draftNotice: string;
    suspendedNotice: string;
    previewNote: string;
    advancedTitle: string;
    advancedHint: string;
  };
  zones: {
    title: string;
    description: string;
    nameAr: string;
    nameEn: string;
    fee: string;
    destinations: string;
    destinationsHint: string;
    enabled: string;
    addTitle: string;
    add: string;
    addZoneAction: string;
    noZones: string;
    saveZone: string;
    saved: string;
    disabledNote: string;
  };
  categories: {
    title: string;
    description: string;
    nameAr: string;
    nameEn: string;
    slug: string;
    addTitle: string;
    add: string;
    noCategories: string;
    enable: string;
    disable: string;
    statusChanged: string;
    fromProductTitle: string;
    fromProductHint: string;
    backToProductDraft: string;
  };
  products: {
    title: string;
    description: string;
    createTitle: string;
    empty: string;
    nameAr: string;
    nameEn: string;
    slug: string;
    descriptionAr: string;
    descriptionEn: string;
    category: string;
    price: string;
    stock: string;
    image: string;
    create: string;
    creating: string;
    noCategory: string;
    nextStepTitle: string;
    noCategoryTitle: string;
    addCategoryAction: string;
    addCategoryAndContinue: string;
    noCategoryHint: string;
    draftRestored: string;
    openProduct: string;
    columns: string;
  };
  product: {
    title: string;
    description: string;
    nameAr: string;
    nameEn: string;
    slug: string;
    descriptionAr: string;
    descriptionEn: string;
    category: string;
    price: string;
    stock: string;
    save: string;
    saved: string;
    publish: string;
    publishing: string;
    publishedNotice: string;
    archivedNotice: string;
    archive: string;
    archiving: string;
    confirmArchive: string;
    image: string;
    replaceImage: string;
    removeImage: string;
    revision: string;
    publishHint: string;
    archivedHint: string;
    saveFirst: string;
    statusTitle: string;
    draftVisibility: string;
    publishedVisibility: string;
    previewAction: string;
    nextActionDraft: string;
  };
  preview: {
    title: string;
    notice: string;
    back: string;
    support: string;
    zones: string;
    noZones: string;
    empty: string;
    categoryFallback: string;
    localeSwitch: string;
    stock: string;
    outOfStock: string;
    suspended: string;
    notFound: string;
    buyerView: string;
    language: string;
    storeLanguage: string;
    languageNote: string;
    switchLanguage: Record<"ar" | "en", string>;
    currency: string;
    currencyName: string;
    menuTitle: string;
    cartTitle: string;
  };
};

const ar: CatalogCopy = {
  common: {
    save: "حفظ",
    saving: "جارٍ الحفظ…",
    saved: "تم الحفظ.",
    add: "إضافة",
    adding: "جارٍ الإضافة…",
    cancel: "إلغاء",
    back: "رجوع",
    preview: "معاينة المتجر",
    open: "فتح المتجر",
    remove: "إزالة",
    upload: "رفع صورة",
    uploading: "جارٍ رفع الصورة…",
    edit: "تعديل",
    currency: "جنيه مصري",
    noValue: "غير محدد",
    next: "التالي",
    previous: "السابق",
    fieldErrors: {
      nameAr: "أدخل اسم المنتج بالعربية من 1 إلى 80 حرفًا.",
      nameEn: "أدخل اسم المنتج بالإنجليزية من 1 إلى 80 حرفًا.",
      slug: "استخدم حروفًا إنجليزية صغيرة وأرقامًا وشرطات، مثل classic-tea.",
      descriptionAr: "راجع الوصف العربي؛ يجب ألا يتجاوز 1000 حرف.",
      descriptionEn: "راجع الوصف الإنجليزي؛ يجب ألا يتجاوز 1000 حرف.",
      categoryId: "اختر قسمًا موجودًا في هذا المتجر.",
      priceMinor: "أدخل سعرًا أكبر من صفر بحد أقصى منزلتين عشريتين.",
      onHand: "أدخل عددًا صحيحًا للمخزون لا يقل عن صفر.",
      imageMediaId: "أعد رفع الصورة أو أزل الصورة الحالية.",
    },
  },
  labels: {
    productStatus: {
      draft: "مسودة",
      published: "منشور",
      archived: "مؤرشف",
    },
    locale: {
      ar: "العربية",
      en: "English",
    },
    enabled: "مفعّل",
    disabled: "معطّل",
    storeStatus: {
      draft: "إعداد",
      active: "نشط",
      suspended: "موقوف",
    },
  },
  labelEditor: {
    title: "تسميات واجهة المتجر",
    description: "خصّص النصوص التي يراها العميل في القائمة والمنتج والسلة. لكل لغة قيمة مستقلة.",
    hint: "اترك الحقل فارغًا أو مكوّنًا من مسافات لوراثة تسمية نكمل في اللغة نفسها. لا تُحفظ التغييرات قبل الضغط على حفظ الإعدادات.",
    defaultLabel: "الافتراضي",
    restore: "استعادة الافتراضي",
    restoreAll: "استعادة جميع المسميات",
    restored: "تمت استعادة المسميات في النموذج. اضغط حفظ الإعدادات لتطبيقها.",
    previewTitle: "معاينة المسودة",
    previewHint: "معاينة محلية للنموذج فقط. لا ترسل إلى البوت ولا تغيّر الإعداد المنشور قبل الحفظ.",
    surfaces: { home: "الرئيسية", product: "المنتج", cart: "السلة" },
    languages: { ar: "العربية", en: "English" },
    names: {
      browse: "التصفح وكل المنتجات",
      categories: "التصنيفات",
      search: "البحث عن منتج",
      offers: "العروض",
      productDetails: "تفاصيل المنتج",
      fullDescription: "مدخل الوصف الكامل",
      cart: "السلة",
      addToCart: "الإضافة إلى السلة",
      orders: "طلباتي",
      askSeller: "اسأل البائع",
      checkoutStart: "بدء إتمام الطلب",
    },
  },
  setup: {
    title: "إعداد المتجر",
    description: "أدخل بيانات واجهة المتجر بالعربية والإنجليزية. تظهر هذه البيانات للعميل في المعاينة وقناة البيع.",
    nameAr: "اسم المتجر بالعربية",
    nameEn: "اسم المتجر بالإنجليزية",
    greetingAr: "ترحيب المتجر بالعربية",
    greetingEn: "ترحيب المتجر بالإنجليزية",
    supportPhone: "هاتف الدعم",
    defaultLocale: "اللغة الافتراضية",
    currency: "العملة",
    cover: "غلاف المتجر",
    coverHint: "صورة PNG أو JPEG أو WebP بحجم أقصى 2 ميجابايت.",
    save: "حفظ الإعدادات",
    saved: "تم حفظ إعدادات المتجر.",
    draftNotice: "المتجر في وضع الإعداد. المعاينة متاحة لك فقط، ولا تظهر للعملاء قبل التفعيل.",
    suspendedNotice: "المتجر موقوف. يمكنك مراجعة البيانات فقط.",
    previewNote: "المعاينة تستخدم نفس بيانات المنتجات المنشورة التي ستعرض للعميل.",
    advancedTitle: "خيارات متقدمة",
    advancedHint: "اللغة الافتراضية للمتجر، أزرار الرئيسية في تيليجرام، ومستلم استفسارات المنتجات.",
  },
  zones: {
    title: "مناطق الشحن والرسوم",
    description: "أضف مناطق الشحن التجريبية والرسوم الثابتة لكل منطقة.",
    nameAr: "اسم المنطقة بالعربية",
    nameEn: "اسم المنطقة بالإنجليزية",
    fee: "رسوم الشحن",
    destinations: "المحافظات أو المدن المشمولة",
    destinationsHint: "افصل الأسماء بفواصل. مثال: الإسكندرية، البحيرة. يستخدمها البوت للبحث داخل هذا النطاق.",
    enabled: "متاحة للعملاء",
    addTitle: "منطقة شحن جديدة",
    add: "إضافة منطقة",
    addZoneAction: "إضافة منطقة شحن",
    noZones: "لا توجد مناطق شحن بعد.",
    saveZone: "حفظ المنطقة",
    saved: "تم حفظ منطقة الشحن.",
    disabledNote: "المناطق المعطلة لا تظهر في المعاينة.",
  },
  categories: {
    title: "الأقسام",
    description: "أقسام مسطحة داخل المتجر. القسم المعطل يخفي منتجاته من معاينة العميل.",
    nameAr: "اسم القسم بالعربية",
    nameEn: "اسم القسم بالإنجليزية",
    slug: "رابط القسم",
    addTitle: "قسم جديد",
    add: "إضافة قسم",
    noCategories: "لا توجد أقسام بعد.",
    enable: "تفعيل",
    disable: "تعطيل",
    statusChanged: "تم تحديث حالة القسم.",
    fromProductTitle: "أنشئ القسم ثم عُد إلى مسودة المنتج",
    fromProductHint: "احتفظنا بمدخلات المنتج غير المحفوظة. بعد إضافة القسم استخدم زر العودة أدناه لإكمال المنتج.",
    backToProductDraft: "العودة إلى مسودة المنتج",
  },
  products: {
    title: "المنتجات",
    description: "كل منتج له صنف افتراضي واحد ومخزون واحد. أنشئ مسودة ثم راجعها وانشرها.",
    createTitle: "منتج جديد",
    empty: "لا توجد منتجات بعد.",
    nameAr: "اسم المنتج بالعربية",
    nameEn: "اسم المنتج بالإنجليزية",
    slug: "رابط المنتج",
    descriptionAr: "الوصف بالعربية",
    descriptionEn: "الوصف بالإنجليزية",
    category: "القسم",
    price: "السعر",
    stock: "المخزون المتاح",
    image: "صورة المنتج",
    create: "إنشاء مسودة",
    creating: "جارٍ إنشاء المسودة…",
    noCategory: "أنشئ قسمًا أولًا.",
    nextStepTitle: "الخطوة التالية",
    noCategoryTitle: "لا يمكن حفظ المنتج قبل وجود قسم",
    addCategoryAction: "إضافة قسم",
    addCategoryAndContinue: "إضافة قسم والمتابعة",
    noCategoryHint: "اكتب تفاصيل المنتج أولًا، ثم أنشئ قسمًا وارجع لإكماله. نحتفظ بمدخلاتك غير الحساسة في هذا التبويب.",
    draftRestored: "استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.",
    openProduct: "تعديل المنتج",
    columns: "الحالة والسعر والمخزون",
  },
  product: {
    title: "تعديل المنتج",
    description: "احفظ التعديلات أو انشر المنتج. يتم رفض التعديل إذا تغيّر المنتج في نافذة أخرى.",
    nameAr: "اسم المنتج بالعربية",
    nameEn: "اسم المنتج بالإنجليزية",
    slug: "رابط المنتج",
    descriptionAr: "الوصف بالعربية",
    descriptionEn: "الوصف بالإنجليزية",
    category: "القسم",
    price: "السعر",
    stock: "المخزون المتاح",
    save: "حفظ التعديلات",
    saved: "تم حفظ المنتج.",
    publish: "نشر المنتج",
    publishing: "جارٍ النشر…",
    publishedNotice: "المنتج منشور ويظهر في معاينة العميل.",
    archivedNotice: "المنتج مؤرشف ولا يظهر في معاينة العميل.",
    archive: "أرشفة المنتج",
    archiving: "جارٍ الأرشفة…",
    confirmArchive: "هل تريد أرشفة هذا المنتج؟ سيختفي من معاينة العميل.",
    image: "صورة المنتج",
    replaceImage: "استبدال الصورة",
    removeImage: "إزالة الصورة",
    revision: "إصدار المنتج",
    publishHint: "لا يمكن نشر منتج داخل قسم معطل.",
    archivedHint: "يمكنك إعادة نشر المنتج المؤرشف، لكن لا يمكن تعديل بياناته قبل ذلك.",
    saveFirst: "احفظ التعديلات أولًا قبل النشر أو الأرشفة.",
    statusTitle: "حالة المنتج",
    draftVisibility: "مسودة: تظهر لك فقط في لوحة التاجر، ولا تظهر للعميل في المعاينة حتى تنشرها.",
    publishedVisibility: "منشور: يظهر الآن في معاينة المتجر. يراه العميل في قناة البيع بعد تفعيل المتجر وربط القناة.",
    previewAction: "عرض في معاينة المتجر",
    nextActionDraft: "الخطوة التالية: احفظ التعديلات إن لزم، ثم انشر المنتج ليظهر في المعاينة.",
  },
  preview: {
    title: "معاينة واجهة المتجر",
    notice: "هذه معاينة خاصة بالتاجر. لا توجد قناة بيع متصلة بعد.",
    back: "العودة إلى إعداد المتجر",
    support: "الدعم",
    zones: "الشحن",
    noZones: "لا توجد مناطق شحن مفعلة.",
    empty: "لا توجد منتجات منشورة بعد.",
    categoryFallback: "منتجات",
    localeSwitch: "English",
    stock: "متوفر",
    outOfStock: "غير متوفر",
    suspended: "المتجر موقوف.",
    notFound: "المتجر غير موجود.",
    buyerView: "واجهة العميل",
    language: "لغة المعاينة",
    storeLanguage: "لغة المتجر الافتراضية",
    languageNote: "لغة المعاينة مستقلة عن لغة لوحة التاجر، وتغييرها لا يغيّر إعدادات المتجر.",
    switchLanguage: { ar: "معاينة بالعربية", en: "معاينة بالإنجليزية" },
    currency: "العملة",
    currencyName: "الجنيه المصري",
    menuTitle: "قائمة المتجر",
    cartTitle: "سلة الطلب",
  },
};

const en: CatalogCopy = {
  common: {
    save: "Save",
    saving: "Saving…",
    saved: "Saved.",
    add: "Add",
    adding: "Adding…",
    cancel: "Cancel",
    back: "Back",
    preview: "Preview store",
    open: "Open store",
    remove: "Remove",
    upload: "Upload image",
    uploading: "Uploading image…",
    edit: "Edit",
    currency: "Egyptian pound",
    noValue: "Not set",
    next: "Next",
    previous: "Previous",
    fieldErrors: {
      nameAr: "Enter the Arabic product name (1–80 characters).",
      nameEn: "Enter the English product name (1–80 characters).",
      slug: "Use lowercase English letters, numbers and hyphens, like classic-tea.",
      descriptionAr: "Check the Arabic description; it must be 1000 characters or fewer.",
      descriptionEn: "Check the English description; it must be 1000 characters or fewer.",
      categoryId: "Choose a category that belongs to this store.",
      priceMinor: "Enter a price greater than zero with at most two decimals.",
      onHand: "Enter a whole number of items, zero or more.",
      imageMediaId: "Upload the image again or remove the current image.",
    },
  },
  labels: {
    productStatus: {
      draft: "Draft",
      published: "Published",
      archived: "Archived",
    },
    locale: {
      ar: "العربية",
      en: "English",
    },
    enabled: "Enabled",
    disabled: "Disabled",
    storeStatus: {
      draft: "Setup",
      active: "Active",
      suspended: "Suspended",
    },
  },
  labelEditor: {
    title: "Storefront labels",
    description: "Customize the wording buyers see in the menu, product and cart. Arabic and English are independent.",
    hint: "Leave a field empty or whitespace-only to inherit Nokmel's wording in that language. Changes are not saved until you press Save settings.",
    defaultLabel: "Default",
    restore: "Restore default",
    restoreAll: "Restore all labels",
    restored: "The form labels were restored. Press Save settings to apply them.",
    previewTitle: "Draft preview",
    previewHint: "A local preview of this form only. It is not sent to the bot and does not change published settings before saving.",
    surfaces: { home: "Home", product: "Product", cart: "Cart" },
    languages: { ar: "العربية", en: "English" },
    names: {
      browse: "Browse and all products",
      categories: "Categories",
      search: "Product search",
      offers: "Offers",
      productDetails: "Product details",
      fullDescription: "Full description entry",
      cart: "Cart",
      addToCart: "Add to cart",
      orders: "My orders",
      askSeller: "Ask seller",
      checkoutStart: "Start checkout",
    },
  },
  setup: {
    title: "Store setup",
    description: "Add the storefront details in Arabic and English. Buyers see this data in the preview and sales channel.",
    nameAr: "Store name in Arabic",
    nameEn: "Store name in English",
    greetingAr: "Store greeting in Arabic",
    greetingEn: "Store greeting in English",
    supportPhone: "Support phone",
    defaultLocale: "Default locale",
    currency: "Currency",
    cover: "Store cover",
    coverHint: "PNG, JPEG or WebP image up to 2 MB.",
    save: "Save settings",
    saved: "Store settings saved.",
    draftNotice: "The store is in setup mode. The preview is visible to you only and is not shown to buyers before activation.",
    suspendedNotice: "The store is suspended. You can review the data only.",
    previewNote: "The preview uses the same published product projection that buyers will see.",
    advancedTitle: "Advanced options",
    advancedHint: "The store's default language, the Telegram home buttons, and the product inquiry recipient.",
  },
  zones: {
    title: "Pilot shipping zones and fees",
    description: "Add pilot shipping zones and a flat fee for each zone.",
    nameAr: "Zone name in Arabic",
    nameEn: "Zone name in English",
    fee: "Shipping fee",
    destinations: "Covered governorates or cities",
    destinationsHint: "Separate names with commas, for example Alexandria, Beheira. The bot uses them to match this zone.",
    enabled: "Available to buyers",
    addTitle: "New shipping zone",
    add: "Add zone",
    addZoneAction: "Add a shipping zone",
    noZones: "No shipping zones yet.",
    saveZone: "Save zone",
    saved: "Shipping zone saved.",
    disabledNote: "Disabled zones are hidden from the preview.",
  },
  categories: {
    title: "Categories",
    description: "Flat categories inside the store. A disabled category hides its products from the buyer preview.",
    nameAr: "Category name in Arabic",
    nameEn: "Category name in English",
    slug: "Category link",
    addTitle: "New category",
    add: "Add category",
    noCategories: "No categories yet.",
    enable: "Enable",
    disable: "Disable",
    statusChanged: "Category status updated.",
    fromProductTitle: "Create the category, then return to the product draft",
    fromProductHint: "We kept your unsaved product inputs. After adding the category, use the return button below to finish the product.",
    backToProductDraft: "Return to product draft",
  },
  products: {
    title: "Products",
    description: "Each product has one default SKU and one stock row. Create a draft, review it, then publish.",
    createTitle: "New product",
    empty: "No products yet.",
    nameAr: "Product name in Arabic",
    nameEn: "Product name in English",
    slug: "Product link",
    descriptionAr: "Description in Arabic",
    descriptionEn: "Description in English",
    category: "Category",
    price: "Price",
    stock: "On-hand stock",
    image: "Product image",
    create: "Create draft",
    creating: "Creating draft…",
    noCategory: "Create a category first.",
    nextStepTitle: "Next step",
    noCategoryTitle: "The product cannot be saved before a category exists",
    addCategoryAction: "Add category",
    addCategoryAndContinue: "Add category and continue",
    noCategoryHint: "Write the product details first, then create a category and come back. We keep your non-sensitive inputs in this tab.",
    draftRestored: "We restored your unsaved product draft. Continue where you left off.",
    openProduct: "Edit product",
    columns: "Status, price and stock",
  },
  product: {
    title: "Edit product",
    description: "Save changes or publish the product. An edit is rejected if the product changed in another window.",
    nameAr: "Product name in Arabic",
    nameEn: "Product name in English",
    slug: "Product link",
    descriptionAr: "Description in Arabic",
    descriptionEn: "Description in English",
    category: "Category",
    price: "Price",
    stock: "On-hand stock",
    save: "Save changes",
    saved: "Product saved.",
    publish: "Publish product",
    publishing: "Publishing…",
    publishedNotice: "The product is published and appears in the buyer preview.",
    archivedNotice: "The product is archived and is hidden from the buyer preview.",
    archive: "Archive product",
    archiving: "Archiving…",
    confirmArchive: "Archive this product? It will disappear from the buyer preview.",
    image: "Product image",
    replaceImage: "Replace image",
    removeImage: "Remove image",
    revision: "Product revision",
    publishHint: "A product in a disabled category cannot be published.",
    archivedHint: "You can publish an archived product again, but you cannot edit it before that.",
    saveFirst: "Save your changes before publishing or archiving.",
    statusTitle: "Product status",
    draftVisibility: "Draft: only you can see it in the merchant dashboard. It does not appear in the buyer preview until you publish it.",
    publishedVisibility: "Published: it now appears in the store preview. Customers see it in the sales channel after the store is active and a channel is connected.",
    previewAction: "View in store preview",
    nextActionDraft: "Next: save any changes, then publish the product so it appears in the preview.",
  },
  preview: {
    title: "Storefront preview",
    notice: "This is a merchant-only preview. No sales channel is connected yet.",
    back: "Back to store setup",
    support: "Support",
    zones: "Shipping",
    noZones: "No enabled shipping zones.",
    empty: "No published products yet.",
    categoryFallback: "Products",
    localeSwitch: "العربية",
    stock: "In stock",
    outOfStock: "Out of stock",
    suspended: "The store is suspended.",
    notFound: "The store was not found.",
    buyerView: "Buyer view",
    language: "Preview language",
    storeLanguage: "Store default language",
    languageNote: "The preview language is independent of the merchant dashboard language. Changing it does not change store settings.",
    switchLanguage: { ar: "Preview in Arabic", en: "Preview in English" },
    currency: "Currency",
    currencyName: "Egyptian pound",
    menuTitle: "Store menu",
    cartTitle: "Your cart",
  },
};

export const catalogCopy: Record<Locale, CatalogCopy> = { ar, en };
