import { randomBytes } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { directCreationCopy } from "@/i18n/direct-creation";
import { isLocale } from "@/i18n/locale";
import { merchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import { myStoreCopy } from "@/i18n/my-store";
import {
  getNotificationBotStatus,
  getTelegramChannelStatus,
  managedBotPurpose,
  managedBotUsername,
  managedBotsEnabled,
  type ManagedBotPurpose,
} from "@/modules/channels";
import { directCreationDisplayName, directCreationEnabled } from "@/shared/direct-creation";
import { hasStageManagedPolicy } from "@/shared/staging-managed";
import { getStoreSettings } from "@/modules/stores";
import { MerchantIcon, MerchantNotice, MerchantPageHeading } from "@/ui/merchant-v2";
import { DirectCreationFormV2 } from "@/ui/merchant-v2/telegram";
import telegramStyles from "@/ui/merchant-v2/telegram/telegram.module.css";
import { isStoreRouteUnavailable } from "../../../../../../_lib/store-route-unavailable";
import { requireUserPage } from "../../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

function purposeFrom(value: string | string[] | undefined): ManagedBotPurpose {
  try {
    return managedBotPurpose(Array.isArray(value) ? value[0] : value ?? "storefront");
  } catch {
    notFound();
  }
}

export default async function DirectBotCreationPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; storeId: string }>;
  searchParams: Promise<{ purpose?: string | string[]; return?: string | string[] }>;
}) {
  // Three independent gates matching Telegram Hub eligibility:
  // Stage managed policy blocks the experiment, and both TG-01 & managed-bot flags must be open.
  if (hasStageManagedPolicy() || !directCreationEnabled() || !managedBotsEnabled()) notFound();
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const purpose = purposeFrom(query.purpose ?? query.return);

  const destination =
    `/${locale}/app/stores/${storeId}/settings/telegram/direct?return=${purpose}`;
  const principal = await requireUserPage(locale, destination);
  const db = database();

  let settings;
  try {
    settings = await getStoreSettings(db, principal, storeId);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }
  if (settings.access.role !== "owner") notFound();

  const copy = directCreationCopy[locale];
  const v2Copy = merchantV2TelegramCopy[locale];
  const approved =
    purpose === "storefront"
      ? process.env.TELEGRAM_LINKING_APPROVED === "true"
      : process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED === "true";
  const readOnly = settings.access.storeStatus === "suspended";
  const alreadyLinked =
    approved &&
    !readOnly &&
    (purpose === "storefront"
      ? (await getTelegramChannelStatus(db, principal, storeId)).connection?.status === "active"
      : (await getNotificationBotStatus(db, principal, storeId)).bot?.status === "active");
  const displayName = directCreationDisplayName(
    locale === "ar"
      ? settings.settings.nameAr || settings.settings.name
      : settings.settings.nameEn || settings.settings.name,
  );
  const currentPathHref =
    `/${locale}/app/stores/${storeId}/settings/telegram?return=${purpose}` +
    `#${purpose === "storefront" ? "channel-title" : "notifications-title"}`;

  return (
    <div className={`${telegramStyles.workspace} direct-creation-page`} data-merchant-v2="direct-creation-page">
      <header className={telegramStyles.stateStack}>
        <div>
          <Link className={`text-link ${telegramStyles.inlineLink}`} href={currentPathHref}>
            <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
            <span>{copy.back}</span>
          </Link>
        </div>
        <MerchantPageHeading title={copy.title} description={copy.description} />
      </header>

      {readOnly ? (
        <MerchantNotice className={telegramStyles.noticeIsolate} tone="warning" icon="lock">
          {copy.readOnly}
        </MerchantNotice>
      ) : !approved ? (
        <MerchantNotice className={telegramStyles.noticeIsolate} tone="warning" icon="lock">
          {copy.notApproved}
        </MerchantNotice>
      ) : alreadyLinked ? (
        <MerchantNotice className={telegramStyles.noticeIsolate} tone="info" icon="info">
          {myStoreCopy[locale].directAlreadyLinked}
        </MerchantNotice>
      ) : (
        <DirectCreationFormV2
          suggestedName={displayName}
          suggestedUsername={`nkd_${randomBytes(8).toString("hex")}${purpose === "storefront" ? "s" : "m"}_bot`}
          managerUsername={managedBotUsername(purpose)}
          purpose={purpose}
          currentPathHref={currentPathHref}
          copy={copy}
          v2Copy={v2Copy}
        />
      )}

      {readOnly || !approved ? (
        <div className={`link-panel ${telegramStyles.shareBox}`}>
          <p className={`form-note ${telegramStyles.mutedText}`}>{copy.fallbackNote}</p>
          <div>
            <Link className={`text-link ${telegramStyles.inlineLink}`} href={currentPathHref}>
              <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
              <span>{copy.currentPath}</span>
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
