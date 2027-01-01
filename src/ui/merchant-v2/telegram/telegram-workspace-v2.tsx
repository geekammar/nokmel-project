"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ChannelCopy } from "@/i18n/channel";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import type { myStoreCopy } from "@/i18n/my-store";
import type { NotificationsCopy } from "@/i18n/notifications";
import type { RouteReadinessDto } from "@/ui/conversation-types";
import { useMerchantOnline } from "@/ui/merchant-online";
import { MerchantNotice } from "../index";
import { ConversationPairingV2 } from "./conversation-pairing-v2";
import { NotificationBotPanelV2 } from "./notification-bot-panel-v2";
import { deriveAssistantHubSnapshot, deriveStoreBotHubSummary } from "./recovery";
import { StoreBotPanelV2 } from "./store-bot-panel-v2";
import { TelegramHubNavV2 } from "./telegram-hub-nav-v2";
import type { AssistantOverviewDto, ChannelStatusDto, ManagedBotAttemptDto } from "./types";
import styles from "./telegram.module.css";

type MyStoreCopy = (typeof myStoreCopy)["ar"];

/**
 * Unified client presentation coordinator for M73–M82.
 * Keeps M73 Hub summaries synchronized with live Store Bot, Managed Bot,
 * Merchant Assistant, Delivery Health, and Conversation Pairing updates —
 * without full-page reloads or clobbering uncommitted drafts / operation keys.
 * Store Bot and Assistant slices stay strictly isolated from each other.
 */
