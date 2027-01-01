import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { channelCopy } from "@/i18n/channel";
import { directCreationCopy } from "@/i18n/direct-creation";
import { identityCopy } from "@/i18n/identity";
import { merchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import { myStoreCopy } from "@/i18n/my-store";
import { notificationsCopy } from "@/i18n/notifications";
import {
  ConversationPairingV2,
  DirectCreationFormV2,
  ManagedBotPanelV2,
  NotificationBotPanelV2,
  StoreBotPanelV2,
  TelegramHubNavV2,
  TelegramWorkspaceV2,
  classifyTelegramErrorCode,
  deriveAssistantHubSnapshot,
  deriveStoreBotHubSummary,
  type AssistantOverviewDto,
  type ChannelStatusDto,
} from "@/ui/merchant-v2/telegram";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/ar/app/stores/11111111-1111-4111-8111-111111111111/settings/telegram",
}));

const storeId = "11111111-1111-4111-8111-111111111111";

const unlinkedChannel: ChannelStatusDto = {
  connection: null,
  attempt: null,
};

const activeChannelWithLink: ChannelStatusDto = {
  connection: {
    id: "conn-1",
    status: "active",
    botUsername: "synthetic_store_bot",
    providerBotId: "9990001001",
    activatedAt: "2026-12-29T10:00:00.000Z",
    linkedTelegramUsername: "merchant_owner",
    buyerLink: "https://t.me/synthetic_store_bot",
  },
  attempt: null,
};

const activeChannelWithoutLink: ChannelStatusDto = {
  connection: {
    ...activeChannelWithLink.connection!,
    buyerLink: null,
  },
  attempt: null,
};

const pollingChannel: ChannelStatusDto = {
  connection: {
    id: "conn-2",
    status: "linking",
    botUsername: null,
    providerBotId: null,
    activatedAt: null,
    linkedTelegramUsername: null,
    buyerLink: null,
  },
  attempt: {
    id: "attempt-1",
    state: "awaiting_telegram",
    expiresAt: "2026-12-30T10:00:00.000Z",
    deepLink: "https://t.me/synthetic_store_bot?start=abc",
    candidate: null,
  },
};

function makeAssistantOverview(overrides: Partial<AssistantOverviewDto> = {}): AssistantOverviewDto {
  const baseReadiness: AssistantOverviewDto["readiness"] = {
    state: "unconfigured",
    connection: { state: "unconfigured", managed: true },
    testEvidence: { outcome: "none", testedAt: null, currentTestedAt: null, errorCode: null },
    operational: { eligible: false, status: "unconfigured", reason: "not_configured" },
    deliveryHealth: {
      pending: 0,
      processing: 0,
      sent: 0,
      unknown: 0,
      failed: 0,
      superseded: 0,
      abandoned: 0,
      degraded: false,
    },
    conversations: {
      applicable: false,
      featureEnabled: false,
      primary: null,
      notificationBotStatus: null,
      storeBotStatus: null,
      notificationBotReuseAvailable: false,
      storeBotReuseAvailable: false,
      storeBotFallbackEnabled: false,
      merchantRelayDisabled: false,
    },
  };
  return {
    bot: null,
    attempt: null,
    target: null,
    eventCounts: {},
    intentCounts: {},
    events: [],
    readiness: overrides.readiness ?? baseReadiness,
    ...overrides,
  };
}

