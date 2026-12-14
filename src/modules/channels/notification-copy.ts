import { merchantEventTypes, type MerchantEventType } from "../notifications";
import { formatChannelPrice } from "./copy";

export type MerchantNotificationLocale = "ar" | "en";

export type MerchantNotificationMessageInput = {
  locale: MerchantNotificationLocale;
  eventType: MerchantEventType;
  orderNumber: string;
  totalMinor: number;
  fulfillmentMethod?: "delivery" | "pickup" | null;
};

export type MerchantNotificationPayloadError =
  | "notification_event_unsupported"
  | "notification_payload_invalid"
  | "notification_currency_unsupported";

export type ParsedMerchantNotificationPayload = {
  eventType: MerchantEventType;
  orderNumber: string;
  totalMinor: number;
  fulfillmentMethod: "delivery" | "pickup" | null;
};

const supportedEventTypes: ReadonlySet<string> = new Set(merchantEventTypes);

/**
 * Validate an outbox event against the supported merchant event catalog
 * before any message is composed. Missing or invalid monetary data never
 * yields an invented amount or currency: the event is refused instead.
 * The only supported currency is EGP; unknown event types are refused.
 */
export function parseMerchantNotificationPayload(input: {
  eventType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}):
  | { ok: true; parsed: ParsedMerchantNotificationPayload }
  | { ok: false; error: MerchantNotificationPayloadError } {
  if (!supportedEventTypes.has(input.eventType)) {
    return { ok: false, error: "notification_event_unsupported" };
  }
  const { payload } = input;
  const currency = payload.currency;
  if (typeof currency !== "string") {
    return { ok: false, error: "notification_payload_invalid" };
  }
  if (currency !== "EGP") {
    return { ok: false, error: "notification_currency_unsupported" };
  }
  const totalMinor = payload.totalMinor;
  if (
    typeof totalMinor !== "number" ||
    !Number.isSafeInteger(totalMinor) ||
    totalMinor < 0
  ) {
    return { ok: false, error: "notification_payload_invalid" };
  }
  const orderNumber =
    typeof payload.orderNumber === "string" && payload.orderNumber.length > 0
      ? payload.orderNumber
      : input.aggregateId;
  const fulfillmentMethod =
    payload.fulfillmentMethod === "pickup"
      ? "pickup"
      : payload.fulfillmentMethod === "delivery"
        ? "delivery"
        : null;
  return {
    ok: true,
    parsed: {
      eventType: input.eventType as MerchantEventType,
      orderNumber,
      totalMinor,
      fulfillmentMethod,
    },
  };
}

export function merchantNotificationMessage(
  input: MerchantNotificationMessageInput,
): { text: string; openLabel: string } {
  const total = formatChannelPrice(input.totalMinor, input.locale, "EGP");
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
              : "تم التحقق من التحويل";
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
    const openLabel =
      input.eventType === "payment.transfer_review" ? "مراجعة التحويل" : "فتح الطلب";
    return {
      text: `${header}\n\nرقم الطلب: ${input.orderNumber}\nالإجمالي: ${total}\n${input.fulfillmentMethod === "pickup" ? "طريقة التنفيذ: استلام من المتجر\n" : ""}${action}`,
      openLabel,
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
            : "Transfer verified";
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
  const openLabel =
    input.eventType === "payment.transfer_review" ? "Review transfer" : "Open order";
  return {
    text: `${header}\n\nOrder: ${input.orderNumber}\nTotal: ${total}\n${input.fulfillmentMethod === "pickup" ? "Fulfillment: Store pickup\n" : ""}${action}`,
    openLabel,
  };
}
