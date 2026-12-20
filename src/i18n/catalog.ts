import type { Locale } from "./locale";

type ProductStatus = "draft" | "published" | "archived";

export type CatalogCopy = {
  common: {
    save: string;
    saving: string;
    saved: string;
    editRecovery: { check: string; checking: string; checked: string; retry: string; uncertain: string; review: string; abandoned: string; openLatest: string };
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
    productForm: {
      name: string;
      description: string;
      nameLocale: string;
      descriptionLocale: string;
      contentLocale: string;
      descriptionLanguageOptions: string;
      sameAsName: string;
      automaticCategory: string;
      automaticLink: string;
      addPublish: string;
      saveDraft: string;
      publishRecovery: string;
      saveRecovery: string;
      retry: string;
      recoveryDamaged: string;
      recoveryStorage: string;
      reviewedRecovery: string;
      oldContent: string;
      detailsTitle: string;
      advancedTitle: string;
      advancedHint: string;
      stockUntracked: string;
      stockUntrackedHint: string;
    };
    fieldErrors: {
      name: string;
      description: string;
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
    removeDestination: string;
    destinationConflict: string;
    enabled: string;
    addTitle: string;
    add: string;
    addZoneAction: string;
    createRecovery: { check: string; retry: string; review: string; retryAction: string; verified: string; previousVerified: string; missing: string; storage: string; verifyEntry: string; mismatch: string };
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
    editTitle: string;
    edit: string;
    nameLanguage: string;
    translationOptional: string;
    translationHint: string;
    customizeLink: string;
    automaticLinkHint: string;
    createRecovery: { check: string; checking: string; retry: string; uncertain: string; checked: string; reenter: string; mismatch: string; verify: string; current: string; use: string; review: string; storage: string; disabled: string };
    defaultLocale: "ar" | "en";
    add: string;
    noCategories: string;
    enable: string;
    disable: string;
    statusChanged: string;
    arrange: string;
    doneArranging: string;
    earlier: string;
    later: string;
    orderSaved: string;
    fromProductTitle: string;
    fromProductHint: string;
    backToProductDraft: string;
    backToProducts: string;
  };
  products: {
    title: string;
    description: string;
    createTitle: string;
    createDescription: string;
    backToProducts: string;
    empty: string;
    noImage: string;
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
    addCategoryHere: string;
    categoryAdded: string;
    catalogSearch: { label: string; status: string; all: string; apply: string; reset: string; empty: string };
    noCategoryHint: string;
    draftRestored: string;
    openProduct: string;
    columns: string;
    quantityOnHand: string;
    stockNotTracked: string;
    stockNotTrackedHint: string;
    availability: {
      label: string;
      available: string;
      notPublished: string;
      notForSale: string;
      categoryDisabled: string;
      outOfStock: string;
      archived: string;
    };
  };
  product: {
    title: string;
    description: string;
    nameAr: string;
    nameEn: string;
    slug: string;
    linkChangeHint: string;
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
    operationUnknown: string;
    operationReview: string;
    retryOperation: string;
    reviewOperation: string;
    statusTitle: string;
    draftVisibility: string;
    publishedVisibility: string;
    previewAction: string;
    nextActionDraft: string;
    visibilityTitle: string;
    saleEnabled: string;
    featured: string;
    featuredHint: string;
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
  };
};

const ar: CatalogCopy = {
  common: {
    save: "حفظ",
    saving: "جارٍ الحفظ…",
    saved: "تم الحفظ.",
    editRecovery: {
      check: "تحقّق من آخر نسخة",
      checking: "جارٍ التحقّق…",
      checked: "يمكنك الآن إعادة محاولة حفظ نفس التعديلات. لن نكتب فوق أي تغيير أحدث.",
      retry: "إعادة محاولة الحفظ",
      uncertain: "لم يتأكد الحفظ. تحقّق من آخر نسخة قبل إعادة المحاولة.",
      review: "لا يمكن حفظ هذه المسودة بأمان قبل مراجعة آخر نسخة. تعديلاتك باقية هنا للمقارنة.",
      abandoned: "أُغلقت المسودة. افتح آخر نسخة محفوظة قبل تعديل القسم من جديد.",
      openLatest: "افتح النسخة المحفوظة في تبويب جديد",
    },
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
    productForm: {
      name: "اسم المنتج",
      description: "وصف المنتج",
      nameLocale: "لغة الاسم",
      descriptionLocale: "لغة الوصف",
      contentLocale: "لغة محتوى المنتج",
      descriptionLanguageOptions: "الوصف بلغة مختلفة؟",
      sameAsName: "نفس لغة الاسم",
      automaticCategory: "قسم تلقائي",
      automaticLink: "يُنشأ تلقائيًا",
      addPublish: "إضافة المنتج ونشره",
      saveDraft: "حفظ كمسودة",
      publishRecovery: "تم حفظ المنتج. أعد محاولة النشر أو افتح المنتج لمراجعته.",
      saveRecovery: "لم نتأكد من نتيجة الحفظ. أعد المحاولة للتحقق من نفس المنتج دون إنشاء نسخة ثانية.",
      retry: "إعادة المحاولة",
      recoveryStorage: "تعذّر حفظ تقدّم العملية في هذا التبويب. اسمح للموقع بتخزين البيانات أو وفّر مساحة، ثم أعد المحاولة من هنا.",
      recoveryDamaged: "تعذّر استرجاع نتيجة المحاولة السابقة. راجع قائمة المنتجات قبل بدء محاولة جديدة.",
      reviewedRecovery: "راجعت المنتجات، ابدأ محاولة جديدة",
      oldContent: "المحتوى السابق محفوظ للقراءة حتى تتم مراجعته. يمكنك تعديل السعر وباقي الإعدادات.",
      detailsTitle: "تفاصيل إضافية",
      advancedTitle: "خيارات متقدمة",
      advancedHint: "خيارات عرض إضافية لا تغيّر السعر أو توفر المنتج للبيع.",
      stockUntracked: "المخزون غير متتبّع لهذا المتجر.",
      stockUntrackedHint: "تتبّع المخزون معطّل؛ الكمية لا تحدد توفر المنتج للبيع. تبقى حالة النشر والبيع والقسم هي الفاصل.",
    },
    fieldErrors: {
      name: "أدخل اسمًا للمنتج من 1 إلى 80 حرفًا.",
      description: "الوصف لا يتجاوز 1000 حرف.",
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
    description: "أضف مجموعات الشحن والرسوم الثابتة لكل مجموعة.",
    nameAr: "اسم المجموعة بالعربية",
    nameEn: "اسم المجموعة بالإنجليزية",
    fee: "رسوم الشحن",
    destinations: "الوجهات المشمولة",
    destinationsHint: "اكتب وجهة ثم اضغط Enter لإضافتها، مثل: القاهرة، الجيزة، شبرا الخيمة. يستخدمها المشتري للبحث داخل هذه المجموعة.",
    removeDestination: "إزالة الوجهة",
    destinationConflict: "الوجهة «{destination}» مغطاة بالفعل في مجموعة «{zoneName}». عدّل إحدى المجموعتين أو عطّل واحدة منها قبل الحفظ.",
    enabled: "متاحة للعملاء",
    addTitle: "مجموعة شحن جديدة",
    add: "إضافة مجموعة",
    addZoneAction: "إضافة مجموعة شحن",
    createRecovery: {
      check: "لم يتأكد حفظ المجموعة. تحقّق من آخر نسخة قبل تعديل هذه البيانات أو إعادة الإضافة.",
      retry: "لم يظهر حفظ لهذه المحاولة بعد. يمكنك إعادة إضافة المجموعة بنفس البيانات.",
      review: "تعذّر تأكيد حفظ المجموعة بنفس البيانات. افتح المجموعات المحفوظة للمراجعة؛ لم يتأكد حفظ هذه البيانات.",
      retryAction: "إعادة إضافة نفس المجموعة",
      verified: "تأكد حفظ مجموعة الشحن برسوم {fee}.",
      previousVerified: "عُثر على مجموعة محفوظة من المحاولة السابقة برسوم {fee}.",
      missing: "لم نجد مجموعة محفوظة من المحاولة السابقة. أعد إدخال البيانات الأصلية للتحقق منها قبل إعادة المحاولة.",
      verifyEntry: "تحقّق من البيانات الأصلية",
      mismatch: "هذه البيانات لا تطابق المحاولة السابقة. لم نرسل إضافة جديدة.",
      storage: "تعذّر تجهيز الاستعادة في هذا التبويب. لن تُرسل محاولة جديدة حتى تتاح الاستعادة.",
    },
    noZones: "لا توجد مجموعات شحن بعد.",
    saveZone: "حفظ المجموعة",
    saved: "تم حفظ مجموعة الشحن.",
    disabledNote: "المجموعات المعطلة لا تظهر للمشتري.",
  },
  categories: {
    title: "الأقسام",
    description: "تعطيل القسم يخفيه ويخفي منتجاته عن المشترين دون حذفها. يمكنك تفعيله مجددًا.",
    nameAr: "اسم القسم بالعربية",
    nameEn: "اسم القسم بالإنجليزية",
    slug: "رابط القسم",
    addTitle: "قسم جديد",
    editTitle: "تعديل القسم",
    edit: "تعديل",
    nameLanguage: "لغة اسم القسم",
    translationOptional: "الترجمة (اختيارية)",
    translationHint: "لو ما أضفتش ترجمة، هيظهر اسم القسم نفسه في اللغتين.",
    customizeLink: "تخصيص رابط القسم (اختياري)",
    automaticLinkHint: "اتركه فارغًا لإنشاء الرابط تلقائيًا.",
    createRecovery: {
      check: "تحقّق من إضافة القسم",
      checking: "جارٍ التحقّق…",
      retry: "أعد محاولة إضافة القسم",
      uncertain: "لم نتأكد من إضافة القسم. تحقّق قبل إعادة المحاولة.",
      checked: "القسم لم يظهر بعد. تقدر تعيد نفس المحاولة بدون إنشاء نسخة ثانية.",
      reenter: "القسم لم يظهر. اكتب نفس بيانات المحاولة الأولى عشان تتحقّق وتكمل من غير تكرار.",
      mismatch: "البيانات مش مطابقة للمحاولة الأولى. اكتب الاسم والرابط والحالة زي ما كانت.",
      verify: "تحقّق من البيانات الأصلية",
      current: "القسم المحفوظ حاليًا:",
      use: "استخدم القسم المحفوظ",
      review: "مش ممكن نؤكد نفس المحاولة بأمان. راجع قائمة الأقسام قبل إنشاء قسم مماثل.",
      storage: "لا يمكن حفظ محاولة آمنة في علامة التبويب دي. اسمح بتخزين الجلسة وحمّل الصفحة من جديد.",
      disabled: "اتحفظ القسم، لكنه متعطّل ومش هنختاره للمنتج.",
    },
    defaultLocale: "ar",
    add: "إضافة قسم",
    noCategories: "لا توجد أقسام بعد.",
    enable: "تفعيل",
    disable: "تعطيل",
    statusChanged: "تم تحديث حالة القسم.",
    arrange: "ترتيب الأقسام",
    doneArranging: "إنهاء الترتيب",
    earlier: "نقل لأعلى",
    later: "نقل لأسفل",
    orderSaved: "تم تحديث ترتيب الأقسام.",
    fromProductTitle: "أنشئ القسم ثم عُد إلى مسودة المنتج",
    fromProductHint: "احتفظنا بمدخلات المنتج غير المحفوظة. بعد إضافة القسم استخدم زر العودة أدناه لإكمال المنتج.",
    backToProductDraft: "العودة إلى مسودة المنتج",
    backToProducts: "الرجوع إلى المنتجات",
  },
  products: {
    title: "المنتجات",
    description: "ابحث عن منتج أو أضف منتجًا جديدًا.",
    createTitle: "إضافة منتج",
    createDescription: "أدخل الاسم والسعر. أضف صورة لو تحب، ثم انشر أو احفظ كمسودة.",
    backToProducts: "العودة إلى المنتجات",
    empty: "لا توجد منتجات بعد.",
    noImage: "لا توجد صورة",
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
    addCategoryHere: "أضف قسمًا هنا",
    categoryAdded: "تمت إضافة القسم واختياره لهذا المنتج.",
    catalogSearch: { label: "البحث في المنتجات", status: "حالة النشر", all: "كل الحالات", apply: "بحث", reset: "مسح الفلاتر", empty: "لا توجد منتجات تطابق البحث أو حالة النشر." },
    noCategoryHint: "أضف قسمًا من هنا وأكمل المنتج دون مغادرة الصفحة.",
    draftRestored: "استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.",
    openProduct: "تعديل المنتج",
    columns: "الحالة والسعر والمخزون",
    quantityOnHand: "المخزون على الرف",
    stockNotTracked: "المخزون غير متتبّع",
    stockNotTrackedHint: "تتبّع المخزون معطّل لهذا المتجر؛ الكمية لا تحدد توفر المنتج للبيع.",
    availability: {
      label: "حالة العرض",
      available: "ظاهر للبيع",
      notPublished: "غير منشور بعد",
      notForSale: "البيع متوقف",
      categoryDisabled: "القسم معطّل",
      outOfStock: "نفد المخزون",
      archived: "غير متاح",
    },
  },
  product: {
    title: "تعديل المنتج",
    description: "احفظ التعديلات أو انشر المنتج. يتم رفض التعديل إذا تغيّر المنتج في نافذة أخرى.",
    nameAr: "اسم المنتج بالعربية",
    nameEn: "اسم المنتج بالإنجليزية",
    slug: "رابط المنتج",
    linkChangeHint: "تغيير اسم المنتج لا يغيّر رابطه. عدّل هذا الحقل فقط إذا أردت استبدال الرابط الحالي عند الحفظ.",
    descriptionAr: "الوصف بالعربية",
    descriptionEn: "الوصف بالإنجليزية",
    category: "القسم",
    price: "السعر",
    stock: "المخزون المتاح",
    save: "حفظ التغييرات",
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
    operationUnknown: "لم يصل تأكيد العملية. يمكنك إعادة نفس الطلب دون تكرار التغيير، أو مراجعة النسخة الحالية من المنتج.",
    operationReview: "لا يمكن تأكيد النتيجة من هذه الصفحة. افتح أحدث نسخة من المنتج وقارنها بتعديلاتك المحفوظة هنا قبل أي تغيير جديد.",
    retryOperation: "إعادة نفس الطلب",
    reviewOperation: "مراجعة أحدث نسخة في تبويب جديد",
    statusTitle: "حالة المنتج",
    draftVisibility: "مسودة: تظهر لك فقط في لوحة التاجر، ولا تظهر للعميل في المعاينة حتى تنشرها.",
    publishedVisibility: "منشور: يظهر الآن في معاينة المتجر. يراه العميل في قناة البيع بعد تفعيل المتجر وربط القناة.",
    previewAction: "عرض في معاينة المتجر",
    nextActionDraft: "الخطوة التالية: احفظ التعديلات إن لزم، ثم انشر المنتج ليظهر في المعاينة.",
    visibilityTitle: "ظهور المنتج وبيعه",
    saleEnabled: "متاح للبيع",
    featured: "أبرز المنتج في العروض",
    featuredHint: "الإبراز لا يغيّر سعر المنتج.",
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
  },
};

const en: CatalogCopy = {
  common: {
    save: "Save",
    saving: "Saving…",
    saved: "Saved.",
    editRecovery: {
      check: "Check saved version",
      checking: "Checking…",
      checked: "You can now retry the same changes. A newer change won’t be overwritten.",
      retry: "Retry save",
      uncertain: "The save wasn’t confirmed. Check the saved version before retrying.",
      review: "Review the latest saved version before saving. Your edits are still here to compare.",
      abandoned: "Draft closed. Open the saved version before editing this category again.",
      openLatest: "Open saved version in a new tab",
    },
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
    productForm: {
      name: "Product name",
      description: "Product description",
      nameLocale: "Name language",
      descriptionLocale: "Description language",
      contentLocale: "Product content language",
      descriptionLanguageOptions: "Description in a different language?",
      sameAsName: "Same as the name",
      automaticCategory: "Automatic category",
      automaticLink: "Generated automatically",
      addPublish: "Add and publish",
      saveDraft: "Save as draft",
      publishRecovery: "Your product was saved. Retry publication or open the product to review it.",
      saveRecovery: "The save hasn’t been confirmed. Retry to check the same product without creating another.",
      retry: "Retry",
      recoveryStorage: "This tab could not save your progress. Allow site storage or free up space, then retry here.",
      recoveryDamaged: "The last save could not be recovered. Check your products before starting another attempt.",
      reviewedRecovery: "I checked my products; start a new attempt",
      oldContent: "Previous content is read-only until reviewed. You can still change prices and other settings.",
      detailsTitle: "Additional details",
      advancedTitle: "Advanced options",
      advancedHint: "Extra display options. They do not change the price or whether the product is available for sale.",
      stockUntracked: "Inventory is not tracked for this store.",
      stockUntrackedHint: "Inventory tracking is off; quantity does not determine whether the product is available to buy. Publication, sale and category state still apply.",
    },
    fieldErrors: {
      name: "Enter a product name (1–80 characters).",
      description: "Use at most 1,000 characters for the description.",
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
    title: "Shipping groups and fees",
    description: "Add shipping groups and one flat fee per group.",
    nameAr: "Group name in Arabic",
    nameEn: "Group name in English",
    fee: "Shipping fee",
    destinations: "Covered destinations",
    destinationsHint: "Type a destination and press Enter to add it, for example Cairo, Giza, Shubra El Kheima. Buyers use them to search this group.",
    removeDestination: "Remove destination",
    destinationConflict: "Destination “{destination}” is already covered by “{zoneName}”. Edit or disable one of the groups before saving.",
    enabled: "Available to buyers",
    addTitle: "New shipping group",
    add: "Add group",
    addZoneAction: "Add a shipping group",
    createRecovery: {
      check: "The add wasn’t confirmed. Check the saved version before changing or retrying this group.",
      retry: "No saved group was found for this attempt yet. You can retry the same group.",
      review: "Couldn’t confirm this group with the original values. Open the saved groups to review. These values weren’t confirmed.",
      retryAction: "Retry adding the same group",
      verified: "Shipping group saved with a verified fee of {fee}.",
      previousVerified: "A saved shipping group from the previous attempt was found with a fee of {fee}.",
      missing: "No saved group from the previous attempt was found. Re-enter the original values to check them before retrying.",
      verifyEntry: "Check the original values",
      mismatch: "These values do not match the previous attempt. No new group was sent.",
      storage: "Recovery couldn’t be set up in this tab. A new request won’t be sent until recovery is available.",
    },
    noZones: "No shipping groups yet.",
    saveZone: "Save group",
    saved: "Shipping group saved.",
    disabledNote: "Disabled groups are hidden from buyers.",
  },
  categories: {
    title: "Categories",
    description: "Disabling a category hides it and its products from shoppers without deleting them. You can enable it again.",
    nameAr: "Category name in Arabic",
    nameEn: "Category name in English",
    slug: "Category link",
    addTitle: "New category",
    editTitle: "Edit category",
    edit: "Edit",
    nameLanguage: "Category name language",
    translationOptional: "Translation (optional)",
    translationHint: "If you leave the translation blank, shoppers see the same category name in either language.",
    customizeLink: "Customize category link (optional)",
    automaticLinkHint: "Leave blank to create a link automatically.",
    createRecovery: {
      check: "Check category creation",
      checking: "Checking…",
      retry: "Retry adding the category",
      uncertain: "We couldn’t confirm the category was added. Check before trying again.",
      checked: "The category hasn’t appeared yet. You can retry the same attempt without creating a duplicate.",
      reenter: "The category hasn’t appeared. Enter the original details to check again without creating a duplicate.",
      mismatch: "These details don’t match the first attempt. Enter the original name, link and status.",
      verify: "Verify original details",
      current: "Currently saved category:",
      use: "Use saved category",
      review: "We couldn’t confirm this exact attempt safely. Review Categories before creating a similar category.",
      storage: "This tab can’t retain a safe recovery marker. Allow session storage and reload before adding a category.",
      disabled: "The category was saved, but it is disabled and won’t be selected for this product.",
    },
    defaultLocale: "en",
    add: "Add category",
    noCategories: "No categories yet.",
    enable: "Enable",
    disable: "Disable",
    statusChanged: "Category status updated.",
    arrange: "Reorder categories",
    doneArranging: "Done reordering",
    earlier: "Move up",
    later: "Move down",
    orderSaved: "Category order updated.",
    fromProductTitle: "Create the category, then return to the product draft",
    fromProductHint: "We kept your unsaved product inputs. After adding the category, use the return button below to finish the product.",
    backToProductDraft: "Return to product draft",
    backToProducts: "Back to products",
  },
  products: {
    title: "Products",
    description: "Find a product or add a new one.",
    createTitle: "Add product",
    createDescription: "Enter a name and price. Add a photo if you like, then publish or save a draft.",
    backToProducts: "Back to products",
    empty: "No products yet.",
    noImage: "No image",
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
    addCategoryHere: "Add a category here",
    categoryAdded: "Category added and selected for this product.",
    catalogSearch: { label: "Search products", status: "Publication status", all: "All statuses", apply: "Search", reset: "Clear filters", empty: "No products match this search or publication status." },
    noCategoryHint: "Add a category here and finish the product without leaving this page.",
    draftRestored: "We restored your unsaved product draft. Continue where you left off.",
    openProduct: "Edit product",
    columns: "Status, price and stock",
    quantityOnHand: "On-hand stock",
    stockNotTracked: "Stock not tracked",
    stockNotTrackedHint: "Inventory tracking is off for this store; quantity does not determine whether the product is available to buy.",
    availability: {
      label: "Listing state",
      available: "Listed for sale",
      notPublished: "Not published yet",
      notForSale: "Not for sale",
      categoryDisabled: "Category disabled",
      outOfStock: "Out of stock",
      archived: "Unavailable",
    },
  },
  product: {
    title: "Edit product",
    description: "Save changes or publish the product. An edit is rejected if the product changed in another window.",
    nameAr: "Product name in Arabic",
    nameEn: "Product name in English",
    slug: "Product link",
    linkChangeHint: "Renaming this product keeps its link. Edit this field only if you want to replace the current link when you save.",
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
    operationUnknown: "We didn’t receive confirmation. You can retry the same request without repeating the change, or review the current product.",
    operationReview: "We can’t confirm the result from this page. Open the latest product and compare it with the changes still shown here before making a new change.",
    retryOperation: "Retry the same request",
    reviewOperation: "Review latest version in a new tab",
    statusTitle: "Product status",
    draftVisibility: "Draft: only you can see it in the merchant dashboard. It does not appear in the buyer preview until you publish it.",
    publishedVisibility: "Published: it now appears in the store preview. Customers see it in the sales channel after the store is active and a channel is connected.",
    previewAction: "View in store preview",
    nextActionDraft: "Next: save any changes, then publish the product so it appears in the preview.",
    visibilityTitle: "Visibility and sale",
    saleEnabled: "Available for sale",
    featured: "Feature in Offers",
    featuredHint: "Featuring a product keeps its current price.",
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
  },
};

export const catalogCopy: Record<Locale, CatalogCopy> = { ar, en };
