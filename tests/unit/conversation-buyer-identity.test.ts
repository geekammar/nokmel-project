import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { conversationsCopy } from "@/i18n/conversations";
import { ConversationBuyerIdentity } from "@/ui/conversation-buyer-identity";

const a = "d0b21dca-4cbc-4d59-99cc-3ddfb8190853";
const b = "533f0951-6a8f-4cf2-b341-cac034aee7fb";
function render(locale: "ar" | "en", buyerId: string, buyerDisplayName: string | null) {
  return renderToStaticMarkup(createElement(ConversationBuyerIdentity, {
    buyer: { buyerId, buyerDisplayName }, copy: conversationsCopy[locale],
  }));
}

describe("merchant buyer identity", () => {
  it("distinguishes same-name buyers without exposing their entire internal identifiers", () => {
    for (const id of [a, b]) {
      const card = render("ar", id, " سارة ");
      expect(card).toContain("<bdi>سارة</bdi>");
      expect(card).toContain(`<bdi dir="ltr" class="conversation-buyer-ref">#${id.slice(0, 8)}</bdi>`);
      expect(card).not.toContain(id);
    }
  });
  it.each(["ar", "en"] as const)("keeps one stable tag when names are missing, renamed or mixed-direction (%s)", locale => {
    for (const name of [null, "  ", "Sara سارة"]) {
      const card = render(locale, a, name);
      expect(card.match(/#d0b21dca/g)).toHaveLength(1);
      expect(card).toContain(`<bdi>${name?.trim() || conversationsCopy[locale].detail.buyer}</bdi>`);
    }
  });
});
