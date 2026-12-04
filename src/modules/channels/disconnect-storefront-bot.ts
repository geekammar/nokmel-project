import { and, eq, inArray, isNull } from "drizzle-orm";
import { channelConnections, channelLinkAttempts, managedBotAttempts } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, type Principal } from "../identity";
import { activeManagedOwner } from "./managed-bot-binding";
import { encryptChannelSecret, generateChannelSecret, hashChannelSecret } from "./secret-box";

export async function disconnectStorefrontBot(
  db: Database,
  actor: Principal,
  storeId: string,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await activeManagedOwner(tx, storeId, actor.userId))) {
      throw new AppError("forbidden", 403);
    }

    // Fence managed provisioning before locking the connection.
    await tx.update(managedBotAttempts)
      .set({ revokedAt: now, challengeCiphertext: null })
      .where(and(
        eq(managedBotAttempts.storeId, storeId),
        eq(managedBotAttempts.purpose, "storefront"),
        isNull(managedBotAttempts.revokedAt),
      ));

    const secret = generateChannelSecret();
    const [connection] = await tx.update(channelConnections).set({
      status: "suspended",
      botUsername: null,
      providerBotId: null,
      classicCommandsReady: false,
      botTokenCiphertext: encryptChannelSecret(generateChannelSecret()),
      webhookSecretHash: hashChannelSecret(secret),
      webhookSecretCiphertext: encryptChannelSecret(secret),
      linkedTelegramUserId: null,
      linkedTelegramChatId: null,
      linkedTelegramUsername: null,
      providerVerifiedAt: null,
      activatedAt: null,
      updatedAt: now,
    }).where(and(
      eq(channelConnections.storeId, storeId),
      eq(channelConnections.provider, "telegram"),
    )).returning({ id: channelConnections.id });

    if (connection) {
      await tx.update(channelLinkAttempts)
        .set({ state: "superseded", secretCiphertext: null, updatedAt: now })
        .where(and(
          eq(channelLinkAttempts.connectionId, connection.id),
          inArray(channelLinkAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
        ));
    }
  });
}