describe("Merchant V2 Telegram architecture boundaries & R1 invariants", () => {
  test("isolated telegram UI never imports modules/db/secrets or external CDNs", () => {
    const files = [
      "telegram-workspace-v2.tsx",
      "telegram-hub-nav-v2.tsx",
      "managed-bot-panel-v2.tsx",
      "store-bot-panel-v2.tsx",
      "notification-bot-panel-v2.tsx",
      "conversation-pairing-v2.tsx",
      "direct-creation-form-v2.tsx",
      "recovery.ts",
      "types.ts",
      "index.ts",
    ];
    for (const file of files) {
      const src = readFileSync(new URL(`../../src/ui/merchant-v2/telegram/${file}`, import.meta.url), "utf8");
      expect(src, `${file} must not import @/modules`).not.toMatch(/from\s+["']@\/modules/);
      expect(src, `${file} must not import @/db`).not.toMatch(/from\s+["']@\/db/);
      expect(src, `${file} must not reference external CDN`).not.toMatch(/cdn\.tailwindcss|fonts\.googleapis/);
      expect(src, `${file} must not use native confirm`).not.toContain("window.confirm");
    }
    const css = readFileSync(new URL("../../src/ui/merchant-v2/telegram/telegram.module.css", import.meta.url), "utf8");
    expect(css).toContain("--mv2-surface");
    expect(css).toContain("--mv2-control-border");
    expect(css).not.toMatch(/tailwind/i);
  });

  test("offline guard and direct-page stage policy gate are wired", () => {
    for (const file of [
      "telegram-workspace-v2.tsx",
      "managed-bot-panel-v2.tsx",
      "store-bot-panel-v2.tsx",
      "notification-bot-panel-v2.tsx",
      "conversation-pairing-v2.tsx",
    ]) {
      const src = readFileSync(new URL(`../../src/ui/merchant-v2/telegram/${file}`, import.meta.url), "utf8");
      expect(src, `${file} must use useMerchantOnline`).toContain("useMerchantOnline");
    }
    const directPage = readFileSync(
      new URL("../../src/app/[locale]/app/stores/[storeId]/settings/telegram/direct/page.tsx", import.meta.url),
      "utf8",
    );
    expect(directPage).toContain("hasStageManagedPolicy()");
  });

  test("operation keys stay preserved in refs across uncertain retries", () => {
    const storePanel = readFileSync(
      new URL("../../src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx", import.meta.url),
      "utf8",
    );
    expect(storePanel).toContain("confirmKeyRef.current");
    expect(storePanel).toContain("m77-disconnect-check-status");
    expect(storePanel).toContain("disconnectIntentRef.current");

    const assistantPanel = readFileSync(
      new URL("../../src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx", import.meta.url),
      "utf8",
    );
    expect(assistantPanel).toContain("testKeyRef.current");
    expect(assistantPanel).toContain("disconnectKeyRef.current");
    expect(assistantPanel).toContain("recoverKeysRef.current[eventId] ??= newKey()");
    expect(assistantPanel).toContain("delete recoverKeysRef.current[eventId]");
    expect(assistantPanel).toContain("m80-disconnect-check-status");
    expect(assistantPanel).toContain("m80-rotate-check-status");
    expect(assistantPanel).toContain("m82-recover-check-status");
  });

  test("classifyTelegramErrorCode separates definite rejections from uncertain outcomes", () => {
    expect(classifyTelegramErrorCode("network")).toBe("uncertain");
    expect(classifyTelegramErrorCode("offline_before_send")).toBe("uncertain");
    expect(classifyTelegramErrorCode("internal")).toBe("uncertain");
    expect(classifyTelegramErrorCode("forbidden")).toBe("definite");
    expect(classifyTelegramErrorCode("notification_already_sent")).toBe("definite");
    expect(classifyTelegramErrorCode("notification_target_inactive")).toBe("definite");
    expect(classifyTelegramErrorCode("linking_disabled")).toBe("definite");
  });

  test("deriveStoreBotHubSummary and deriveAssistantHubSnapshot stay isolated and honest", () => {
    expect(deriveStoreBotHubSummary(unlinkedChannel)).toEqual({ hubState: "unlinked", botUsername: null });
    expect(deriveStoreBotHubSummary(activeChannelWithLink)).toEqual({
      hubState: "connected",
      botUsername: "synthetic_store_bot",
    });
    expect(deriveStoreBotHubSummary(activeChannelWithoutLink)).toEqual({
      hubState: "needs_attention",
      botUsername: "synthetic_store_bot",
    });
    expect(deriveStoreBotHubSummary(pollingChannel)).toEqual({ hubState: "linking", botUsername: null });
    expect(
      deriveStoreBotHubSummary(unlinkedChannel, {
        id: "m-1",
        expiresAt: "2026-12-30T10:00:00.000Z",
        managerLink: "https://t.me/manager_bot?start=x",
        telegramUserId: null,
        telegramUsername: null,
        botUsername: null,
      }),
    ).toEqual({ hubState: "linking", botUsername: null });

    const assistantSnap = deriveAssistantHubSnapshot(
      makeAssistantOverview({
        bot: {
          id: "b-1",
          status: "active",
          generation: 1,
          botUsername: "asst_bot",
          linkedTelegramUsername: null,
          activatedAt: "2026-12-29T10:00:00.000Z",
          lastTestAt: null,
          lastTestStatus: null,
          lastTestErrorCode: null,
        },
        readiness: {
          ...makeAssistantOverview().readiness,
          state: "attention",
          deliveryHealth: {
            ...makeAssistantOverview().readiness.deliveryHealth,
            failed: 1,
            degraded: true,
          },
          conversations: {
            ...makeAssistantOverview().readiness.conversations,
            primary: "notification_bot",
          },
        },
      }),
    );
    expect(assistantSnap.state).toBe("attention");
    expect(assistantSnap.degraded).toBe(true);
    expect(assistantSnap.conversationPrimary).toBe("notification_bot");
  });
});

describe("M73 — Telegram Hub navigation & stale-read honesty", () => {
  test("renders two distinct bot cards with single honest status and anchors in AR and EN", () => {
    for (const locale of ["ar", "en"] as const) {
      const html = renderToStaticMarkup(
        <TelegramHubNavV2
          locale={locale}
          storeBotState="connected"
          storeBotUsername="synthetic_store_bot"
          assistantState="connected_untested"
          assistantUsername="synthetic_assistant_bot"
          testOutcome="none"
          assistantDegraded={true}
          conversationPrimary="dashboard"
          readOnly={false}
          unavailableStoreBot={false}
          unavailableAssistant={false}
          storeCopy={myStoreCopy[locale]}
          notificationsCopy={notificationsCopy[locale]}
          v2Copy={merchantV2TelegramCopy[locale]}
        />,
      );
      expect(html).toContain('data-merchant-v2="m73-telegram-hub"');
      expect(html).toContain('href="#channel-title"');
      expect(html).toContain('href="#notifications-title"');
      expect(html).toContain("@synthetic_store_bot");
      expect(html).toContain("@synthetic_assistant_bot");
      expect(html).toContain(merchantV2TelegramCopy[locale].testEvidenceShort.none);
      expect(html).toContain(merchantV2TelegramCopy[locale].deliveryDegradedBadge);
      expect(html).toContain(merchantV2TelegramCopy[locale].conversationPrimaryShort.dashboard);
    }
  });

  test("hides historical connected/ready labels when verification is stale", () => {
    const html = renderToStaticMarkup(
      <TelegramHubNavV2
        locale="en"
        storeBotState="connected"
        storeBotUsername="synthetic_store_bot"
        storeBotStale={true}
        assistantState="ready"
        assistantUsername="synthetic_assistant_bot"
        testOutcome="current"
        assistantStale={true}
        assistantDegraded={true}
        conversationPrimary="notification_bot"
        readOnly={false}
        unavailableStoreBot={false}
        unavailableAssistant={false}
        storeCopy={myStoreCopy.en}
        notificationsCopy={notificationsCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
      />,
    );
    expect(html).toContain(merchantV2TelegramCopy.en.verificationStaleBadge);
    expect(html).not.toContain("@synthetic_store_bot");
    expect(html).not.toContain("@synthetic_assistant_bot");
    expect(html).not.toContain(merchantV2TelegramCopy.en.testEvidenceShort.current);
  });

  test("TelegramWorkspaceV2 coordinates Hub and both panels cleanly", () => {
    const html = renderToStaticMarkup(
      <TelegramWorkspaceV2
        storeId={storeId}
        storeName="Demo"
        locale="en"
        csrf="csrf-token"
        initialChannel={activeChannelWithLink}
        initialNotifications={makeAssistantOverview()}
        conversationReadiness={null}
        showDeliveryDetails={false}
        channelLabels={channelCopy.en}
        storeLabels={myStoreCopy.en}
        assistantLabels={notificationsCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        managed={true}
        owner={true}
        telegramApproved={true}
        notificationBotApproved={true}
        readOnly={false}
        canShareStore={true}
        storefrontDisconnectAllowed={true}
        assistantDisconnectAllowed={true}
        manualSetupAllowed={false}
      />,
    );
    expect(html).toContain('data-merchant-v2="m73-telegram-hub"');
    expect(html).toContain('data-merchant-v2="m74-store-bot-panel"');
    expect(html).toContain('data-merchant-v2="m79-assistant-panel"');
  });
});

describe("M74–M78 — StoreBotPanelV2 & Gate Parity", () => {
  test("preserves #channel-title sibling .connection-state and omits token input in managed mode", () => {
    const html = renderToStaticMarkup(
      <StoreBotPanelV2
        storeId={storeId}
        storeName="Demo Store"
        locale="ar"
        status={unlinkedChannel}
        csrf="csrf-token"
        copy={channelCopy.ar}
        v2Copy={merchantV2TelegramCopy.ar}
        errors={identityCopy.ar.errors}
        approved={true}
        disabled={false}
        managed={true}
        manualSetupAllowed={false}
        owner={true}
        canShareStore={false}
        disconnectAllowed={true}
      />,
    );
    expect(html).toContain('id="channel-title"');
    expect(html).toContain('data-state="unlinked"');
    expect(html).toContain("غير مربوط");
    expect(html).not.toContain('type="password"');
  });

  test("hides cancel button when polling and disconnectAllowed is false (stage policy parity)", () => {
    const html = renderToStaticMarkup(
      <StoreBotPanelV2
        storeId={storeId}
        storeName="Demo Store"
        locale="en"
        status={pollingChannel}
        csrf="csrf-token"
        copy={channelCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={true}
        manualSetupAllowed={false}
        owner={true}
        canShareStore={false}
        disconnectAllowed={false}
      />,
    );
    expect(html).not.toContain('data-merchant-v2="m77-disconnect-trigger"');
    expect(html).toContain('data-merchant-v2="m77-disconnect-blocked-stage"');
  });

  test("hides manual token form when !managed && !manualSetupAllowed", () => {
    const html = renderToStaticMarkup(
      <StoreBotPanelV2
        storeId={storeId}
        storeName="Demo Store"
        locale="en"
        status={unlinkedChannel}
        csrf="csrf-token"
        copy={channelCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={false}
        manualSetupAllowed={false}
        owner={true}
        canShareStore={false}
        disconnectAllowed={true}
      />,
    );
    expect(html).not.toContain('id="telegram-bot-token"');
    expect(html).toContain(merchantV2TelegramCopy.en.legacySetupUnavailableNote);
  });

  test("shows masked manual password input only when !managed && manualSetupAllowed", () => {
    const html = renderToStaticMarkup(
      <StoreBotPanelV2
        storeId={storeId}
        storeName="Demo Store"
        locale="en"
        status={unlinkedChannel}
        csrf="csrf-token"
        copy={channelCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={false}
        manualSetupAllowed={true}
        owner={true}
        canShareStore={false}
        disconnectAllowed={true}
      />,
    );
    expect(html).toContain('id="telegram-bot-token"');
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="off"');
  });

  test("M77 renders verified buyerLink only when canShareStore && buyerLink exist", () => {
    const withLink = renderToStaticMarkup(
      <StoreBotPanelV2
        storeId={storeId}
        storeName="Demo Store"
        locale="en"
        status={activeChannelWithLink}
        csrf="csrf-token"
        copy={channelCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={true}
        manualSetupAllowed={false}
        owner={true}
        canShareStore={true}
        disconnectAllowed={true}
      />,
    );
    expect(withLink).toContain('data-merchant-v2="m77-verified-buyer-link"');
    expect(withLink).toContain("https://t.me/synthetic_store_bot");
    expect(withLink).toContain('data-merchant-v2="m77-disconnect-trigger"');

    const withoutLink = renderToStaticMarkup(
      <StoreBotPanelV2
        storeId={storeId}
        storeName="Demo Store"
        locale="en"
        status={activeChannelWithoutLink}
        csrf="csrf-token"
        copy={channelCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={true}
        manualSetupAllowed={false}
        owner={true}
        canShareStore={true}
        disconnectAllowed={false}
      />,
    );
    expect(withoutLink).not.toContain('data-merchant-v2="m77-verified-buyer-link"');
    expect(withoutLink).not.toContain("https://t.me/synthetic_store_bot");
    expect(withoutLink).toContain(merchantV2TelegramCopy.en.activeWithoutLinkNotice);
    expect(withoutLink).not.toContain('data-merchant-v2="m77-disconnect-trigger"');
    expect(withoutLink).toContain('data-merchant-v2="m77-disconnect-blocked-stage"');
  });

  test("M76 ManagedBotPanelV2 renders zero token inputs", () => {
    const html = renderToStaticMarkup(
      <ManagedBotPanelV2
        storeId={storeId}
        purpose="merchant"
        csrf="csrf-token"
        locale="en"
        errors={identityCopy.en.errors}
        v2Copy={merchantV2TelegramCopy.en}
      />,
    );
    expect(html).toContain('data-merchant-v2="managed-bot-merchant"');
    expect(html).not.toContain('type="password"');
  });

  test("M78 DirectCreationFormV2 stays token-free and preserves return path", () => {
    const html = renderToStaticMarkup(
      <DirectCreationFormV2
        suggestedName="Store A"
        suggestedUsername="nkd_0123456789abcdef_bot"
        managerUsername="fixturestore_bot"
        purpose="storefront"
        currentPathHref={`/en/app/stores/${storeId}/settings/telegram?return=storefront#channel-title`}
        copy={directCreationCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
      />,
    );
    expect(html).toContain('data-merchant-v2="m78-direct-creation-form"');
    expect(html).toContain("data-direct-link=");
    expect(html).not.toContain('type="password"');
    expect(html).toContain("#channel-title");
  });
});

describe("M79 / M80 / M81 / M82 — NotificationBotPanelV2 & ConversationPairingV2", () => {
  test("never renders state-message-success for ready assistant and keeps single-path M81", () => {
    const overview = makeAssistantOverview({
      attempt: { id: "completed", state: "confirmed", expiresAt: "2026-12-29T09:10:00.000Z", candidate: null, deepLink: null },
      bot: {
        id: "bot-1",
        status: "active",
        generation: 1,
        botUsername: "synthetic_assistant_bot",
        linkedTelegramUsername: "owner_tg",
        activatedAt: "2026-12-29T09:00:00.000Z",
        lastTestAt: "2026-12-29T09:05:00.000Z",
        lastTestStatus: "sent",
        lastTestErrorCode: null,
      },
      target: { id: "t-1", active: true, generation: 1 },
      readiness: {
        ...makeAssistantOverview().readiness,
        state: "ready",
        connection: { state: "connected", managed: true },
        testEvidence: {
          outcome: "current",
          testedAt: "2026-12-29T09:05:00.000Z",
          currentTestedAt: "2026-12-29T09:05:00.000Z",
          errorCode: null,
        },
        operational: { eligible: true, status: "ready", reason: null },
        conversations: {
          applicable: true,
          featureEnabled: true,
          primary: "notification_bot",
          notificationBotStatus: "unpaired",
          storeBotStatus: "fallback_off",
          notificationBotReuseAvailable: true,
          storeBotReuseAvailable: false,
          storeBotFallbackEnabled: false,
          merchantRelayDisabled: false,
        },
      },
    });
    const html = renderToStaticMarkup(
      <NotificationBotPanelV2
        storeId={storeId}
        locale="en"
        initialOverview={overview}
        csrf="csrf-token"
        copy={notificationsCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={false}
        manualSetupAllowed={false}
        owner={true}
        disconnectAllowed={true}
      />,
    );
    expect(html).not.toContain(notificationsCopy.en.superseded);
    expect(html).toContain("state-message-info");
    expect(html).not.toContain("state-message-success");
    expect(html).not.toContain('data-merchant-v2="m80-rotate-trigger"');
    expect(html).not.toContain("Enable customer conversations on my assistant");
    expect(html).not.toContain("Test assistant conversations");
    expect(html).toContain('href="#conversation-pairing"');
  });

  test("M82 shows recover button ONLY for eligible statuses AND active merchant target", () => {
    const events = [
      {
        id: "evt-sent",
        eventType: "order.placed",
        eventVersion: 1,
        status: "sent",
        attempts: 1,
        nextAttemptAt: null,
        lastErrorCode: null,
        aggregateId: "ord-1",
        orderNumber: "NK-100",
        createdAt: "2026-12-29T09:00:00.000Z",
        sentAt: "2026-12-29T09:01:00.000Z",
      },
      {
        id: "evt-pending",
        eventType: "order.placed",
        eventVersion: 1,
        status: "pending",
        attempts: 0,
        nextAttemptAt: null,
        lastErrorCode: null,
        aggregateId: "ord-2",
        orderNumber: "NK-101",
        createdAt: "2026-12-29T09:02:00.000Z",
        sentAt: null,
      },
      {
        id: "evt-unknown",
        eventType: "payment.transfer_review",
        eventVersion: 1,
        status: "unknown",
        attempts: 1,
        nextAttemptAt: null,
        lastErrorCode: "timeout",
        aggregateId: "ord-3",
        orderNumber: "NK-102",
        createdAt: "2026-12-29T09:03:00.000Z",
        sentAt: null,
      },
      {
        id: "evt-failed",
        eventType: "order.placed",
        eventVersion: 1,
        status: "failed",
        attempts: 2,
        nextAttemptAt: null,
        lastErrorCode: "http_502",
        aggregateId: "ord-4",
        orderNumber: "NK-103",
        createdAt: "2026-12-29T09:04:00.000Z",
        sentAt: null,
      },
    ];

    const withActiveTarget = renderToStaticMarkup(
      <NotificationBotPanelV2
        storeId={storeId}
        locale="en"
        initialOverview={makeAssistantOverview({
          target: { id: "t-1", active: true, generation: 1 },
          eventCounts: { pending: 1, sent: 1, unknown: 1, failed: 1 },
          events,
        })}
        showDeliveryDetails={true}
        csrf="csrf-token"
        copy={notificationsCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={true}
        manualSetupAllowed={false}
        owner={true}
        disconnectAllowed={true}
      />,
    );
    expect(withActiveTarget).not.toContain('data-merchant-v2="m82-recover-sent"');
    expect(withActiveTarget).not.toContain('data-merchant-v2="m82-recover-pending"');
    expect(withActiveTarget).toContain('data-merchant-v2="m82-recover-unknown"');
    expect(withActiveTarget).toContain('data-merchant-v2="m82-recover-failed"');
    expect(withActiveTarget).toContain(notificationsCopy.en.recoverUnknownWarning);

    const withInactiveTarget = renderToStaticMarkup(
      <NotificationBotPanelV2
        storeId={storeId}
        locale="en"
        initialOverview={makeAssistantOverview({
          target: { id: "t-1", active: false, generation: 1 },
          eventCounts: { pending: 1, sent: 1, unknown: 1, failed: 1 },
          events,
        })}
        showDeliveryDetails={true}
        csrf="csrf-token"
        copy={notificationsCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={true}
        manualSetupAllowed={false}
        owner={true}
        disconnectAllowed={true}
      />,
    );
    expect(withInactiveTarget).not.toContain('data-merchant-v2="m82-recover-unknown"');
    expect(withInactiveTarget).not.toContain('data-merchant-v2="m82-recover-failed"');
    expect(withInactiveTarget).toContain('data-merchant-v2="m82-target-inactive-note"');
    expect(withInactiveTarget).toContain(merchantV2TelegramCopy.en.deliveryTargetInactiveHint);
  });

  test.each([
    [false, false, false, "dashboard"],
    [true, false, false, "enable"],
    [true, true, true, "dashboard"],
  ] as const)("M81 active %s saved %s disabled %s selects %s without granting consent", (active, saved, disabled, mode) => {
    const html = renderToStaticMarkup(
      <ConversationPairingV2
        csrf="csrf-token"
        locale="en"
        storeId={storeId}
        v2Copy={merchantV2TelegramCopy.en}
        readiness={{
          featureEnabled: true,
          merchantRelayDisabled: disabled,
          hasDeliveryPreference: saved,
          storeBotFallbackEnabled: false,
          primary: "dashboard",
          notificationBot: {
            status: "not_configured",
            configured: false,
            active,
            consented: false,
            tested: false,
            reuseAvailable: false,
          },
          storeBot: {
            status: "unpaired",
            configured: true,
            active: true,
            consented: false,
            reuseAvailable: false,
          },
          buyerReply: { status: "ready" },
          deliveryHealth: { pending: 0, sent: 0, failed: 0, unknown: 0 },
        }}
      />,
    );
    expect(html).toContain('id="conversation-pairing"');
    expect(html.includes('aria-label="Merchant Assistant"')).toBe(mode === "enable");
    expect(html).toMatch(new RegExp('<input[^>]*checked=""[^>]*value="' + mode + '"|<input[^>]*value="' + mode + '"[^>]*checked=""'));
    expect(html).not.toContain('aria-label="Store Bot (fallback)"');
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    if (active && !disabled) expect(html).toContain(merchantV2TelegramCopy.en.pairingFallbackScope);
  });
});
