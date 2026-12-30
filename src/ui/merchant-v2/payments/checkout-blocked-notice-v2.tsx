import Link from "next/link";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import { MerchantIcon } from "../index";
import type { CheckoutBlockedReason } from "./payment-eligibility";
import styles from "./payments.module.css";

/**
 * Shared M72 state component (Stitch m72.html).
 * Derived strictly from server-side loadCheckoutPolicy reasons — never from UI guesses.
 * Renders no fake order-intake toggle.
 */
export function CheckoutBlockedNoticeV2({
  locale,
  storeId,
  reasons,
  currentPage,
  copy,
}: {
  locale: Locale;
  storeId: string;
  reasons: CheckoutBlockedReason[];
  currentPage: "payments" | "shipping";
  copy: MerchantV2PaymentsShippingCopy;
}) {
  if (reasons.length === 0) return null;

  const hasPaymentIssue = reasons.some(
    (r) =>
      r === "no_payment_methods" ||
      r === "pickup_wallet_disabled" ||
      r === "pickup_wallet_incomplete",
  );
  const hasShippingIssue = reasons.includes("shipping_unavailable");

  return (
    <section
      className={styles.blockedCard}
      role="status"
      aria-live="polite"
      data-merchant-v2="m72-checkout-blocked"
      data-reasons={reasons.join(",")}
    >
      <div className={styles.blockedHeader}>
        <MerchantIcon name="warning" size={20} />
        <h2 className={styles.blockedTitle}>{copy.checkoutBlockedTitle}</h2>
      </div>
      <ul className={styles.blockedList}>
        {reasons.map((reason) => {
          const text =
            reason === "pickup_wallet_disabled"
              ? copy.checkoutBlockedPickupDisabled
              : reason === "pickup_wallet_incomplete"
                ? copy.checkoutBlockedPickupIncomplete
                : reason === "shipping_unavailable"
                  ? copy.checkoutBlockedShippingUnavailable
                  : copy.checkoutBlockedNoPayment;
          return <li key={reason}>{text}</li>;
        })}
      </ul>
      <p className={styles.blockedNote}>{copy.checkoutBlockedCombinedNote}</p>
      <div className={styles.blockedActions}>
        {hasPaymentIssue && currentPage !== "payments" ? (
          <Link
            className={styles.actionLink}
            href={`/${locale}/app/stores/${storeId}/settings/payments`}
            data-merchant-v2="m72-fix-payments"
          >
            {copy.checkoutBlockedFixPayments}
          </Link>
        ) : null}
        {hasShippingIssue && currentPage !== "shipping" ? (
          <Link
            className={styles.actionLink}
            href={`/${locale}/app/stores/${storeId}/settings/shipping`}
            data-merchant-v2="m72-fix-shipping"
          >
            {copy.checkoutBlockedFixShipping}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
