import { discoveryStorefrontStart } from "./discovery-storefront-start";
import { authenticatedControlledCodActor } from "./controlled-cod-witness";
import { managedChildScope, permitsStagingChildIngress } from "./staging-managed-proof";
import { and, eq, sql } from "drizzle-orm";
import type { Database, Transaction } from "@/db/types";
import {
  channelBuyerSessions,
  channelUpdates,
  stores,
  type ChannelBuyerSession,
  type ChannelConnection,
  type ChannelUpdate,
} from "@/db/schema";
import { AppError, assertUuid } from "../identity";
import { getPublicStorefront } from "../stores";
import { resolveBuyerSession } from "./buyer-session";
import { recordLinkCandidate } from "./link-candidate";
import { deliverUpdate, type DeliveryOutcome } from "./deliver";
import {
  DELIVERY_LEASE_MS,
  MAX_UPDATE_ATTEMPTS,
  type ChannelNotice,
} from "./notices";
import { routeCallback, resumeConversationShopping, routeCallbackData, routeMedia, routeText, type SessionPatch } from "./route-browse";
import { routeQuantityRequest } from "./route-quantity";
import { decryptChannelSecret, verifyChannelSecret } from "./secret-box";
import type { TelegramProvider } from "./telegram-provider";
import { parseStartCommand, parseTelegramUpdate, type TelegramUpdate } from "./telegram-update";
import {
  assertTelegramProviderUserId,
  assertWebhookSecretHeader,
  decodeChannelCallback,
  WEBHOOK_BODY_MAX_BYTES,
} from "./validation";
import { loadConnection } from "./connections";
import { channelUpdateKey } from "./update-key";
import { recordPresentationEvent, storefrontPresentation } from "./storefront-presentation";
import { interceptConversationUpdate } from "./conversations/relay-ingress";
import type { ScheduleConversationDelivery } from "./conversations/relay-worker";
import { interceptConversationPairing } from "./conversations/relay-pairing-observer";
import { activeStoreBot } from "./conversations/existing-owner-proof";
import { relayPromptScope, removePromptMessages, retirePrompts } from "./conversations/relay-prompts";
import { conversationsEnabled } from "@/modules/conversations";

export type WebhookOutcome =
  | "processed"
  | "ignored"
  | "duplicate"
  | "busy"
  | "retry"
  | "abandoned";

type ClaimedUpdate =
  | { mode: "new"; attempts: number }
  | { mode: "retry"; attempts: number }
  | { mode: "duplicate" }
  | { mode: "abandoned" }
  | { mode: "busy" };

async function claimUpdate(
  tx: Transaction,
  input: {
    connection: ChannelConnection;
    update: TelegramUpdate;
    kind: "link" | "browse";
    chatId: string;
    callbackQueryId: string | null;
    now: Date;
  },
): Promise<ClaimedUpdate> {
  const { connection, update, kind, chatId, callbackQueryId, now } = input;
  const key = {
    connectionId: connection.id, providerBotId: connection.providerBotId ?? "", updateId: update.updateId,
  };
  {
    const [inserted] = await tx
      .insert(channelUpdates)
      .values({
        ...key,
        storeId: connection.storeId,
        kind,
        status: "delivering",
        notice: "none",
        telegramChatId: chatId,
        callbackQueryId,
        attempts: 1,
        leaseUntil: new Date(now.getTime() + DELIVERY_LEASE_MS),
        receivedAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ attempts: channelUpdates.attempts });
    if (inserted) return { mode: "new" as const, attempts: inserted.attempts };

    const [existing] = await tx
      .select()
      .from(channelUpdates)
      .where(channelUpdateKey(key))
      .for("update")
      .limit(1);
    if (!existing) throw new AppError("conflict", 409);
    if (existing.status === "processed") return { mode: "duplicate" as const };
    if (existing.status === "abandoned") return { mode: "abandoned" as const };
    if (existing.leaseUntil && existing.leaseUntil.getTime() > now.getTime()) {
      return { mode: "busy" as const };
    }
    const attempts = existing.attempts + 1;
    if (attempts > MAX_UPDATE_ATTEMPTS) {
      await tx
        .update(channelUpdates)
        .set({ status: "abandoned", leaseUntil: null, updatedAt: now })
        .where(channelUpdateKey(key));
      return { mode: "abandoned" as const };
    }
    await tx
      .update(channelUpdates)
      .set({
        status: "delivering",
        attempts,
        leaseUntil: new Date(now.getTime() + DELIVERY_LEASE_MS),
        updatedAt: now,
      })
      .where(channelUpdateKey(key));
    return { mode: "retry" as const, attempts };
  }
}

