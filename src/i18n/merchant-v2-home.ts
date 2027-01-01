import { catalogCopy } from "./catalog";
import { dashboardCopy } from "./dashboard";
import type { Locale } from "./locale";
import { myStoreCopy } from "./my-store";
import { notificationsCopy } from "./notifications";
import { shippingFulfillmentCopy } from "./shipping-fulfillment";
import type {
  MerchantAssistantReadinessState,
  MerchantHomeCopy,
} from "@/ui/merchant-v2";

export function buildMerchantHomeCopy(
  locale: Locale,
  assistantState: MerchantAssistantReadinessState,
): MerchantHomeCopy {
  const ar = locale === "ar";
  const dashboard = dashboardCopy[locale];
  const catalog = catalogCopy[locale];
  const myStore = myStoreCopy[locale];
  const shipping = shippingFulfillmentCopy[locale];
  const assistant = notificationsCopy[locale];

  const assistantStateLabel =
    assistantState === "unconfigured"
      ? assistant.connectionStates.unconfigured
      : assistant.states[assistantState];

  return {
    title: dashboard.home.title,
    statusLabels: catalog.labels.storeStatus,
    intakePausedBadge: ar ? "الطلبات متوقفة" : "Intake paused",
    readOnlyNotice: dashboard.home.readOnly,
    intakePausedTitle: ar ? "استقبال الطلبات متوقف" : "Order intake is paused",
    intakePausedBody: ar
      ? "تشغيل بوت المتجر لا يفتح الطلبات تلقائيًا. يمكنك متابعة الطلبات الحالية وتحديث المنتجات."
      : "Connecting the store bot does not turn on new orders automatically. You can still manage existing orders and products.",
    intakePausedAllowedTitle: ar ? "ما يمكنك إدارته الآن" : "What you can manage now",
    intakePausedProducts: ar ? "تحديث المنتجات والأسعار" : "Update products and prices",
    intakePausedOrders: ar ? "متابعة الطلبات الحالية" : "Manage existing orders",
    suspendedTitle: ar ? "المتجر موقوف — قراءة فقط" : "Store suspended — read only",
    suspendedBody: dashboard.home.readOnly,
    suspendedActionsTitle: ar ? "عرض البيانات" : "Review data",
    suspendedOrders: ar ? "عرض الطلبات السابقة" : "View past orders",
    suspendedProducts: ar ? "عرض كتالوج المنتجات" : "View product catalog",
    contactHelp: myStore.help,
    setup: {
      nextStepTitle: dashboard.home.setup.nextStepTitle,
      stepsTitle: dashboard.home.setup.stepsTitle,
      readyTitle: ar ? "متجرك جاهز للمعاينة" : "Your store is ready to preview",
      readyBody: dashboard.home.setup.allRequiredDone,
      readyNoLaunchNote: dashboard.home.setup.activationNote,
      launchIndependentNote: ar
        ? "يمكنك نشر متجرك الآن. حالة استقبال الطلبات تُدار بشكل مستقل عن نشر المتجر."
        : "You can launch your store now. Order intake is controlled independently from launching.",
      optional: dashboard.home.setup.optional,
      done: dashboard.home.setup.done,
      pending: ar ? "متبقية" : "Pending",
      identity: dashboard.home.setup.identity,
      catalog: dashboard.home.setup.catalog,
      storefrontBot: {
        label: dashboard.home.setup.storefrontBot.label,
        detail: dashboard.home.setup.storefrontBot.detail,
        stateLabel: dashboard.home.setup.storefrontBot.stateLabel,
        stateAction: dashboard.home.setup.storefrontBot.stateAction,
      },
      botState: dashboard.home.setup.botState,
      preview: dashboard.home.setup.preview,
      assistantLabel: assistant.assistantLabel,
      assistantDetail: dashboard.home.setup.notificationBot.detail,
      assistantStateLabel,
      policySummaryTitle: ar ? "ملخص الدفع والتسليم" : "Payment & fulfillment summary",
      policyReview: dashboard.home.setup.checkoutReview,
      paymentsLabel: dashboard.settings.payments.title,
      fulfillmentLabel: dashboard.settings.shipping.title,
      fulfillmentDelivery: shipping.delivery,
      fulfillmentPickup: shipping.pickup,
      codLabel: myStore.cod,
      walletLabel: myStore.wallet,
      noPaymentLabel: myStore.noPayment,
      pickupBlockedLabel: myStore.pickupBlocked,
      pickupPolicyNote: ar
        ? "يتطلب محفظة يدوية جاهزة فقط، بدون دفع عند الاستلام أو رسوم شحن."
        : "Uses a ready manual wallet only, with no COD or shipping fees.",
      deliveryPolicyNote: ar
        ? "تُطبّق سياسة الشحن ووسائل الدفع المفعّلة لهذا المتجر."
        : "Uses this store's configured shipping policy and enabled payment methods.",
      assistantOptionalNote: ar ? "منفصل عن بوت المتجر" : "Separate from store bot",
    },
    attention: {
      title: dashboard.home.attention.title,
      caption: ar ? "راجع العناصر التالية حسب الأولوية:" : "Review the items below by priority:",
      independentCountsNote: ar
        ? "كل عدد مستقل عن الآخر؛ قد تظهر الطلبات التي تنتظر مراجعة تحويل ضمن الطلبات التي تحتاج إجراء."
        : "Each count is independent; orders awaiting transfer review may also appear in orders needing action.",
      transfers: {
        action: dashboard.home.attention.transfers.action,
        detail: dashboard.home.attention.transfers.detail,
      },
      orders: {
        action: dashboard.home.attention.orders.action,
        detail: dashboard.home.attention.orders.detail,
      },
      conversations: {
        action: dashboard.home.attention.conversations.action,
        detail: dashboard.home.attention.conversations.detail,
      },
      emptyTitle: ar ? "لم تصلك طلبات بعد" : "No orders yet",
      emptyBody: dashboard.home.attention.emptyDetail,
      calmTitle: dashboard.home.attention.calmTitle,
      calmBody: dashboard.home.attention.calmDetail,
      viewAllOrders: dashboard.home.attention.calmAction,
      catalogTitle: ar ? "كتالوج المنتجات" : "Product catalog",
      catalogEmptyHint: ar
        ? "أضف منتجًا جديدًا أو حدّث بيانات منتجاتك المنشورة."
        : "Add a new product or update your published catalog.",
      shareStore: myStore.shareStore,
    },
    quickActions: dashboard.home.quickActions,
  };
}
