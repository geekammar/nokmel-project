import { isProtectedRenderStaging } from "@/shared/staging-conversations";
import { stagingTelegramStoreEnabled } from "@/shared/staging-telegram";
import type { Database } from "@/db/types";
import { conversationsEnabled } from "@/modules/conversations";
import { AppError, assertUuid } from "@/modules/identity";
import { activeManagedOwner } from "../managed-bot-binding";
import { decryptChannelSecret } from "../secret-box";
import { createTelegramProvider } from "../telegram-api";
import { sendTelegramDelivery } from "../telegram-provider";
import {
  confirmRecipientPairing, consentToPairedRecipient, issueRecipientPairing, registerExistingOwnerProof,
  revokeTelegramRecipient, setTelegramRecipientPreference, testRecipientBinding,
} from "./pairing";
import { activePairingRow, pairingStorage } from "./pairing-storage";
import { sameActivation } from "./recipients";
import { recipientReader } from "./relay-storage";

export async function updateConversationPairing(
  db: Database, input: { storeId: string; ownerUserId: string; body: Record<string, unknown> },
  provider = createTelegramProvider(),
) {
  const { storeId, ownerUserId, body } = input;
  if (!conversationsEnabled(storeId)) throw new AppError("not_found", 404);
  if (isProtectedRenderStaging() && !stagingTelegramStoreEnabled(storeId)) throw new AppError("linking_disabled", 503);
  if (!(await activeManagedOwner(db, storeId, ownerUserId))) throw new AppError("forbidden", 403);
  const owner = { storeId, ownerUserId };
  const action = body.action;
  if (action === "policy") {
    if (typeof body.enabled !== "boolean" || typeof body.storeBotFallbackEnabled !== "boolean") {
      throw new AppError("invalid_input", 400, { field: "policy" });
    }
    const updated = await setTelegramRecipientPreference(pairingStorage(db, storeId, "store_bot"), {
      ...owner, enabled: body.enabled, storeBotFallbackEnabled: body.storeBotFallbackEnabled,
    });
    if (!updated) throw new AppError("conflict", 409);
    return { updated: true };
  }
  const route = body.route;
  if (route !== "store_bot" && route !== "notification_bot") {
    throw new AppError("invalid_input", 400, { field: "route" });
  }
  const port = pairingStorage(db, storeId, route);
  const selected = { ...owner, route } as const;
  const consent = { ...selected, consent: true as const, enableStoreBotFallback: body.enableStoreBotFallback === true };
  switch (action) {
    case "start": {
      const challenge = await issueRecipientPairing(port, selected);
      if (!challenge) throw new AppError("conflict", 409);
      return { challenge };
    }
    case "reuse":
      if (body.consent !== true) throw new AppError("invalid_input", 400, { field: "consent" });
      if (!(await registerExistingOwnerProof(port, consent))) {
        throw new AppError("conflict", 409);
      }
      break;
    case "confirm": {
      const id = assertUuid(body.challengeId, "challengeId");
      const confirmationCode = body.confirmationCode;
      if (body.consent !== true || typeof confirmationCode !== "string") {
        throw new AppError("invalid_input", 400, { field: "confirmationCode" });
      }
      await port.transaction(async (tx) => {
        const current = { transaction: async <T>(fn: (p: typeof tx) => Promise<T>) => fn(tx) };
        if (!(await confirmRecipientPairing(current, { ...selected, id, confirmationCode })) ||
          !(await consentToPairedRecipient(current, { ...consent, id }))) {
          throw new AppError("conflict", 409);
        }
      });
      break;
    }
    case "test": {
      const result = await testRecipientBinding(port, selected, async (binding, endpoint) => {
        const delivery = await db.transaction(async (tx) => {
          const active = await activePairingRow(tx, storeId, route);
          const state = await recipientReader(tx).loadRecipientState(storeId);
          const grant = state?.endpoints.find((entry) =>
            entry.ownerActive && entry.binding?.id === binding.id)?.binding;
          if (!active || !grant || state?.preference?.enabled === false || !sameActivation(active.bot, binding)) return null;
          return { token: decryptChannelSecret(active.row.botTokenCiphertext), locale: active.locale };
        });
        if (!delivery) return { status: "permanent_failure", fallbackAllowed: false };
        return sendTelegramDelivery(provider, {
          token: delivery.token, chatId: endpoint.telegramChatId,
          text: delivery.locale === "ar" ? "رسالة اختبار لاستلام محادثات العملاء من نكمل."
            : "Nokmel customer conversations test message.",
        });
      });
      if (result.status !== "sent") throw new AppError("conflict", 409);
      break;
    }
    case "revoke":
      if (!(await revokeTelegramRecipient(port, selected))) throw new AppError("conflict", 409);
      break;
    default:
      throw new AppError("invalid_input", 400, { field: "action" });
  }
  return { updated: true };
}
