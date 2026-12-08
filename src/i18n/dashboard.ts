import type { Locale } from "./locale";

export type DashboardCopy = {
  nav: {
    label: string;
    home: string;
    orders: string;
    conversations: string;
    products: string;
    settings: string;
  };
  header: {
    skipToContent: string;
    backToStores: string;
    account: string;
  };
  home: {
    title: string;
    description: string;
    readOnly: string;
    setup: {
      nextStepTitle: string;
      stepsTitle: string;
      allRequiredDone: string;
      activationNote: string;
      optional: string;
      done: string;
      identity: { label: string; detail: string; action: string };
      catalog: { label: string; detailNoCategory: string; detailHasCategory: string; actionAddCategory: string; actionAddProduct: string };
      storefrontBot: { label: string; detail: string; action: string };
      botState: { connected: string; linking: string; unlinked: string };
      preview: { label: string; detail: string; action: string };
      notificationBot: { label: string; detail: string; set: string; unset: string };
    };
    attention: {
      title: string;
      orders: { label: string; detail: string; action: string };
      transfers: { label: string; detail: string; action: string };
      emptyTitle: string;
      emptyDetail: string;
      emptyPrimary: string;
      calmTitle: string;
      calmDetail: string;
      calmAction: string;
    };
  };
  settings: {
    title: string;
    description: string;
    salesProcess: { title: string; description: string };
    storefront: { title: string; description: string };
    telegram: { title: string; description: string };
    payments: { title: string; description: string };
    shipping: { title: string; description: string };
  };
  notFound: { title: string; body: string; back: string };
  pages: {
    salesProcess: { title: string; description: string };
    storefront: { title: string; description: string };
    telegram: { title: string; description: string };
    payments: { title: string; description: string };
    shipping: { title: string; description: string };
  };
};

const ar: DashboardCopy = {
  nav: {
    label: "التنقل في المتجر",
    home: "الرئيسية",
    orders: "الطلبات",
    conversations: "المحادثات",
    products: "المنتجات",
    settings: "متجري",
  },
  header: {
    skipToContent: "تخطَّ إلى المحتوى",
    backToStores: "متاجري",
    account: "الحساب",
  },
  home: {
    title: "الرئيسية",
    description: "إدارة المتجر وقنوات البيع من هذه المساحة.",
    readOnly: "المتجر موقوف. يمكنك مراجعة البيانات فقط.",
    setup: {
      nextStepTitle: "الخطوة التالية",
      stepsTitle: "خطوات الإعداد",
      allRequiredDone: "اكتملت خطوات الإعداد. راجع المعاينة واختبر المتجر.",
      activationNote: "تفعيل المتجر للبيع قرار مراجعة مستقل، ولا يتم من هذه القائمة.",
      optional: "اختياري",
      done: "مكتملة",
      identity: {
        label: "هوية المتجر",
        detail: "الاسم والترحيب ورقم الدعم بالعربية والإنجليزية.",
        action: "أكمل هوية المتجر",
      },
      catalog: {
        label: "قسم ومنتج منشور",
        detailNoCategory: "أنشئ قسمًا أولًا، ثم أضف منتجًا وانشره ليظهر في المعاينة.",
        detailHasCategory: "أضف منتجًا وانشره ليظهر في المعاينة.",
        actionAddCategory: "إضافة قسم",
        actionAddProduct: "إضافة منتج",
      },
      storefrontBot: {
        label: "بوت المتجر متصل",
        detail: "اربط بوت تيليجرام ليتصفح المشترون المتجر ويقدموا الطلبات.",
        action: "ربط بوت المتجر",
      },
      botState: {
        connected: "متصل",
        linking: "بانتظار تأكيد الربط",
        unlinked: "غير مربوط",
      },
      preview: {
        label: "معاينة واختبار",
        detail: "راجع شكل المتجر كما سيراه المشتري.",
        action: "افتح المعاينة",
      },
      notificationBot: {
        label: "بوت الإشعارات",
        detail: "إشعارات تيليجرام لك عند ورود طلب أو تحويل.",
        set: "مربوط",
        unset: "غير مربوط",
      },
    },
    attention: {
      title: "يحتاج تدخلك",
      orders: {
        label: "طلبات تحتاج إجراءً",
        detail: "طلبات بانتظار قبول أو دفع أو خطوة تنفيذ.",
        action: "فتح الطلبات",
      },
      transfers: {
        label: "تحويلات بانتظار المراجعة",
        detail: "إثباتات تحويل أرسلها المشترون وتنتظر قرارك.",
        action: "مراجعة التحويلات",
      },
      emptyTitle: "ابدأ باستقبال الطلبات",
      emptyDetail: "أضف منتجًا منشورًا ليظهر في المتجر، ثم تابع طلباتك هنا.",
      emptyPrimary: "إضافة منتج",
      calmTitle: "لا شيء يحتاج تدخلك الآن",
      calmDetail: "كل الطلبات الحالية لا تنتظر قرارًا منك. ستظهر هنا أي طلبات أو تحويلات جديدة تحتاج إجراءً.",
      calmAction: "عرض كل الطلبات",
    },
  },
  settings: {
    title: "متجري",
    description: "اختر الإعداد الذي تريد فتحه. كل إعداد في صفحته الخاصة.",
    salesProcess: {
      title: "طريقة البيع والتنفيذ",
      description: "التوصيل أو الاستلام من المتجر، حقول العميل، والكمية.",
    },
    storefront: {
      title: "هوية المتجر والواجهة",
      description: "الاسم والترحيب واللغة والغلاف وأزرار تيليجرام المتقدمة.",
    },
    telegram: {
      title: "بوتات تيليجرام",
      description: "بوت المتجر وبوت الإشعارات: الحالة والربط والمتابعة.",
    },
    payments: {
      title: "الدفع",
      description: "الدفع عند الاستلام والمحفظة اليدوية.",
    },
    shipping: {
      title: "مناطق الشحن",
      description: "مناطق التوصيل ورسومها.",
    },
  },
  notFound: {
    title: "الصفحة غير متاحة",
    body: "الرابط غير صحيح، أو الصفحة غير متاحة لحسابك.",
    back: "العودة إلى متاجري",
  },
  pages: {
    salesProcess: {
      title: "طريقة البيع والتنفيذ",
      description: "اختر كيف يستلم المشتري طلبه، وحدّد الحقول والكمية قبل الحفظ.",
    },
    storefront: {
      title: "هوية المتجر والواجهة",
      description: "بيانات واجهة المتجر بالعربية والإنجليزية، مع خيارات أزرار تيليجرام.",
    },
    telegram: {
      title: "بوتات تيليجرام",
      description: "اربط بوت المتجر وبوت الإشعارات وتابع حالة كل منهما.",
    },
    payments: {
      title: "الدفع",
      description: "وسائل الدفع المتاحة للمشترين.",
    },
    shipping: {
      title: "مناطق الشحن",
      description: "مناطق التوصيل والرسوم المطبقة على الطلبات.",
    },
  },
};

