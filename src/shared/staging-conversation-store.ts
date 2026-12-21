import { syntheticStagingConversationStore } from "./staging-conversations";
import { stagingTelegramPilot } from "./staging-telegram";

/** A server policy adapter: commerce consumes only the selected store ID. */
export function approvedStagingConversationStore() {
  return syntheticStagingConversationStore() ?? stagingTelegramPilot()?.storeId ?? null;
}