function patchValues(patch: SessionPatch): SessionPatch {
  return {
    view: patch.view,
    languageReturnView: patch.languageReturnView,
    locale: patch.locale,
    categoryId: patch.categoryId,
    searchQuery: patch.searchQuery,
    offersOnly: patch.offersOnly,
    cursorStack: patch.cursorStack,
    productId: patch.productId,
    productPhotoIndex: patch.productPhotoIndex,
    cartPage: patch.cartPage,
    cartEditor: patch.view === "cart" ? patch.cartEditor : null,
    inputState: patch.inputState,
    pendingProductId: patch.pendingProductId,
    navigationRevision: patch.navigationRevision,
    simpleView: patch.simpleView,
    checkoutStep: patch.checkoutStep,
    checkoutQuoteId: patch.checkoutQuoteId,
    checkoutZoneQuery: patch.checkoutZoneQuery,
    checkoutInputUpdateId: patch.checkoutInputUpdateId,
    paymentOrderId: patch.paymentOrderId,
    paymentStep: patch.paymentStep,
    paymentInputUpdateId: patch.paymentInputUpdateId,
    lastOrderId: patch.lastOrderId,
    ordersCursorStack: patch.ordersCursorStack,
  };
}

async function applySessionPatch(
  db: Database,
  session: ChannelBuyerSession,
  patch: Partial<SessionPatch>,
  now: Date,
): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  const values = patchValues({ ...session, ...patch } as SessionPatch);
  await db
    .update(channelBuyerSessions)
    .set({ ...values, updatedAt: now })
    .where(
      and(
        eq(channelBuyerSessions.buyerId, session.buyerId),
        eq(channelBuyerSessions.storeId, session.storeId),
      ),
    );
}

