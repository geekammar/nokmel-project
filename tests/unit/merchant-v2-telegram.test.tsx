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
  NotificationBotPanelV2,
  StoreBotPanelV2,
  TelegramHubNavV2,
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

describe("Merchant V2 Telegram architecture boundaries", () => {
  test("isolated telegram UI never imports modules/db/secrets or external CDNs", () => {
    const files = [
      "telegram-hub-nav-v2.tsx",
      "managed-bot-panel-v2.tsx",
      "store-bot-panel-v2.tsx",
      "notification-bot-panel-v2.tsx",
      "conversation-pairing-v2.tsx",
      "direct-creation-form-v2.tsx",
      "types.ts",
      "index.ts",
    ];
    for (const file of files) {
      const src = readFileSync(new URL(`../../src/ui/merchant-v2/telegram/${file}`, import.meta.url), "utf8");
      expect(src, `${file} must not import @/modules`).not.toMatch(/from\s+["']@\/modules/);
      expect(src, `${file} must not import @/db`).not.toMatch(/from\s+["']@\/db/);
      expect(src, `${file} must not reference external CDN`).not.toMatch(/cdn\.tailwindcss|fonts\.googleapis/);
    }
    const css = readFileSync(new URL("../../src/ui/merchant-v2/telegram/telegram.module.css", import.meta.url), "utf8");
    expect(css).toContain("--mv2-surface");
    expect(css).toContain("--mv2-control-border");
    expect(css).not.toMatch(/window\.confirm|tailwind/i);
  });

  test("operation keys stay preserved in refs across uncertain retries", () => {
    const storePanel = readFileSync(
      new URL("../../src/ui/merchant-v2/telegram/store-bot-panel-v2.tsx", import.meta.url),
      "utf8",
    );
    expect(storePanel).toContain("confirmKeyRef.current");
    expect(storePanel).not.toContain("window.confirm");

    const assistantPanel = readFileSync(
      new URL("../../src/ui/merchant-v2/telegram/notification-bot-panel-v2.tsx", import.meta.url),
      "utf8",
    );
    expect(assistantPanel).toContain("testKeyRef.current");
    expect(assistantPanel).toContain("disconnectKeyRef.current");
    expect(assistantPanel).toContain("recoverKeysRef.current[eventId] ??= newKey()");
    expect(assistantPanel).toContain("delete recoverKeysRef.current[eventId]");
    expect(assistantPanel).not.toContain("window.confirm");
  });
});

describe("M73 — Telegram Hub navigation", () => {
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
      expect(html).not.toContain(locale === "ar" ? "غير مربوط" : "Not linked");
    }
  });
});

describe("M74–M78 — StoreBotPanelV2", () => {
  test("preserves #channel-title sibling .connection-state contract and omits token input in managed mode", () => {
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

  test("shows masked manual password input only in legacy non-managed mode", () => {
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
        owner={true}
        canShareStore={false}
        disconnectAllowed={true}
      />,
    );
    expect(html).toContain('id="telegram-bot-token"');
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="off"');
  });

  test("M77 renders verified buyerLink only when canShareStore && buyerLink exist, never synthesizes URL", () => {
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
  test("never renders state-message-success for ready assistant and keeps test evidence honest", () => {
    const overview = makeAssistantOverview({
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
        managed={true}
        owner={true}
        disconnectAllowed={true}
      />,
    );
    expect(html).toContain("state-message-info");
    expect(html).not.toContain("state-message-success");
    // Single-path M81: no duplicate consent/enable/test buttons in NotificationBotPanelV2!
    expect(html).not.toContain("Enable customer conversations on my assistant");
    expect(html).not.toContain("Test assistant conversations");
    expect(html).toContain('href="#conversation-pairing"');
  });

  test("M82 shows recover button ONLY for eligible event statuses and warns on unknown", () => {
    const overview = makeAssistantOverview({
      eventCounts: { pending: 1, processing: 1, sent: 2, unknown: 1, failed: 1, superseded: 0, abandoned: 0 },
      intentCounts: { pending: 1, sent: 2, unknown: 0, failed: 0 },
      events: [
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
      ],
    });
    const html = renderToStaticMarkup(
      <NotificationBotPanelV2
        storeId={storeId}
        locale="en"
        initialOverview={overview}
        showDeliveryDetails={true}
        csrf="csrf-token"
        copy={notificationsCopy.en}
        v2Copy={merchantV2TelegramCopy.en}
        errors={identityCopy.en.errors}
        approved={true}
        disabled={false}
        managed={true}
        owner={true}
        disconnectAllowed={true}
      />,
    );
    expect(html).not.toContain('data-merchant-v2="m82-recover-sent"');
    expect(html).not.toContain('data-merchant-v2="m82-recover-pending"');
    expect(html).toContain('data-merchant-v2="m82-recover-unknown"');
    expect(html).toContain('data-merchant-v2="m82-recover-failed"');
    expect(html).toContain(notificationsCopy.en.recoverUnknownWarning);
  });

  test("M81 ConversationPairingV2 separates routes and states conversations-only fallback scope", () => {
    const html = renderToStaticMarkup(
      <ConversationPairingV2
        csrf="csrf-token"
        locale="en"
        storeId={storeId}
        v2Copy={merchantV2TelegramCopy.en}
        readiness={{
          featureEnabled: true,
          merchantRelayDisabled: false,
          storeBotFallbackEnabled: false,
          primary: "dashboard",
          notificationBot: {
            status: "not_configured",
            configured: false,
            active: false,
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
    expect(html).toContain('aria-label="Merchant Assistant"');
    expect(html).toContain('aria-label="Store Bot (fallback)"');
    expect(html).toContain(merchantV2TelegramCopy.en.pairingFallbackScope);
  });
});
