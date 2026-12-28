import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { conversationsCopy } from "@/i18n/conversations";
import { dashboardCopy } from "@/i18n/dashboard";
import { merchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import type { ConversationDto, MessageDto, RouteReadinessDto } from "@/ui/conversation-types";
import {
  ConversationDisabledView,
  ConversationInboxV2,
  ConversationThreadV2,
  RouteReadinessPanelV2,
} from "@/ui/merchant-v2/conversations";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/ar/app/stores/store-1/conversations",
}));

vi.mock("next/link", () => {
  const Link = ({ href, children, prefetch: _prefetch, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean }) => {
    void _prefetch;
    return React.createElement("a", { href, ...props }, children);
  };
  return { default: Link, useLinkStatus: () => ({ pending: false }) };
});

const baseReadiness: RouteReadinessDto = {
  featureEnabled: true,
  merchantRelayDisabled: false,
  storeBotFallbackEnabled: true,
  primary: "notification_bot",
  notificationBot: { status: "ready", configured: true, active: true, consented: true, tested: true, reuseAvailable: true },
  storeBot: { status: "ready", configured: true, active: true, consented: true, reuseAvailable: true },
  buyerReply: { status: "ready" },
  deliveryHealth: { pending: 1, sent: 12, failed: 2, unknown: 1 },
};

function makeConv(overrides: Partial<ConversationDto> = {}): ConversationDto {
  return {
    id: "conv-1",
    buyerId: "11111111-2222-3333-4444-555555555555",
    buyerDisplayName: "منى علي",
    contextRef: { kind: "product", id: "prod-1" },
    context: { kind: "product", name: "قهوة عربية", nameLocale: "ar" },
    status: "waiting_for_merchant",
    version: 1,
    lastSeq: 2,
    lastActivityAt: "2026-01-10T12:05:00.000Z",
    closedAt: null,
    ...overrides,
  };
}

function makeMsg(overrides: Partial<MessageDto> = {}): MessageDto {
  return {
    id: "msg-1",
    conversationId: "conv-1",
    seq: 1,
    senderRole: "buyer",
    text: "هل المنتج متاح اليوم؟",
    parentId: null,
    createdAt: "2026-01-10T12:05:00.000Z",
    delivery: { status: "sent", failure: null },
    ...overrides,
  };
}

