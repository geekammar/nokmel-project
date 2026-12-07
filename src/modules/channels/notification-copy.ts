import { formatChannelPrice } from "./copy";

export type MerchantNotificationLocale = "ar" | "en";

type MerchantMessageInput = {
  locale: MerchantNotificationLocale;
  eventType: string;
  orderNumber: string;
  totalMinor: number;
  currency: string;
  fulfillmentMethod?: "delivery" | "pickup" | null;
};

export function merchantNotificationMessage(
  input: MerchantMessageInput,
): { text: string; openLabel: string } {
  const total = formatChannelPrice(input.totalMinor, input.locale);
  if (input.locale === "ar") {
    const header =
      input.eventType === "order.placed"
        ? "طلب جديد"
        : input.eventType === "order.ready_for_pickup"
          ? "طلب جاهز للاستلام"
          : input.eventType === "order.collected"
            ? "تم استلام الطلب"
            : input.eventType === "payment.transfer_review"
              ? "تحويل بانتظار المراجعة"
              : input.eventType === "payment.verified"
                ? "تم التحقق من التحويل"
                : "تحديث طلب";
    const action =
      input.eventType === "order.ready_for_pickup"
        ? "افتح الطلب لتأكيد التسليم عند وصول العميل."
        : input.eventType === "order.collected"
          ? "تم تسليم الطلب للعميل."
          : input.eventType === "payment.transfer_review"
            ? "افتح لوحة المتجر لمراجعة إثبات التحويل."
            : input.eventType === "payment.verified"
              ? "تم تأكيد التحويل. افتح الطلب للمتابعة."
              : "افتح لوحة المتجر لمراجعة الطلب.";
    return {
      text: `${header}\n\nرقم الطلب: ${input.orderNumber}\nالإجمالي: ${total}\n${input.fulfillmentMethod === "pickup" ? "طريقة التنفيذ: استلام من المتجر\n" : ""}${action}`,
      openLabel: "فتح الطلب",
    };
  }
  const header =
    input.eventType === "order.placed"
      ? "New order"
      : input.eventType === "order.ready_for_pickup"
        ? "Order ready for pickup"
        : input.eventType === "order.collected"
          ? "Order collected"
          : input.eventType === "payment.transfer_review"
            ? "Transfer awaiting review"
            : input.eventType === "payment.verified"
              ? "Transfer verified"
              : "Order update";
  const action =
    input.eventType === "order.ready_for_pickup"
      ? "Open the order to confirm handover when the buyer arrives."
      : input.eventType === "order.collected"
        ? "The order was handed over to the buyer."
        : input.eventType === "payment.transfer_review"
          ? "Open the merchant dashboard to review the transfer proof."
          : input.eventType === "payment.verified"
            ? "The transfer is confirmed. Open the order to continue."
            : "Open the merchant dashboard to review the order.";
  return {
    text: `${header}\n\nOrder: ${input.orderNumber}\nTotal: ${total}\n${input.fulfillmentMethod === "pickup" ? "Fulfillment: Store pickup\n" : ""}${action}`,
    openLabel: "Open order",
  };
}
