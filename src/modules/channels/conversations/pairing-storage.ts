import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { conversationTelegramBindings as bindings, conversationTelegramChallenges as challenges,
  conversationTelegramPolicies as policies } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { conversationsEnabled } from "@/modules/conversations";
import { activeManagedOwner } from "../managed-bot-binding";
import { activeNotificationBot, activeStoreBot, loadConfirmedOwnerEvidence } from "./existing-owner-proof";
import type { PairingTransaction } from "./pairing";
import { sameActivation, type BotActivation, type RecipientRoute } from "./recipients";
import { loadRelayBots, recipientReader } from "./relay-storage";

export async function activePairingRow(tx: Transaction, storeId: string, route: RecipientRoute) {
  const rows = await loadRelayBots(tx, storeId);
  if (!rows) return null;
  const row = route === "store_bot" ? rows.storeBot : rows.notificationBot;
  const bot = route === "store_bot" ? rows.storeBot && activeStoreBot(rows.storeBot)
    : rows.notificationBot && activeNotificationBot(rows.notificationBot);
  return row && bot ? { row, bot, locale: rows.store.locale } : null;
}

export function challengeActivation(bot: BotActivation) {
  return and(eq(challenges.storeId, bot.storeId),
    eq(bot.route === "store_bot" ? challenges.storeBotId : challenges.notificationBotId, bot.botId),
    eq(challenges.providerBotId, bot.providerBotId), eq(challenges.activationStamp, bot.activationStamp));
}

const wallClock = sql`clock_timestamp()`;

function routeColumn(route: RecipientRoute, table: typeof challenges | typeof bindings) {
  return route === "store_bot" ? table.storeBotId : table.notificationBotId;
}

function botValues(bot: BotActivation) {
  return {
    storeBotId: bot.route === "store_bot" ? bot.botId : null,
    notificationBotId: bot.route === "notification_bot" ? bot.botId : null,
    providerBotId: bot.providerBotId,
    activationStamp: bot.activationStamp,
  };
}

