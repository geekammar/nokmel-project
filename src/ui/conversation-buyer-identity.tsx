import type { ConversationsCopy } from "@/i18n/conversations";
import { conversationBuyerLabel, type ConversationBuyer } from "./conversation-context";

/** Same in the inbox and thread. Use the existing store buyer UUID prefix,
 * never a Telegram identity; this display hint is not an authorization key. */
export function ConversationBuyerIdentity({ buyer, copy }: { buyer: ConversationBuyer; copy: ConversationsCopy }) {
  return (
    <span className="conversation-buyer-identity">
      <bdi>{conversationBuyerLabel(buyer, copy)}</bdi>{" "}
      <bdi dir="ltr" className="conversation-buyer-ref">#{buyer.buyerId.slice(0, 8)}</bdi>
    </span>
  );
}
