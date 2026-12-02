import { formatChannelPrice } from "./copy";

export type MerchantNotificationLocale = "ar" | "en";

type MerchantMessageInput = {
  locale: MerchantNotificationLocale;
  eventType: string;
  orderNumber: string;
  totalMinor: number;
  currency: string;
};

export function merchantNotificationMessage(
  input: MerchantMessageInput,
): { text: string; openLabel: string } {
  const total = formatChannelPrice(input.totalMinor, input.locale);
  if (input.locale === "ar") {
    const header =
      input.eventType === "order.placed"
        ? "طلب جديد"
        : input.eventType === "payment.transfer_review"
          ? "تحويل بانتظار المراجعة"
          : input.eventType === "payment.verified"
            ? "تم التحقق من التحويل"
            : "تحديث طلب";
    const action =
      input.eventType === "payment.transfer_review"
        ? "افتح لوحة المتجر لمراجعة إثبات التحويل."
        : input.eventType === "payment.verified"
          ? "تم تأكيد التحويل. افتح الطلب للمتابعة."
          : "افتح لوحة المتجر لمراجعة الطلب.";
    return {
      text: `${header}\n\nرقم الطلب: ${input.orderNumber}\nالإجمالي: ${total}\n${action}`,
      openLabel: "فتح الطلب",
    };
  }
  const header =
    input.eventType === "order.placed"
      ? "New order"
      : input.eventType === "payment.transfer_review"
        ? "Transfer awaiting review"
        : input.eventType === "payment.verified"
          ? "Transfer verified"
          : "Order update";
  const action =
    input.eventType === "payment.transfer_review"
      ? "Open the merchant dashboard to review the transfer proof."
      : input.eventType === "payment.verified"
        ? "The transfer is confirmed. Open the order to continue."
        : "Open the merchant dashboard to review the order.";
  return {
    text: `${header}\n\nOrder: ${input.orderNumber}\nTotal: ${total}\n${action}`,
    openLabel: "Open order",
  };
}
