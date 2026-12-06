import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { channelCopy } from "@/i18n/channel";
import { dashboardCopy } from "@/i18n/dashboard";
import { directCreationCopy } from "@/i18n/direct-creation";
import { identityCopy } from "@/i18n/identity";
import { notificationsCopy } from "@/i18n/notifications";
import { getTelegramChannelStatus, loadConversationRouteReadiness, managedBotsEnabled } from "@/modules/channels";
import { conversationsEnabled } from "@/modules/conversations";
import { ConversationPairing } from "@/ui/conversation-pairing";
import { AppError } from "@/modules/identity";
import { directCreationEnabled } from "@/shared/direct-creation";
import { getStoreSettings } from "@/modules/stores";
import { getNotificationDeliveryOverview } from "@/modules/notifications";
import { NotificationBotPanel } from "@/ui/notification-bot-panel";
import { ReturnSection } from "@/ui/return-section";
import { TelegramChannelPanel } from "@/ui/telegram-channel-panel";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantTelegramSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/telegram">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const { return: returnSection } = await searchParams;
  // The managed-bot return links still target these section ids; the query
  // carries the section through the login redirect when there is no session.
  const sectionAnchor = returnSection === "storefront"
    ? "channel-title"
    : returnSection === "merchant"
      ? "notifications-title"
      : null;
  const destination = sectionAnchor
    ? `/${locale}/app/stores/${storeId}/settings/telegram?return=${returnSection}`
    : `/${locale}/app/stores/${storeId}/settings/telegram`;
  const principal = await requireUserPage(locale, destination);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let isStoreOwner: boolean;
  let storeStatus: "draft" | "active" | "suspended";
  let channelStatus;
  let notifications;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    isStoreOwner = settings.access.role === "owner";
    storeStatus = settings.access.storeStatus;
    [channelStatus, notifications] = await Promise.all([
      getTelegramChannelStatus(db, principal, storeId),
      getNotificationDeliveryOverview(db, principal, storeId),
    ]);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const directCopy = directCreationCopy[locale];
  const readOnly = storeStatus === "suspended";
  const telegramApproved = process.env.TELEGRAM_LINKING_APPROVED === "true";
  const notificationBotApproved = process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED === "true";
  const directCreationAvailable = directCreationEnabled() && managedBotsEnabled() &&
    (telegramApproved || notificationBotApproved);

  const conversationReadiness = isStoreOwner && storeStatus === "active" && conversationsEnabled(storeId)
    ? await loadConversationRouteReadiness(db, storeId)
    : null;

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/settings`}>
            {copy.common.back}
          </Link>
        </p>
        <h1>{dashboard.pages.telegram.title}</h1>
        <p className="muted">{dashboard.pages.telegram.description}</p>
      </div>
      {sectionAnchor ? <ReturnSection anchor={sectionAnchor} /> : null}
      <TelegramChannelPanel
        storeId={storeId}
        locale={locale}
        status={channelStatus}
        csrf={csrf}
        copy={channelCopy[locale]}
        errors={identity.errors}
        managed={managedBotsEnabled()}
        owner={isStoreOwner}
        approved={telegramApproved}
        disabled={readOnly}
      />
      <NotificationBotPanel
        storeId={storeId}
        locale={locale}
        initialOverview={notifications}
        csrf={csrf}
        copy={notificationsCopy[locale]}
        errors={identity.errors}
        managed={managedBotsEnabled()}
        owner={isStoreOwner}
        approved={notificationBotApproved}
        disabled={readOnly}
      />
      {conversationReadiness ? (
        <ConversationPairing csrf={csrf} locale={locale} readiness={conversationReadiness} storeId={storeId} />
      ) : null}
      {/* The closed TG-01 experiment stays available but after the expected
          linking actions, so each destination opens with its main action. */}
      {directCreationAvailable && isStoreOwner && !readOnly ? (
        <section className="panel" aria-labelledby="direct-experiment-title">
          <h2 id="direct-experiment-title">{directCopy.entryTitle}</h2>
          <p className="muted">{directCopy.entryDescription}</p>
          <p className="inline-action">
            {telegramApproved ? (
              <Link
                className="button button-secondary"
                href={`/${locale}/app/stores/${storeId}/settings/telegram/direct?purpose=storefront`}
              >
                {directCopy.entryStorefront}
              </Link>
            ) : null}
            {notificationBotApproved ? (
              <Link
                className="button button-secondary"
                href={`/${locale}/app/stores/${storeId}/settings/telegram/direct?purpose=merchant`}
              >
                {directCopy.entryMerchant}
              </Link>
            ) : null}
          </p>
          <p className="form-note">{directCopy.noAttempt}</p>
        </section>
      ) : null}
    </div>
  );
}