export function TelegramWorkspaceV2({
  storeId,
  storeName,
  locale,
  csrf,
  initialChannel,
  initialNotifications,
  conversationReadiness,
  showDeliveryDetails,
  channelLabels,
  storeLabels,
  assistantLabels,
  v2Copy,
  errors,
  managed,
  owner,
  telegramApproved,
  notificationBotApproved,
  readOnly,
  canShareStore,
  storefrontDisconnectAllowed,
  assistantDisconnectAllowed,
  manualSetupAllowed,
}: {
  storeId: string;
  storeName: string;
  locale: Locale;
  csrf: string;
  initialChannel: ChannelStatusDto;
  initialNotifications: AssistantOverviewDto;
  conversationReadiness: RouteReadinessDto | null;
  showDeliveryDetails: boolean;
  channelLabels: ChannelCopy;
  storeLabels: MyStoreCopy;
  assistantLabels: NotificationsCopy;
  v2Copy: MerchantV2TelegramCopy;
  errors: Record<string, string>;
  managed: boolean;
  owner: boolean;
  telegramApproved: boolean;
  notificationBotApproved: boolean;
  readOnly: boolean;
  canShareStore: boolean;
  storefrontDisconnectAllowed: boolean;
  assistantDisconnectAllowed: boolean;
  manualSetupAllowed: boolean;
}) {
  const online = useMerchantOnline();

  // Isolated Storefront slice
  const [channelStatus, setChannelStatus] = useState<ChannelStatusDto>(initialChannel);
  const [storefrontManagedAttempt, setStorefrontManagedAttempt] = useState<ManagedBotAttemptDto | null>(null);
  const [storefrontReadStale, setStorefrontReadStale] = useState(false);

  // Isolated Assistant slice
  const [assistantOverview, setAssistantOverview] = useState<AssistantOverviewDto>(initialNotifications);
  const [assistantReadState, setAssistantReadState] = useState<"current" | "checking" | "stale">("current");
  const [assistantRefreshNonce, setAssistantRefreshNonce] = useState(0);

  const handleStorefrontStatusChange = useCallback((next: ChannelStatusDto) => {
    setChannelStatus(next);
    setStorefrontReadStale(false);
  }, []);

  const handleStorefrontManagedChange = useCallback((next: ManagedBotAttemptDto | null) => {
    setStorefrontManagedAttempt(next);
  }, []);

  const handleStorefrontStaleChange = useCallback((stale: boolean) => {
    setStorefrontReadStale(stale);
  }, []);

  const handleAssistantOverviewChange = useCallback((next: AssistantOverviewDto) => {
    setAssistantOverview(next);
  }, []);

  const handleAssistantReadStateChange = useCallback((next: "current" | "checking" | "stale") => {
    setAssistantReadState(next);
  }, []);

  // The route DTO (including private consent) is a server prop. Refresh it
  // only on a binding transition or successful pairing write, never every poll.
  const router = useRouter();
  const bindingKey = JSON.stringify([
    storeId, channelStatus.connection?.id, channelStatus.connection?.status,
    channelStatus.connection?.activatedAt, assistantOverview.bot?.id,
    assistantOverview.bot?.status, assistantOverview.bot?.generation,
  ]);
  const lastBinding = useRef(bindingKey);
  useEffect(() => {
    if (lastBinding.current === bindingKey) return;
    lastBinding.current = bindingKey;
    if (conversationReadiness) router.refresh();
  }, [bindingKey, conversationReadiness, router]);

  const handlePairingUpdated = useCallback(() => {
    setAssistantRefreshNonce((value) => value + 1);
    router.refresh();
  }, [router]);

  const storefrontHub = deriveStoreBotHubSummary(channelStatus, storefrontManagedAttempt);
  const assistantHub = deriveAssistantHubSnapshot(assistantOverview);

  return (
    <>
      {!online ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          data-merchant-v2="telegram-offline-notice"
        >
          {v2Copy.offlineNotice}
        </MerchantNotice>
      ) : null}

      <TelegramHubNavV2
        locale={locale}
        storeBotState={storefrontHub.hubState}
        storeBotUsername={storefrontHub.botUsername}
        storeBotStale={storefrontReadStale}
        assistantState={assistantHub.state}
        assistantUsername={assistantHub.botUsername}
        testOutcome={assistantHub.testOutcome}
        assistantStale={assistantReadState !== "current"}
        assistantChecking={assistantReadState === "checking"}
        assistantDegraded={assistantHub.degraded}
        conversationPrimary={assistantHub.conversationPrimary}
        readOnly={readOnly}
        unavailableStoreBot={!telegramApproved && channelStatus.connection?.status !== "active"}
        unavailableAssistant={!notificationBotApproved && assistantOverview.bot?.status !== "active"}
        storeCopy={storeLabels}
        notificationsCopy={assistantLabels}
        v2Copy={v2Copy}
      />

      <StoreBotPanelV2
        storeId={storeId}
        storeName={storeName}
        locale={locale}
        status={channelStatus}
        csrf={csrf}
        copy={channelLabels}
        v2Copy={v2Copy}
        errors={errors}
        managed={managed}
        manualSetupAllowed={manualSetupAllowed}
        owner={owner}
        approved={telegramApproved}
        disabled={readOnly}
        canShareStore={canShareStore}
        disconnectAllowed={storefrontDisconnectAllowed}
        onStatusChange={handleStorefrontStatusChange}
        onManagedAttemptChange={handleStorefrontManagedChange}
        onStaleChange={handleStorefrontStaleChange}
      />

      <NotificationBotPanelV2
        key={storeId}
        storeId={storeId}
        locale={locale}
        initialOverview={initialNotifications}
        refreshNonce={assistantRefreshNonce}
        showDeliveryDetails={showDeliveryDetails}
        csrf={csrf}
        copy={assistantLabels}
        v2Copy={v2Copy}
        errors={errors}
        managed={managed}
        manualSetupAllowed={manualSetupAllowed}
        owner={owner}
        approved={notificationBotApproved}
        disabled={readOnly}
        disconnectAllowed={assistantDisconnectAllowed}
        onOverviewChange={handleAssistantOverviewChange}
        onReadStateChange={handleAssistantReadStateChange}
        conversationSettings={
          conversationReadiness ? (
            <ConversationPairingV2
              key={storeId}
              csrf={csrf}
              locale={locale}
              readiness={conversationReadiness}
              storeId={storeId}
              v2Copy={v2Copy}
              onPairingUpdated={handlePairingUpdated}
            />
          ) : null
        }
      />
    </>
  );
}