export function pairingStorage(db: Database, storeId: string, route: RecipientRoute) {
  return {
    transaction<T>(callback: (port: PairingTransaction) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        // Keep consent, revocation and challenge changes serialized with webhook observation.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conversation-pairing:${storeId}`}, 0))`);
        const reader = recipientReader(tx);
        const revokeChallenges = (selected?: RecipientRoute) => tx.update(challenges).set({ revokedAt: wallClock })
          .where(and(eq(challenges.storeId, storeId), isNull(challenges.revokedAt),
            selected ? sql`${routeColumn(selected, challenges)} is not null` : undefined));

        return callback({
          ownerIsActive: (owner) => activeManagedOwner(tx, storeId, owner.ownerUserId),
          loadFeatureEnabled: async () => conversationsEnabled(storeId),
          loadActiveBot: async (_store, selected) => (await activePairingRow(tx, storeId, selected))?.bot ?? null,
          loadPreference: async () => {
            const [policy] = await tx.select().from(policies).where(eq(policies.storeId, storeId)).for("share");
            return policy ? {
              storeId, enabled: !policy.merchantRelayDisabledAt, storeBotFallbackEnabled: policy.storeBotFallbackEnabled,
            } : null;
          },
          loadOwnerEvidence: async (bot, ownerId) => {
            const current = await activePairingRow(tx, storeId, bot.route);
            return current && sameActivation(current.bot, bot)
              ? loadConfirmedOwnerEvidence(tx, bot, ownerId, current.row) : null;
          },
          loadBinding: async (_store, selected) => (await reader.loadRecipientState(storeId))?.endpoints
            .find(({ activeBot }) => activeBot.route === selected)?.binding ?? null,
          insertChallenge: async (challenge) => {
            await revokeChallenges(challenge.route);
            const [row] = await tx.insert(challenges).values({
              ...botValues(challenge), storeId, ownerUserId: challenge.ownerUserId, tokenHash: challenge.secretHash,
              expectedTelegramUserId: challenge.expectedTelegramUserId, expiresAt: challenge.expiresAt,
            }).returning({ id: challenges.id });
            return row;
          },
          loadChallenge: async (_store, key) => {
            const active = await activePairingRow(tx, storeId, route);
            if (!active) return null;
            const [row] = await tx.select().from(challenges).where(and(challengeActivation(active.bot),
              gt(challenges.expiresAt, wallClock),
              "id" in key ? eq(challenges.id, key.id) : eq(challenges.tokenHash, key.secretHash),
            )).for("update");
            if (!row) return null;
            return {
              ...active.bot, id: row.id, ownerUserId: row.ownerUserId, secretHash: row.tokenHash,
              state: row.revokedAt ? "cancelled" : row.confirmedAt ? "consumed"
                : row.observedAt ? "awaiting_confirmation" : "awaiting_telegram",
              candidate: row.observedChatId && row.observedTelegramUserId ? {
                telegramChatId: row.observedChatId, telegramUserId: row.observedTelegramUserId,
              } : null,
              confirmationHash: row.confirmationHash, confirmedAt: row.confirmedAt, expiresAt: row.expiresAt,
              expectedTelegramUserId: row.expectedTelegramUserId,
            };
          },
          observeChallenge: async (challenge, candidate, confirmationHash) => {
            const [observed] = await tx.update(challenges).set({
              observedAt: wallClock, observedChatId: candidate.telegramChatId,
              observedTelegramUserId: candidate.telegramUserId, confirmationHash,
            }).where(and(challengeActivation(challenge), eq(challenges.id, challenge.id),
              isNull(challenges.revokedAt), isNull(challenges.observedAt), gt(challenges.expiresAt, wallClock),
            )).returning({ id: challenges.id });
            return Boolean(observed);
          },
          consumeChallenge: async (challenge) => {
            const [confirmed] = await tx.update(challenges).set({ confirmedAt: wallClock, testedAt: wallClock })
              .where(and(challengeActivation(challenge), eq(challenges.id, challenge.id),
                isNull(challenges.revokedAt), isNull(challenges.confirmedAt), gt(challenges.expiresAt, wallClock),
              )).returning({ id: challenges.id });
            return Boolean(confirmed);
          },
          writeBinding: async (binding) => {
            // Reusing an old verified link must not erase a more recent rejection.
            const [previous] = await tx.select({ unreachableAt: bindings.unreachableAt }).from(bindings).where(and(
              eq(bindings.storeId, storeId), eq(bindings.userId, binding.ownerUserId),
              eq(routeColumn(binding.route, bindings), binding.botId), eq(bindings.providerBotId, binding.providerBotId),
              eq(bindings.activationStamp, binding.activationStamp), eq(bindings.chatId, binding.telegramChatId),
            )).orderBy(desc(bindings.consentedAt)).limit(1);
            const unreachableAt = previous?.unreachableAt &&
              (!binding.testedAt || previous.unreachableAt >= binding.testedAt) ? previous.unreachableAt : null;
            await tx.update(bindings).set({ revokedAt: wallClock }).where(and(eq(bindings.storeId, storeId),
              eq(routeColumn(binding.route, bindings), binding.botId), isNull(bindings.revokedAt)));
            await tx.insert(bindings).values({
              ...botValues(binding), storeId, userId: binding.ownerUserId,
              chatId: binding.telegramChatId, telegramUserId: binding.telegramUserId,
              verifiedAt: binding.verifiedAt, consentedAt: wallClock, testedAt: binding.testedAt, unreachableAt,
            });
          },
          markTested: async (binding) => {
            const [updated] = await tx.update(bindings).set({ testedAt: wallClock, unreachableAt: null }).where(and(
              eq(bindings.storeId, storeId), eq(bindings.id, binding.id), isNull(bindings.revokedAt),
            )).returning({ id: bindings.id });
            return Boolean(updated);
          },
          revokeRoute: async (_store, selected) => {
            await revokeChallenges(selected);
            await tx.update(bindings).set({ revokedAt: wallClock }).where(and(eq(bindings.storeId, storeId),
              sql`${routeColumn(selected, bindings)} is not null`, isNull(bindings.revokedAt)));
          },
          setPreference: async (input) => {
            const values = {
              merchantRelayDisabledAt: input.enabled ? null : wallClock,
              storeBotFallbackEnabled: input.storeBotFallbackEnabled,
            };
            await tx.insert(policies).values({ storeId, ...values }).onConflictDoUpdate({ target: policies.storeId, set: values });
            if (!input.enabled) await revokeChallenges();
          },
        });
      });
    },
  };
}
