import { allowsStagingManagedOwner, hasStageManagedPolicy } from "@/shared/staging-managed";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { channelCopy } from "@/i18n/channel";
import { dashboardCopy } from "@/i18n/dashboard";
import { directCreationCopy } from "@/i18n/direct-creation";
import { identityCopy } from "@/i18n/identity";
import { merchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import { myStoreCopy } from "@/i18n/my-store";
import { notificationsCopy } from "@/i18n/notifications";
import {
  getMerchantAssistantOverview,
  getTelegramChannelStatus,
  loadConversationRouteReadiness,
  managedBotsEnabled,
} from "@/modules/channels";
import { blocksConversationTransport, conversationsEnabled } from "@/modules/conversations";
import { directCreationEnabled } from "@/shared/direct-creation";
import { isMerchantWriter } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { MerchantIcon, MerchantLinkButton, MerchantNotice, MerchantStatusBadge } from "@/ui/merchant-v2";
import { SettingsHeadingV2 } from "@/ui/merchant-v2/settings";
import {
  TelegramWorkspaceV2,
  type AssistantOverviewDto,
  type ChannelStatusDto,
} from "@/ui/merchant-v2/telegram";
import telegramStyles from "@/ui/merchant-v2/telegram/telegram.module.css";
import { ReturnSection } from "@/ui/return-section";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export default async function MerchantTelegramSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/telegram">) {
  const guided = (await searchParams).guided === "launch";
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const { return: returnSection } = await searchParams;
  // Allow only known channel sections to survive a sign-in redirect.
  const sectionAnchor =
    returnSection === "storefront"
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
  let storeName: string;
  let channelStatus;
  let conversationReadiness: Awaited<ReturnType<typeof loadConversationRouteReadiness>> | null = null;
  let notifications;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    isStoreOwner = settings.access.role === "owner";
    storeStatus = settings.access.storeStatus;
    storeName =
      locale === "ar"
        ? settings.settings.nameAr || settings.settings.name
        : settings.settings.nameEn || settings.settings.name;
    viewer = !isMerchantWriter(settings.access.role);
    const conversationsApplicable =
      !blocksConversationTransport() && isStoreOwner && storeStatus === "active" && conversationsEnabled(storeId);
    const [nextChannelStatus, nextConversationReadiness] = await Promise.all([
      getTelegramChannelStatus(db, principal, storeId),
      conversationsApplicable
        ? loadConversationRouteReadiness(db, storeId, undefined, principal.userId)
        : Promise.resolve(null),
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
  const v2Copy = merchantV2TelegramCopy[locale];
  const readOnly = storeStatus === "suspended" || viewer;
  const stageManagedPolicy = hasStageManagedPolicy();
  const globallyManaged = managedBotsEnabled();
  const enrolled = allowsStagingManagedOwner(storeId, principal.userId) && (!stageManagedPolicy || globallyManaged);
  const telegramApproved = enrolled && process.env.TELEGRAM_LINKING_APPROVED === "true";
  const notificationBotApproved = enrolled && process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED === "true";
  // Exact backend route gate parity:
  // - channel/telegram/link & notifications/bot/setup reject when stage policy OR globally managed
  // - channel/telegram/disconnect rejects under stage policy; owner required
  // - notifications/bot/disconnect rejects under stage policy; owner required when globally managed
  const manualSetupAllowed = !stageManagedPolicy && !globallyManaged;
  const storefrontDisconnectAllowed = !stageManagedPolicy && isStoreOwner;
  const assistantDisconnectAllowed = !stageManagedPolicy && (!globallyManaged || isStoreOwner);
  const canUseDirectCreation =
    !stageManagedPolicy && directCreationEnabled() && globallyManaged && isStoreOwner && !readOnly;
  const directStorefront = canUseDirectCreation && telegramApproved && channelStatus.connection?.status !== "active";
  const directMerchant = canUseDirectCreation && notificationBotApproved && notifications.bot?.status !== "active";

  const serializedChannel: ChannelStatusDto = {
    connection: channelStatus.connection
      ? {
          id: channelStatus.connection.id,
          status: channelStatus.connection.status,
          botUsername: channelStatus.connection.botUsername,
          providerBotId: channelStatus.connection.providerBotId,
          activatedAt: toIso(channelStatus.connection.activatedAt),
          linkedTelegramUsername: channelStatus.connection.linkedTelegramUsername,
          buyerLink: channelStatus.connection.buyerLink,
        }
      : null,
    attempt: channelStatus.attempt
      ? {
          id: channelStatus.attempt.id,
          state: channelStatus.attempt.state,
          expiresAt: toIso(channelStatus.attempt.expiresAt) ?? new Date(0).toISOString(),
          deepLink: channelStatus.attempt.deepLink,
          candidate: channelStatus.attempt.candidate,
        }
      : null,
  };

  const serializedNotifications: AssistantOverviewDto = {
    bot: notifications.bot
      ? {
          id: notifications.bot.id,
          status: notifications.bot.status,
          generation: notifications.bot.generation,
          botUsername: notifications.bot.botUsername,
          linkedTelegramUsername: notifications.bot.linkedTelegramUsername,
          activatedAt: toIso(notifications.bot.activatedAt),
          lastTestAt: toIso(notifications.bot.lastTestAt),
          lastTestStatus: notifications.bot.lastTestStatus,
          lastTestErrorCode: notifications.bot.lastTestErrorCode,
        }
      : null,
    attempt: notifications.attempt
      ? {
          id: notifications.attempt.id,
          state: notifications.attempt.state,
          expiresAt: toIso(notifications.attempt.expiresAt) ?? new Date(0).toISOString(),
          deepLink: notifications.attempt.deepLink,
          candidate: notifications.attempt.candidate,
        }
      : null,
    target: notifications.target,
    eventCounts: notifications.eventCounts,
    intentCounts: notifications.intentCounts,
    events: notifications.events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      eventVersion: event.eventVersion,
      status: event.status,
      attempts: event.attempts,
      nextAttemptAt: toIso(event.nextAttemptAt),
      lastErrorCode: event.lastErrorCode,
      aggregateId: event.aggregateId,
      orderNumber: event.orderNumber,
      createdAt: toIso(event.createdAt) ?? new Date(0).toISOString(),
      sentAt: toIso(event.sentAt),
    })),
    readiness: {
      ...notifications.readiness,
      testEvidence: {
        ...notifications.readiness.testEvidence,
        testedAt: toIso(notifications.readiness.testEvidence.testedAt),
        currentTestedAt: toIso(notifications.readiness.testEvidence.currentTestedAt),
      },
    },
  };

  return (
    <div className={telegramStyles.workspace} data-merchant-v2="telegram-page">
      {!guided && (<SettingsHeadingV2 locale={locale} storeId={storeId} {...dashboard.pages.telegram} />)}
      {!guided && storeStatus === "draft" && !readOnly ? (
        <MerchantLinkButton href={`/${locale}/app/stores/${storeId}`} variant="secondary" compact data-merchant-v2="return-to-setup">
          {locale === "ar" ? "العودة إلى تجهيز المتجر" : "Back to store setup"}
        </MerchantLinkButton>
      ) : null}

      {storeStatus === "suspended" ? (
        <MerchantNotice className={telegramStyles.noticeIsolate} tone="warning" icon="lock">
          {myStoreCopy[locale].suspended}
        </MerchantNotice>
      ) : viewer ? (
        <MerchantNotice className={telegramStyles.noticeIsolate} tone="info" icon="lock">
          {identity.app.viewerNotice}
        </MerchantNotice>
      ) : null}

      {sectionAnchor ? <ReturnSection anchor={sectionAnchor} /> : null}

      <TelegramWorkspaceV2
        key={storeId}
        storeId={storeId}
        storeName={storeName}
        locale={locale}
        csrf={csrf}
        initialChannel={serializedChannel}
        initialNotifications={serializedNotifications}
        conversationReadiness={conversationReadiness}
        showDeliveryDetails={sectionAnchor === "notification-delivery-status"}
        channelLabels={channelCopy[locale]}
        storeLabels={channelNavigation}
        assistantLabels={viewer ? { ...notificationsCopy[locale], readOnly: identity.app.viewerNotice } : notificationsCopy[locale]}
        v2Copy={v2Copy}
        errors={identity.errors}
        managed={enrolled && globallyManaged}
        owner={isStoreOwner}
        telegramApproved={telegramApproved}
        notificationBotApproved={notificationBotApproved}
        readOnly={readOnly}
        canShareStore={storeStatus === "active"}
        storefrontDisconnectAllowed={storefrontDisconnectAllowed}
        assistantDisconnectAllowed={assistantDisconnectAllowed}
        manualSetupAllowed={manualSetupAllowed}
      />

      {/* Closed TG-01 direct-creation experiment stays gated and after the primary linking panels. */}
      {!guided && (directStorefront || directMerchant) ? (
        <section
          className={`panel ${telegramStyles.directExperimentCard}`}
          aria-labelledby="direct-experiment-title"
          data-merchant-v2="m78-direct-entry"
        >
          <div>
            <MerchantStatusBadge tone="warning" icon="warning" className={telegramStyles.badgeIsolate}>
              {v2Copy.directExperimentBadge}
            </MerchantStatusBadge>
          </div>
          <h2 id="direct-experiment-title" className={telegramStyles.panelTitle}>
            {directCopy.entryTitle}
          </h2>
          <p className={`muted ${telegramStyles.mutedText}`}>{directCopy.entryDescription}</p>
          <div className={telegramStyles.actionRow}>
            {directStorefront ? (
              <Link
                className={`button button-secondary ${telegramStyles.actionBtn} ${telegramStyles.actionSecondary}`}
                href={`/${locale}/app/stores/${storeId}/settings/telegram/direct?purpose=storefront`}
              >
                <MerchantIcon name="externalLink" size={16} />
                <span>{directCopy.entryStorefront}</span>
              </Link>
            ) : null}
            {directMerchant ? (
              <Link
                className={`button button-secondary ${telegramStyles.actionBtn} ${telegramStyles.actionSecondary}`}
                href={`/${locale}/app/stores/${storeId}/settings/telegram/direct?purpose=merchant`}
              >
                <MerchantIcon name="externalLink" size={16} />
                <span>{directCopy.entryMerchant}</span>
              </Link>
            ) : null}
          </div>
          <p className={`form-note ${telegramStyles.mutedText}`}>{directCopy.noAttempt}</p>
        </section>
      ) : null}
    </div>
  );
}