export async function handleTelegramWebhook(
  db: Database,
  input: {
    connectionId: unknown;
    secretHeader: string | undefined;
    rawBody: string | Buffer;
    provider: TelegramProvider;
    appOrigin: string;
    scheduleConversationDelivery?: ScheduleConversationDelivery;
    now?: Date;
  },
): Promise<WebhookOutcome> {
  const connectionId = assertUuid(input.connectionId, "connectionId");
  const now = input.now ?? new Date();
  const rawLength =
    typeof input.rawBody === "string"
      ? Buffer.byteLength(input.rawBody, "utf8")
      : input.rawBody.byteLength;
  if (rawLength > WEBHOOK_BODY_MAX_BYTES) throw new AppError("webhook_invalid", 400);

  const connection = await loadConnection(db, connectionId);
  if (!connection || connection.provider !== "telegram") throw new AppError("not_found", 404);
  const secretHeader = assertWebhookSecretHeader(input.secretHeader);
  if (!verifyChannelSecret(secretHeader, connection.webhookSecretHash)) {
    throw new AppError("webhook_unauthorized", 401);
  }

  const update = parseTelegramUpdate(input.rawBody);
  if (!update.message && !update.callbackQuery && !update.widgetQuery) return "ignored";
  const sender = update.message?.from ?? update.callbackQuery?.from ?? update.widgetQuery?.from;
  const chat = update.message?.chat ?? update.callbackQuery?.chat ?? update.widgetQuery?.chat;
  if (!sender || !chat || sender.isBot || chat.type !== "private" || chat.id !== sender.id) {
    return "ignored";
  }
  assertTelegramProviderUserId(sender.id, "from");
  if (!(await permitsStagingChildIngress(db, { purpose: "storefront", botId: connection.providerBotId, botUsername: connection.botUsername,
      rowId: connection.id, storeId: connection.storeId, webhookUrl: connection.webhookUrl,
      linking: connection.status === "linking", userId: sender.id }))) return "ignored";

  const conversation = await interceptConversationUpdate(db, {
    bot: { route: "store_bot", row: connection }, update, provider: input.provider,
    scheduleConversationDelivery: input.scheduleConversationDelivery,
  });
  const recoverStorefront = conversation === "recover_storefront" || conversation === "restore_inquiry_origin";
  if (conversation === "processed" || conversation === "duplicate") return conversation;
  if (await interceptConversationPairing(db, activeStoreBot(connection), update, input.provider)) return "processed";

  const kind: "link" | "browse" = connection.status === "linking" ? "link" : "browse";
  if (update.widgetQuery && kind !== "browse") return "ignored";
  const key = {
    connectionId: connection.id, providerBotId: connection.providerBotId ?? "", updateId: update.updateId,
  };
  const decision = await db.transaction(async (tx) => {
    const ownerStart = update.message?.text && parseStartCommand(update.message.text) &&
      (kind === "link" || connection.linkedTelegramUserId === sender.id) &&
      managedChildScope()?.mode === "discovery" ? update.message : null;
    if (ownerStart) {
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, connection.storeId)).for("update");
    } else if (kind === "browse") {
      // Claiming an update takes a connection FK lock. Keep store -> connection
      // -> buyer order consistent with linking and checkout before that claim.
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, connection.storeId)).for("share");
    }
    const claimed = await claimUpdate(tx, {
      connection,
      update,
      kind,
      chatId: chat.id,
      callbackQueryId: update.callbackQuery?.id ?? null,
      now,
    });
    if (claimed.mode === "duplicate") return { outcome: "duplicate" as const };
    if (claimed.mode === "abandoned") return { outcome: "abandoned" as const };
    if (claimed.mode === "busy") return { outcome: "busy" as const };
    if (claimed.mode === "retry") return { outcome: "deliver" as const };

    let notice: ChannelNotice = "none";
    let buyerId: string | null = null;
    let paymentOrderId: string | null = null;
    let paymentEvidenceId: string | null = null;
    let paymentProofFileId: string | null = null;
    let retired: { telegramMessageId: string }[] = [];
    let viewRevision: number | null = null;
    let interaction: "classic_command" | "rich_message_button" | "widget_query" | undefined;

    const activated = ownerStart && await discoveryStorefrontStart(tx, connection, ownerStart, now);
    if (activated) Object.assign(connection, activated);
    if (kind === "link" && !activated) {
      const result = await recordLinkCandidate(tx, connection, update, now);
      notice = result.notice;
      if (result.processed) {
        await tx
          .update(channelUpdates)
          .set({ status: "processed", leaseUntil: null, updatedAt: now })
          .where(channelUpdateKey(key));
        return { outcome: "ignored" as const };
      }
    } else if (connection.status === "suspended" || !connection.providerBotId) {
      notice = "store_unavailable";
    } else {
      const storefront = await getPublicStorefront(tx, connection.storeId);
      if (storefront.status !== "active") {
        notice = "store_unavailable";
      } else {
        const resolved = await resolveBuyerSession(
          tx,
          connection,
          storefront,
          sender,
          now,
        );
        buyerId = resolved.buyer.id;
        const checkoutActor = authenticatedControlledCodActor({ storeId: connection.storeId, buyerId,
          connectionId: connection.id, providerBotId: connection.providerBotId, privateTelegramId: sender.id });
        const { widget } = storefrontPresentation({
          merchantMode: storefront.telegramStorefrontMode,
          buyerClassic: resolved.session.simpleView,
          botId: connection.providerBotId,
          recoveryReady: connection.classicCommandsReady,
        });
        let result;
        if (recoverStorefront) {
          result = await resumeConversationShopping(tx, resolved.session);
        } else if (update.widgetQuery) {
          result = await routeQuantityRequest(tx, resolved.session, update.widgetQuery, now, widget);
          if (result.notice === "none") interaction = "widget_query";
        } else if (update.callbackQuery) {
          const callback = routeCallbackData(update.callbackQuery.data);
          if (!callback) {
            result = { patch: {}, notice: "invalid_input" as const };
          } else {
            result = await routeCallback(tx, {
              checkoutActor,
              storeId: connection.storeId,
              locale: resolved.session.locale,
              session: resolved.session,
              callback,
              messageId: update.callbackQuery.messageId,
              widgetEnabled: widget,
              now,
            });
            if (result.notice !== "stale_menu" && resolved.session.activeMessageKind === "rich" &&
                update.callbackQuery.messageId === resolved.session.activeMessageId &&
                "revision" in callback && callback.revision === resolved.session.navigationRevision) {
              interaction = "rich_message_button";
            }
          }
        } else if (update.message?.mediaKind) {
          result = routeMedia(resolved.session);
          if (result.notice === "payment_proof_media") {
            if (!update.message.fileId) {
              result = { patch: {}, notice: "payment_proof_invalid" } as const;
            } else {
              result.paymentProofFileId = update.message.fileId;
            }
          }
        } else if (update.message?.text) {
          result = await routeText(tx, {
            checkoutActor,
            storeId: connection.storeId,
            updateId: update.updateId,
            buyer: resolved.buyer,
            session: resolved.session,
            text: activated ? "/start" : update.message.text,
            now,
          });
          if (result.notice === "classic_recovery") interaction = "classic_command";
        } else {
          result = { patch: {}, notice: "invalid_input" as const };
        }
        notice = result.notice;
        paymentOrderId = result.paymentOrderId ?? null;
        paymentEvidenceId = result.paymentEvidenceId ?? null;
        paymentProofFileId = result.paymentProofFileId ?? null;
        viewRevision = result.patch.navigationRevision ?? resolved.session.navigationRevision;
        await applySessionPatch(tx, resolved.session, result.patch, now);
        if (viewRevision !== resolved.session.navigationRevision && conversationsEnabled(connection.storeId)) {
          const bot = activeStoreBot(connection);
          if (bot) retired = await retirePrompts(tx, relayPromptScope(bot, chat.id), sql`input_revision <> ${viewRevision}`);
        }
      }
    }

    await tx
      .update(channelUpdates)
      .set({
        ...(activated && kind === "link" ? { kind: "browse" as const } : {}),
        notice,
        viewRevision,
        buyerId,
        paymentOrderId,
        paymentEvidenceId,
        paymentProofFileId,
        updatedAt: now,
      })
      .where(channelUpdateKey(key));
    return { outcome: "deliver" as const, interaction, retired };
  });
  if (decision.outcome !== "deliver") return decision.outcome;
  if (decision.retired?.length) {
    await removePromptMessages(input.provider, decryptChannelSecret(connection.botTokenCiphertext), chat.id, decision.retired);
  }
  if (decision.interaction) recordPresentationEvent({ event: "buyer_interaction", surface: decision.interaction });

  const [row] = await db
    .select()
    .from(channelUpdates)
    .where(channelUpdateKey(key))
    .limit(1);
  if (!row) throw new AppError("internal", 500);
  if (row.status === "processed") return "duplicate";
  if (row.status === "abandoned") return "abandoned";
  const callback = decodeChannelCallback(update.callbackQuery?.data);
  const message = update.message;
  const buyerTextMessageId = message?.text ? message.messageId : undefined;
  const startMessageId = message?.text && parseStartCommand(message.text) ? buyerTextMessageId : undefined;
  const outcome: DeliveryOutcome = await deliverUpdate(db, {
    connection,
    update: row as ChannelUpdate,
    widgetQueryId: update.widgetQuery?.id,
    startMessageId,
    returnFromConversationMessageId: conversation === "recover_storefront" ? update.callbackQuery?.messageId : undefined,
    buyerTextMessageId,
    scheduleMerchantAlert: input.scheduleConversationDelivery,
    checkoutKey: callback?.action === "confirm_cod" ? callback.key : undefined,
    confirmationMessageId: callback?.action === "confirm_cod" ? update.callbackQuery?.messageId : undefined,
    provider: input.provider,
    appOrigin: input.appOrigin,
    now,
  });
  return outcome;
}
