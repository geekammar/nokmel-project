import { channelLinkAttempts, notificationBotAttempts } from "../../src/db/schema";
import type { Executor } from "../../src/db/types";
import { encryptChannelSecret, hashChannelSecret } from "../../src/modules/channels/secret-box";

/** Synthetic markers. These never reach a Telegram provider or a hosted store. */
export const viewerTelegramFixture = {
  storefront: "fixture_storefront_link".padEnd(43, "S"),
  notification: "fixture_notification_link".padEnd(43, "N"),
  candidateName: "fixture_temporary_candidate",
  candidateUserId: "987654321",
} as const;

export async function seedViewerTelegramAttempts(
  db: Executor,
  scope: { storeId: string; connectionId: string; botId: string },
) {
  const candidate = {
    state: "candidate_recorded" as const,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    candidateRecordedAt: new Date(),
    candidateTelegramUserId: viewerTelegramFixture.candidateUserId,
    candidateChatId: viewerTelegramFixture.candidateUserId,
    candidateUsername: "fixture_candidate",
    candidateDisplayName: viewerTelegramFixture.candidateName,
  };
  await db.insert(channelLinkAttempts).values({
    storeId: scope.storeId, connectionId: scope.connectionId,
    ...candidate,
    secretHash: hashChannelSecret(viewerTelegramFixture.storefront),
    secretCiphertext: encryptChannelSecret(viewerTelegramFixture.storefront),
  });
  await db.insert(notificationBotAttempts).values({
    storeId: scope.storeId, botId: scope.botId,
    ...candidate,
    secretHash: hashChannelSecret(viewerTelegramFixture.notification),
    secretCiphertext: encryptChannelSecret(viewerTelegramFixture.notification),
  });
}
