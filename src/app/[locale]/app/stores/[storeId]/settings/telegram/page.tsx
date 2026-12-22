import { allowsStagingManagedOwner, hasStageManagedPolicy } from "@/shared/staging-managed";
import { isProtectedRenderStaging } from "@/shared/staging-conversations";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { channelCopy } from "@/i18n/channel";
import { dashboardCopy } from "@/i18n/dashboard";
import { directCreationCopy } from "@/i18n/direct-creation";
import { identityCopy } from "@/i18n/identity";
import { myStoreCopy } from "@/i18n/my-store";
import { notificationsCopy } from "@/i18n/notifications";
import {
  getMerchantAssistantOverview,
  getTelegramChannelStatus,
  loadConversationRouteReadiness,
  managedBotsEnabled,
} from "@/modules/channels";
import { conversationsEnabled } from "@/modules/conversations";
import { ConversationPairing } from "@/ui/conversation-pairing";
import { SettingsNavigationRow } from "@/ui/dashboard-primitives";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { directCreationEnabled } from "@/shared/direct-creation";
import { isMerchantWriter } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { NotificationBotPanel } from "@/ui/notification-bot-panel";
import { ReturnSection } from "@/ui/return-section";
import { StateMessage } from "@/ui/state-message";
import { TelegramChannelPanel } from "@/ui/telegram-channel-panel";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";
import styles from "./settings.module.css";

export const dynamic = "force-dynamic";

export default async function MerchantTelegramSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/telegram">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const { return: returnSection } = await searchParams;
  // Allow only known channel sections to survive a sign-in redirect.
  const sectionAnchor = returnSection === "storefront"
    ? "channel-title"
    : returnSection === "merchant"
      ? "notifications-title"
      : returnSection === "delivery-status"
        ? "notification-delivery-status"
        : null;
  const destination = sectionAnchor
    ? `/${locale}/app/stores/${storeId}/settings/telegram?return=${returnSection}`
    : `/${locale}/app/stores/${storeId}/settings/telegram`;
  const principal = await requireUserPage(locale, destination);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let isStoreOwner: boolean;
  let viewer: boolean;
  let storeStatus: "draft" | "active" | "suspended";
  let channelStatus;
  let conversationReadiness: Awaited<ReturnType<typeof loadConversationRouteReadiness>> | null = null;
  let notifications;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    isStoreOwner = settings.access.role === "owner";
    storeStatus = settings.access.storeStatus;
    viewer = !isMerchantWriter(settings.access.role);
    const conversationsApplicable =
      !isProtectedRenderStaging() && isStoreOwner && storeStatus === "active" && conversationsEnabled(storeId);
    const [nextChannelStatus, nextConversationReadiness] = await Promise.all([
      getTelegramChannelStatus(db, principal, storeId),
      conversationsApplicable ? loadConversationRouteReadiness(db, storeId, undefined, principal.userId) : Promise.resolve(null),
    ]);
    channelStatus = nextChannelStatus;
    conversationReadiness = nextConversationReadiness;
    notifications = await getMerchantAssistantOverview(db, principal, storeId, {
      conversationReadiness,
    });
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const channelNavigation = myStoreCopy[locale];
  const directCopy = directCreationCopy[locale];
  const readOnly = storeStatus === "suspended" || viewer;
  const enrolled = allowsStagingManagedOwner(storeId, principal.userId) && (!hasStageManagedPolicy() || managedBotsEnabled());
  const telegramApproved = enrolled && process.env.TELEGRAM_LINKING_APPROVED === "true";
  const notificationBotApproved = enrolled && process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED === "true";
  const canUseDirectCreation = !hasStageManagedPolicy() && directCreationEnabled() && managedBotsEnabled() && isStoreOwner && !readOnly;
  const directStorefront = canUseDirectCreation && telegramApproved && channelStatus.connection?.status !== "active";
  const directMerchant = canUseDirectCreation && notificationBotApproved && notifications.bot?.status !== "active";

  return (
    <div className={`${styles.page} workspace-stack`}>
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.telegram} />
      {storeStatus === "suspended" ? <StateMessage kind="warning">{myStoreCopy[locale].suspended}</StateMessage> : null}
      {sectionAnchor ? <ReturnSection anchor={sectionAnchor} /> : null}
      <nav aria-label={channelNavigation.telegramSections}>
        <ul className="settings-list">
          <li>
            <SettingsNavigationRow href="#channel-title" title={channelNavigation.storeBot}
              description={channelNavigation.customerBotHint} />
          </li>
          <li>
            <SettingsNavigationRow href="#notifications-title" title={channelNavigation.notificationBot}
              description={channelNavigation.merchantBotHint} />
          </li>
        </ul>
      </nav>
      <TelegramChannelPanel
        storeId={storeId}
        locale={locale}
        status={channelStatus}
        csrf={csrf}
        copy={channelCopy[locale]}
        errors={identity.errors}
        managed={enrolled && managedBotsEnabled()}
        owner={isStoreOwner}
        approved={telegramApproved}
        disabled={readOnly}
        canShareStore={storeStatus === "active"}
      />
      <NotificationBotPanel
        key={storeId}
        storeId={storeId}
        locale={locale}
        initialOverview={notifications}
        showDeliveryDetails={sectionAnchor === "notification-delivery-status"}
        csrf={csrf}
        copy={viewer ? { ...notificationsCopy[locale], readOnly: identity.app.viewerNotice } : notificationsCopy[locale]}
        errors={identity.errors}
        managed={enrolled && managedBotsEnabled()}
        owner={isStoreOwner}
        approved={notificationBotApproved}
        disabled={readOnly}
      />
      {conversationReadiness ? (
        <ConversationPairing csrf={csrf} locale={locale} readiness={conversationReadiness} storeId={storeId} />
      ) : null}
      {/* The closed TG-01 experiment stays available but after the expected
          linking actions, so each destination opens with its main action. */}
      {directStorefront || directMerchant ? (
        <section className="panel" aria-labelledby="direct-experiment-title">
          <h2 id="direct-experiment-title">{directCopy.entryTitle}</h2>
          <p className="muted">{directCopy.entryDescription}</p>
          <p className="inline-action">
            {directStorefront ? (
              <Link
                className="button button-secondary"
                href={`/${locale}/app/stores/${storeId}/settings/telegram/direct?purpose=storefront`}
              >
                {directCopy.entryStorefront}
              </Link>
            ) : null}
            {directMerchant ? (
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