const en: DashboardCopy = {
  nav: {
    label: "Store navigation",
    home: "Home",
    orders: "Orders",
    conversations: "Conversations",
    products: "Products",
    settings: "My store",
  },
  header: {
    skipToContent: "Skip to content",
    backToStores: "My stores",
    account: "Account",
  },
  home: {
    title: "Home",
    description: "Manage the store and its sales channels from this workspace.",
    readOnly: "The store is suspended. You can review data only.",
    setup: {
      nextStepTitle: "Next step",
      stepsTitle: "Setup steps",
      allRequiredDone: "Setup steps are complete. Review the preview and test the store.",
      activationNote: "Activating the store for selling is a separate review decision, not made from this list.",
      optional: "Optional",
      done: "Done",
      identity: {
        label: "Store identity",
        detail: "Name, greeting and support phone in Arabic and English.",
        action: "Complete store identity",
      },
      catalog: {
        label: "Category and published product",
        detailNoCategory: "Create a category first, then add a product and publish it to appear in the preview.",
        detailHasCategory: "Add a product and publish it to appear in the preview.",
        actionAddCategory: "Add category",
        actionAddProduct: "Add product",
      },
      storefrontBot: {
        label: "Store bot connected",
        detail: "Link a Telegram bot so buyers can browse the store and place orders.",
        action: "Link the store bot",
      },
      botState: {
        connected: "Connected",
        linking: "Waiting for link confirmation",
        unlinked: "Not linked",
      },
      preview: {
        label: "Preview and test",
        detail: "Review the store as buyers will see it.",
        action: "Open the preview",
      },
      notificationBot: {
        label: "Notification bot",
        detail: "Telegram alerts for you when an order or transfer arrives.",
        set: "Linked",
        unset: "Not linked",
      },
    },
    attention: {
      title: "Needs your attention",
      orders: {
        label: "Orders that need action",
        detail: "Orders waiting for acceptance, payment or a fulfillment step.",
        action: "Open orders",
      },
      transfers: {
        label: "Transfers awaiting review",
        detail: "Transfer proofs submitted by buyers and waiting for your decision.",
        action: "Review transfers",
      },
      emptyTitle: "Start receiving orders",
      emptyDetail: "Add a published product so it appears in the store, then follow your orders here.",
      emptyPrimary: "Add product",
      calmTitle: "Nothing needs you right now",
      calmDetail: "None of your current orders is waiting on a decision. New orders or transfers that need action will show up here.",
      calmAction: "View all orders",
    },
  },
  settings: {
    title: "My store",
    description: "Choose the setting you want to open. Each setting lives on its own page.",
    salesProcess: {
      title: "Sales process & fulfillment",
      description: "Delivery or store pickup, customer fields and quantity.",
    },
    storefront: {
      title: "Store identity & storefront",
      description: "Name, greeting, language, cover and advanced Telegram buttons.",
    },
    telegram: {
      title: "Telegram bots",
      description: "Store bot and notification bot: status, linking and follow-up.",
    },
    payments: {
      title: "Payments",
      description: "Cash on delivery and the manual wallet.",
    },
    shipping: {
      title: "Shipping zones",
      description: "Delivery zones and their fees.",
    },
  },
  notFound: {
    title: "Page not available",
    body: "The link is wrong, or the page isn't available to your account.",
    back: "Back to my stores",
  },
  pages: {
    salesProcess: {
      title: "Sales process & fulfillment",
      description: "Choose how buyers receive their order, and set fields and quantity before saving.",
    },
    storefront: {
      title: "Store identity & storefront",
      description: "Storefront data in Arabic and English, with Telegram button options.",
    },
    telegram: {
      title: "Telegram bots",
      description: "Link the store bot and the notification bot and follow up on each.",
    },
    payments: {
      title: "Payments",
      description: "Payment methods available to buyers.",
    },
    shipping: {
      title: "Shipping zones",
      description: "Delivery zones and fees applied to orders.",
    },
  },
};

export const dashboardCopy: Record<Locale, DashboardCopy> = { ar, en };
