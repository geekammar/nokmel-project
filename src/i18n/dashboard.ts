import type { Locale } from "./locale";

export type DashboardCopy = {
  nav: {
    label: string;
    home: string;
    orders: string;
    conversations: string;
    products: string;
    myStore: string;
  };
  header: {
    skipToContent: string;
    backToStores: string;
    account: string;
    switchStore: string;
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
      botState: { connected: string; "needs-attention": string; linking: string; unlinked: string };
      preview: { label: string; detail: string; action: string };
      notificationBot: { label: string; detail: string; set: string; unset: string };
    };
    attention: {
      title: string;
      conversations: { detail: string; action: string };
      orders: { detail: string; action: string };
      transfers: { detail: string; action: string };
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
    myStore: "متجري",
  },
  header: {
    skipToContent: "تخطَّ إلى المحتوى",
    backToStores: "متاجري",
    account: "الحساب",
    switchStore: "تبديل المتجر",
  },
  home: {
    title: "الرئيسية",
    description: "إدارة المتجر وقنوات البيع من هذه المساحة.",
    readOnly: "المتجر موقوف. يمكنك مراجعة البيانات فقط.",
    setup: {
      nextStepTitle: "الخطوة التالية",
      stepsTitle: "خطوات الإعداد",
      allRequiredDone: "الهوية والكتالوج وبوت المتجر جاهزة. راجع المعاينة واختبر المتجر.",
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
        detailHasCategory: "انشر منتجًا ضمن قسم مفعّل ليظهر في المعاينة.",
        actionAddCategory: "إضافة قسم",
        actionAddProduct: "فتح المنتجات",
      },
      storefrontBot: {
        label: "بوت المتجر متصل",
        detail: "اربط بوت تيليجرام ليتصفح المشترون المتجر ويقدموا الطلبات.",
        action: "فتح إعدادات تيليجرام",
      },
      botState: {
        connected: "متصل",
        "needs-attention": "يحتاج إلى إصلاح",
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
      conversations: {
        detail: "رسائل من العملاء تنتظر ردك.",
        action: "راجع رسائل العملاء",
      },
      orders: {
        detail: "طلبات تحتاج إجراءً، بما فيها التحويلات بانتظار المراجعة.",
        action: "راجع الطلبات",
      },
      transfers: {
        detail: "إثباتات تحويل أرسلها المشترون وتنتظر قرارك.",
        action: "راجع التحويلات",
      },
      emptyDetail: "لم يصل أي طلب بعد. تابع منتجاتك المنشورة للاستعداد لاستقبال الطلبات.",
      emptyPrimary: "إضافة منتج",
      calmTitle: "لا توجد مهام تحتاج تدخلك",
      calmDetail: "ستظهر هنا الطلبات والتحويلات التي تحتاج إجراءً منك.",
      calmAction: "عرض كل الطلبات",
    },
  },
  settings: {
    title: "متجري",
    description: "اختر الإعداد الذي تريد فتحه. كل إعداد في صفحته الخاصة.",
    salesProcess: {
      title: "طريقة البيع والتنفيذ",
      description: "اسم عميل التوصيل، اختيار الكمية، وتتبّع المخزون.",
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
      title: "الشحن والتنفيذ",
      description: "طريقة التنفيذ، حساب رسوم الشحن، مجموعات المناطق وسياسة «منطقة أخرى».",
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
      description: "اسم عميل التوصيل، اختيار الكمية، وتتبّع المخزون. طريقة التنفيذ وأسعار الشحن في صفحة الشحن والتنفيذ.",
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
      title: "الشحن والتنفيذ",
      description: "طريقة التنفيذ، حساب رسوم الشحن، مجموعات المناطق وسياسة «منطقة أخرى».",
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
    myStore: "My store",
  },
  header: {
    skipToContent: "Skip to content",
    backToStores: "My stores",
    account: "Account",
    switchStore: "Switch store",
  },
  home: {
    title: "Home",
    description: "Manage the store and its sales channels from this workspace.",
    readOnly: "The store is suspended. You can review data only.",
    setup: {
      nextStepTitle: "Next step",
      stepsTitle: "Setup steps",
      allRequiredDone: "The store identity, catalog and store bot are ready. Review the preview and test the store.",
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
        detailHasCategory: "Publish a product in an enabled category so it appears in the preview.",
        actionAddCategory: "Add category",
        actionAddProduct: "Open products",
      },
      storefrontBot: {
        label: "Store bot connected",
        detail: "Link a Telegram bot so buyers can browse the store and place orders.",
        action: "Open Telegram settings",
      },
      botState: {
        connected: "Connected",
        "needs-attention": "Needs attention",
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
      conversations: {
        detail: "Customer messages are waiting for your reply.",
        action: "Review customer messages",
      },
      orders: {
        detail: "Orders that need action, including transfers awaiting review.",
        action: "Review orders",
      },
      transfers: {
        detail: "Transfer proofs submitted by buyers and waiting for your decision.",
        action: "Review transfers",
      },
      emptyDetail: "No orders have arrived yet. Check your published products to get ready for orders.",
      emptyPrimary: "Add product",
      calmTitle: "Nothing needs your attention",
      calmDetail: "Orders and transfers that need your action will show up here.",
      calmAction: "View all orders",
    },
  },
  settings: {
    title: "My store",
    description: "Choose the setting you want to open. Each setting lives on its own page.",
    salesProcess: {
      title: "Sales process & fulfillment",
      description: "Delivery customer name, quantity selection and inventory tracking.",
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
      title: "Shipping & fulfillment",
      description: "Fulfillment method, shipping pricing, area groups and the Other-area policy.",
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
      description: "Delivery customer name, quantity selection and inventory tracking. The fulfillment method and shipping pricing live in Shipping & Fulfillment.",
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
      title: "Shipping & fulfillment",
      description: "Fulfillment method, shipping pricing, area groups and the Other-area policy.",
    },
  },
};

export const dashboardCopy: Record<Locale, DashboardCopy> = { ar, en };
