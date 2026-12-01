import type { Locale } from "./locale";

export type DashboardCopy = {
  nav: {
    label: string;
    home: string;
    orders: string;
    products: string;
    settings: string;
  };
  header: {
    skipToContent: string;
    backToStores: string;
  };
  home: {
    title: string;
    description: string;
    readOnly: string;
  };
  settings: {
    title: string;
    description: string;
    storefront: { title: string; description: string };
    telegram: { title: string; description: string };
    payments: { title: string; description: string };
    shipping: { title: string; description: string };
  };
  pages: {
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
    products: "المنتجات",
    settings: "المزيد",
  },
  header: {
    skipToContent: "تخطَّ إلى المحتوى",
    backToStores: "متاجري",
  },
  home: {
    title: "الرئيسية",
    description: "إدارة المتجر وقنوات البيع من هذه المساحة.",
    readOnly: "المتجر موقوف. يمكنك مراجعة البيانات فقط.",
  },
  settings: {
    title: "الإعدادات",
    description: "اختر الإعداد الذي تريد فتحه. كل إعداد في صفحته الخاصة.",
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
  pages: {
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
    products: "Products",
    settings: "More",
  },
  header: {
    skipToContent: "Skip to content",
    backToStores: "My stores",
  },
  home: {
    title: "Home",
    description: "Manage the store and its sales channels from this workspace.",
    readOnly: "The store is suspended. You can review data only.",
  },
  settings: {
    title: "Settings",
    description: "Choose the setting you want to open. Each setting lives on its own page.",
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
  pages: {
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
