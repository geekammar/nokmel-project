import Link from "next/link";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import { MerchantEmptyState, MerchantIcon, MerchantPageHeading } from "../index";
import styles from "./conversations.module.css";

/**
 * M42: Feature unavailable state (never shows "no conversations" when disabled).
 */
export function ConversationDisabledView({
  locale,
  storeName,
  backHref,
  copy,
  v2Copy,
}: {
  locale: Locale;
  storeName?: string;
  backHref?: string;
  copy: ConversationsCopy;
  v2Copy: MerchantV2ConversationsCopy;
}) {
  return (
    <div className={`workspace-main ${styles.workspace}`} data-merchant-v2="m42-feature-disabled">
      {backHref ? (
        <Link className={`text-link workspace-back ${styles.inlineLink}`} href={backHref}>
          <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
          <span>{copy.detail.back}</span>
        </Link>
      ) : null}
      <MerchantPageHeading title={copy.inbox.title} description={storeName} />
      <MerchantEmptyState
        icon="lock"
        title={copy.inbox.disabledTitle}
        description={`${copy.inbox.disabledDetail} ${v2Copy.featureDisabledHint}`}
      />
    </div>
  );
}