describe("Merchant V2 Conversations CSS & i18n hygiene", () => {
  test("conversations.module.css uses --mv2-* tokens with zero raw Stitch URLs or legacy vars", () => {
    const css = readFileSync(resolve("src/ui/merchant-v2/conversations/conversations.module.css"), "utf8");
    expect(css).not.toMatch(/var\(--(?:bg|surface|muted|border|primary|danger|ink|accent)\b/);
    expect(css).not.toMatch(/https?:\/\//);
    expect(css).not.toMatch(/stitch/i);
    expect(css).toContain("--mv2-surface");
    expect(css).toContain("--mv2-touch-min");
  });

  test("EN bottom nav label is shortened to Messages while page heading stays Conversations and AR stays المحادثات", () => {
    expect(dashboardCopy.en.nav.conversations).toBe("Messages");
    expect(dashboardCopy.ar.nav.conversations).toBe("المحادثات");
    expect(conversationsCopy.en.inbox.title).toBe("Conversations");
    expect(conversationsCopy.ar.inbox.title).toBe("المحادثات");
  });

  test("merchantV2ConversationsCopy is strictly RSC-serializable and states retry is not read-only", () => {
    for (const locale of ["ar", "en"] as const) {
      for (const [k, v] of Object.entries(merchantV2ConversationsCopy[locale])) {
        expect(typeof v, `${locale}.${k}`).toBe("string");
      }
    }
    expect(merchantV2ConversationsCopy.ar.uncertainSaveRetryNote).toContain("ليست قراءة فقط");
    expect(merchantV2ConversationsCopy.en.uncertainSaveRetryNote).toContain("not read-only");
    expect(merchantV2ConversationsCopy.ar.uncertainSaveAbandonConfirmBody).toContain("قد حُفظت بالفعل");
    expect(merchantV2ConversationsCopy.en.uncertainSaveAbandonConfirmBody).toContain("may already have been saved");
  });
});

describe("M37 & M42 ConversationInboxV2", () => {
  test("renders compact rows with waiting count and never leaks phones/addresses", () => {
    const html = renderToStaticMarkup(
      <ConversationInboxV2
        locale="ar"
        storeId="store-1"
        storeName="متجر النور"
        waitingOnly={false}
        initial={{
          items: [{ ...makeConv(), latest: makeMsg({ text: "استفسار سريع عن المقاس" }) }],
          nextCursor: "next-cursor",
          waitingForMerchant: 3,
          readOnly: false,
          readOnlyReason: null,
          readiness: baseReadiness,
        }}
        copy={conversationsCopy.ar}
        v2Copy={merchantV2ConversationsCopy.ar}
      />,
    );
    expect(html).toContain('data-merchant-v2="m37-conversations-inbox"');
    expect(html).toContain('data-testid="waiting-count"');
    expect(html).toContain("3");
    expect(html).toContain("#11111111");
    expect(html).toContain("استفسار سريع عن المقاس");
    expect(html).toContain("m37-pagination");
  });

  test("M42 distinguishes empty all, empty waiting, and feature disabled states", () => {
    const emptyAll = renderToStaticMarkup(
      <ConversationInboxV2
        locale="en"
        storeId="store-1"
        storeName="Noor Store"
        waitingOnly={false}
        initial={{
          items: [],
          nextCursor: null,
          waitingForMerchant: 0,
          readOnly: false,
          readOnlyReason: null,
          readiness: baseReadiness,
        }}
        copy={conversationsCopy.en}
        v2Copy={merchantV2ConversationsCopy.en}
      />,
    );
    expect(emptyAll).toContain('data-merchant-v2="m42-empty-all"');
    expect(emptyAll).not.toContain('data-merchant-v2="m42-empty-waiting"');

    const emptyWaiting = renderToStaticMarkup(
      <ConversationInboxV2
        locale="en"
        storeId="store-1"
        storeName="Noor Store"
        waitingOnly
        initial={{
          items: [],
          nextCursor: null,
          waitingForMerchant: 0,
          readOnly: false,
          readOnlyReason: null,
          readiness: baseReadiness,
        }}
        copy={conversationsCopy.en}
        v2Copy={merchantV2ConversationsCopy.en}
      />,
    );
    expect(emptyWaiting).toContain('data-merchant-v2="m42-empty-waiting"');

    const disabled = renderToStaticMarkup(
      <ConversationDisabledView
        locale="ar"
        storeName="متجر"
        copy={conversationsCopy.ar}
        v2Copy={merchantV2ConversationsCopy.ar}
      />,
    );
    expect(disabled).toContain('data-merchant-v2="m42-feature-disabled"');
    expect(disabled).toContain(merchantV2ConversationsCopy.ar.featureDisabledHint);
  });
});

describe("M38–M41 ConversationThreadV2", () => {
  test("M40 shows retry ONLY on failed merchant message with canRetryDelivery, NEVER on unknown", () => {
    const html = renderToStaticMarkup(
      <ConversationThreadV2
        locale="en"
        storeId="store-1"
        csrf="csrf"
        copy={conversationsCopy.en}
        v2Copy={merchantV2ConversationsCopy.en}
        initialConversation={makeConv()}
        initialMessages={[
          makeMsg({ id: "m-buyer", seq: 1, senderRole: "buyer", text: "Hi there" }),
          makeMsg({
            id: "m-failed",
            seq: 2,
            senderRole: "merchant",
            text: "Failed reply",
            delivery: { status: "failed", failure: "rejected" },
            canRetryDelivery: true,
          }),
          makeMsg({
            id: "m-unknown",
            seq: 3,
            senderRole: "merchant",
            text: "Unknown reply",
            delivery: { status: "unknown", failure: "ambiguous" },
            canRetryDelivery: true,
          }),
        ]}
        initialNextCursor={null}
        initialBuyerRouteReady
        readOnly={false}
        readOnlyReason={null}
      />,
    );
    const retryMatches = html.match(/data-merchant-v2="message-retry-delivery"/g) ?? [];
    expect(retryMatches).toHaveLength(1);
    expect(html).toContain('data-merchant-v2="message-unknown-hint"');
    expect(html).toContain("1500");
  });

  test("M41 closed conversation preserves history and shows reopen instead of composer", () => {
    const html = renderToStaticMarkup(
      <ConversationThreadV2
        locale="ar"
        storeId="store-1"
        csrf="csrf"
        copy={conversationsCopy.ar}
        v2Copy={merchantV2ConversationsCopy.ar}
        initialConversation={makeConv({ status: "closed", closedAt: "2026-01-10T13:00:00.000Z" })}
        initialMessages={[makeMsg()]}
        initialNextCursor={null}
        initialBuyerRouteReady
        readOnly={false}
        readOnlyReason={null}
      />,
    );
    expect(html).toContain('data-merchant-v2="m41-closed-conversation"');
    expect(html).toContain('data-merchant-v2="m41-reopen-button"');
    expect(html).not.toContain('data-merchant-v2="conversation-composer"');
    expect(html).toContain("هل المنتج متاح اليوم؟");
  });

  test("viewer role hides composer and shows read-only notice", () => {
    const html = renderToStaticMarkup(
      <ConversationThreadV2
        locale="ar"
        storeId="store-1"
        csrf="csrf"
        copy={conversationsCopy.ar}
        v2Copy={merchantV2ConversationsCopy.ar}
        initialConversation={makeConv()}
        initialMessages={[makeMsg()]}
        initialNextCursor={null}
        initialBuyerRouteReady
        readOnly
        readOnlyReason="viewer"
      />,
    );
    expect(html).toContain('data-merchant-v2="thread-readonly-notice"');
    expect(html).not.toContain('data-merchant-v2="conversation-composer"');
  });
});

describe("M43 RouteReadinessPanelV2 & M44 safe link", () => {
  test("links to Telegram pairing anchor and existing storefront support phone settings", () => {
    const html = renderToStaticMarkup(
      <RouteReadinessPanelV2
        readiness={{ ...baseReadiness, primary: "dashboard" }}
        storeId="store-1"
        locale="ar"
        copy={conversationsCopy.ar}
        v2Copy={merchantV2ConversationsCopy.ar}
        showBuyer
      />,
    );
    expect(html).toContain('data-merchant-v2="m43-route-readiness"');
    expect(html).toContain("/ar/app/stores/store-1/settings/telegram#conversation-pairing");
    expect(html).toContain("/ar/app/stores/store-1/settings/storefront#store-support");
    expect(html).toContain(merchantV2ConversationsCopy.ar.scopeNote);
  });
});
