import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import {
  channelBuyerSessions,
  channelInquiries,
  channelUpdates,
  type ChannelBuyerSession,
  type ChannelConnection,
  type ChannelUpdate,
} from "@/db/schema";
import { getPublicStorefront } from "../stores";
import { getBuyerProduct } from "../catalog";
import { getBuyerOrder, loadOrderByCheckoutKey } from "../checkout";
import { AppError } from "../identity";
import { detectContentType, readMediaForViewer } from "../media";
import {
  dispatchBuyerIntentById,
  loadOrderReceiptIntent,
  loadWalletInstructionsIntent,
} from "../notifications";
import {
  getPaymentEvidenceById,
  submitManualPaymentEvidence,
  type PaymentBuyerActor,
} from "../payments";
import { botTokenFor } from "./connections";
import { loadBuyerSession } from "./buyer-session";
import { channelBotCopy, formatChannelPrice } from "./copy";
import { quantityWidgetCaption, renderQuantityWidget } from "./quantity-widget";
import { renderRichView } from "./render-rich";
import { loadChannelView } from "./load-view";
import type { ChannelNotice } from "./notices";
import { MAX_UPDATE_ATTEMPTS } from "./notices";
import {
  renderChannelView,
  renderQuantityNavigation,
  renderPaymentAcknowledgement,
  renderWalletInstructions,
  truncateTelegramText,
  type RenderedChannelView,
} from "./render-telegram";
import { loadNotificationBot, notificationBotToken } from "./notification-bot";
import { createNotificationTransport } from "./notification-transport";
import { TelegramProviderError, type TelegramBoldEntity, type TelegramProvider } from "./telegram-provider";

export type DeliveryOutcome = "processed" | "retry" | "abandoned";

async function markUpdate(
  db: Database,
  connectionId: string,
  updateId: number,
  status: "processed" | "failed" | "abandoned",
  errorCode?: string,
  now = new Date(),
): Promise<void> {
  await db
    .update(channelUpdates)
    .set({
      status,
      leaseUntil: null,
      lastErrorCode: errorCode ?? null,
      updatedAt: now,
    })
    .where(
      and(
        eq(channelUpdates.connectionId, connectionId),
        eq(channelUpdates.updateId, updateId),
      ),
    );
}

async function sessionPatch(
  db: Database,
  session: ChannelBuyerSession,
  patch: Partial<{
    view: "home" | "results" | "product";
    productId: string | null;
    navigationRevision: number;
    simpleView: boolean;
    activeMessageId: number | null;
    activeMessageKind: ChannelBuyerSession["activeMessageKind"];
    promptMessageId: number | null;
    paymentOrderId: string | null;
    paymentStep: "sender_phone" | "proof" | null;
    paymentInputUpdateId: number | null;
  }>,
  now: Date,
): Promise<void> {
  await db
    .update(channelBuyerSessions)
    .set({ ...patch, updatedAt: now })
    .where(
      and(
        eq(channelBuyerSessions.buyerId, session.buyerId),
        eq(channelBuyerSessions.storeId, session.storeId),
      ),
    );
}

async function deleteMessageQuietly(
  provider: TelegramProvider,
  input: { token: string; chatId: string; messageId: number },
): Promise<void> {
  try {
    await provider.deleteMessage(input);
  } catch {
    // Cleanup must not block delivery of the current view.
  }
}

async function deliverPrompt(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  session: ChannelBuyerSession,
  notice: ChannelNotice,
  now: Date,
): Promise<void> {
  const token = botTokenFor(connection);
  const copy = channelBotCopy[session.locale];
  const text = notice === "search_prompt" ? copy.searchPrompt : copy.sellerPrompt;
  if (session.promptMessageId) {
    try {
      await provider.editMessageText({
        token,
        chatId: update.telegramChatId,
        messageId: session.promptMessageId,
        text,
      });
      return;
    } catch (error) {
      if (error instanceof TelegramProviderError) {
        if (error.code === "message_not_modified") return;
        if (error.code !== "message_not_found") throw error;
      } else {
        throw error;
      }
    }
  }
  const sent = await provider.sendMessage({
    token,
    chatId: update.telegramChatId,
    text,
  });
  await sessionPatch(db, session, { promptMessageId: sent.messageId }, now);
}

async function inquiryDestination(
  db: Database,
  connection: ChannelConnection,
  mode: "storefront" | "notification",
) {
  if (mode === "notification") {
    const bot = await loadNotificationBot(db, connection.storeId);
    if (bot?.status !== "active" || !bot.linkedTelegramChatId) return null;
    return { chatId: bot.linkedTelegramChatId, username: bot.linkedTelegramUsername, token: () => notificationBotToken(bot) };
  }
  if (!connection.linkedTelegramChatId) return null;
  return { chatId: connection.linkedTelegramChatId, username: connection.linkedTelegramUsername, token: () => botTokenFor(connection) };
}

async function deliverView(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  notice: ChannelNotice,
  appOrigin: string,
  now: Date,
  options: { omitPhoto?: boolean; replyAfterMessageId?: number; forceNative?: boolean } = {},
): Promise<void> {
  if (!update.buyerId) throw new Error("Buyer is required for a browse update.");
  let session = await loadBuyerSession(db, update.buyerId, connection.storeId);
  if (!session) throw new Error("Buyer session was not found.");
  const storefront = await getPublicStorefront(db, connection.storeId);
  const copy = channelBotCopy[session.locale];
  if (storefront.status !== "active") {
    await provider.sendMessage({
      token: botTokenFor(connection),
      chatId: update.telegramChatId,
      text: copy.storeUnavailable,
    });
    return;
  }

  const contact = session.view === "home" && !storefront.hiddenStorefrontEntries.includes("contact")
    ? await inquiryDestination(db, connection, storefront.inquiryRecipient)
    : null;
  let loaded = await loadChannelView(db, storefront, session, contact?.username);
  const unavailableProduct = loaded.unavailableProduct;
  if (loaded.unavailableProduct) {
    const nextRevision = session.navigationRevision + 1;
    await sessionPatch(
      db,
      session,
      { view: "home", productId: null, navigationRevision: nextRevision },
      now,
    );
    session = {
      ...session,
      view: "home",
      productId: null,
      navigationRevision: nextRevision,
    };
    loaded = await loadChannelView(db, storefront, session, contact?.username);
  }

  const quantityWidgetEnabled = !options.forceNative && !session.simpleView &&
    process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true" &&
    !!provider.sendQuantityWidget && !!provider.answerQuantityWidget;
  const rendered = renderChannelView(loaded.view, {
    locale: session.locale,
    revision: session.navigationRevision,
    appOrigin,
    botUsername: connection.botUsername,
    quantityWidgetEnabled,
    productDetails: notice === "product_details",
  });
  const prefix =
    notice === "product_unavailable" || unavailableProduct
      ? `${copy.productUnavailable}\n\n`
      : notice === "quantity_stale"
        ? `${copy.quantityStale}\n\n`
        : notice === "checkout_invalid"
        ? `${copy.checkoutInvalid}\n\n`
        : notice === "checkout_stale"
          ? `${copy.checkoutStale}\n\n`
          : notice === "checkout_out_of_stock"
            ? `${copy.checkoutOutOfStock}\n\n`
            : notice === "checkout_unavailable"
              ? `${copy.checkoutUnavailable}\n\n`
              : notice === "checkout_payment_unavailable"
                ? `${copy.checkoutPaymentUnavailable}\n\n`
                : "";
  const content = prefix + (rendered.kind === "photo" ? rendered.caption : rendered.text);
  const text = truncateTelegramText(content, rendered.kind === "photo" ? 1_000 : 3_800);
  const preservedLength = text === content ? text.length : text.length - 1;
  const headingLength = prefix ? 0 : text.split("\n", 1)[0].length;
  const entities: TelegramBoldEntity[] | undefined = rendered.entities
    ?.map((entity) => ({ ...entity, offset: prefix.length + entity.offset }))
    .filter((entity) => entity.offset + entity.length <= preservedLength)
    ?? (headingLength ? [{ type: "bold", offset: 0, length: headingLength }] : undefined);
  let payload: RenderedChannelView =
    rendered.kind === "photo"
      ? { ...rendered, caption: text, entities }
      : { ...rendered, text, entities };

  let photo: Blob | undefined;
  if (payload.kind === "photo" && !options.omitPhoto && payload.mediaId) {
    const media = await readMediaForViewer(db, null, payload.mediaId).catch((error: unknown) => {
      if (error instanceof AppError && [401, 403, 404].includes(error.status)) return null;
      throw error;
    });
    if (media && media.storeId === connection.storeId) {
      photo = new Blob([new Uint8Array(media.bytes)], { type: media.contentType });
    }
  }
  if (payload.kind === "photo" && (options.omitPhoto || (payload.mediaId && !photo))) {
    const mediaNotice = session.locale === "ar" ? "تعذّر عرض الصورة." : "The image could not be displayed.";
    payload = {
      kind: "text",
      text: loaded.view.kind === "product" ? `${text}\n\n${mediaNotice}` : text,
      keyboard: payload.keyboard,
      entities,
      richProductText: payload.richProductText,
    };
  }
  const view = loaded.view;
  const showWidget = quantityWidgetEnabled && view.kind === "product" &&
    view.selectingQuantity && view.product.inStock;
  if (!showWidget && session.view === "quantity") {
    await sessionPatch(db, session, { view: "product" }, now);
    return deliverView(db, provider, connection, update, notice, appOrigin, now, options);
  }
  const richEligible = view.kind === "home" || view.kind === "product" || (view.kind === "checkout" && view.step === "review" && view.quote);
  const useRich = !options.forceNative && notice !== "product_details" && richEligible && !session.simpleView && !prefix &&
    process.env.TELEGRAM_RICH_STOREFRONT_ENABLED === "true" &&
    !!provider.sendRichMessage && !!provider.editRichMessage;
  let gallery: Blob[] | undefined;
  if (useRich && view.kind === "product" && (view.imageMediaIds?.length ?? 0) > 1) {
    const photos = await Promise.all(view.imageMediaIds!.map(async (id) => {
      if (payload.kind === "photo" && id === payload.mediaId && photo) return photo;
      try {
        const media = await readMediaForViewer(db, null, id);
        return media.storeId === connection.storeId
          ? new Blob([new Uint8Array(media.bytes)], { type: media.contentType })
          : null;
      } catch (error) {
        if (error instanceof AppError && [401, 403, 404].includes(error.status)) return null;
        throw error;
      }
    }));
    if (photos.every((image) => image !== null)) gallery = photos;
  }
  const richHtml = useRich
    ? renderRichView(payload.kind === "photo" && photo ? { ...payload, photoUrl: "tg://photo?id=storefront" } : payload, session.locale, gallery?.length)
    : undefined;
  const displayKind: ChannelBuyerSession["activeMessageKind"] = showWidget ? "widget" : richHtml ? "text" : payload.kind;
  const fallBackToNative = async () => {
    if (session.view === "quantity") {
      await sessionPatch(db, session, { view: "product" }, now);
    }
    await deliverView(db, provider, connection, update, notice, appOrigin, now, { ...options, forceNative: true });
  };

  const token = botTokenFor(connection);
  // An edit keeps the old position. Reply below the buyer's text unless a
  // previous delivery has already placed the active message there.
  const olderMessageId = session.activeMessageId !== null && (options.forceNative ||
    (options.replyAfterMessageId !== undefined && session.activeMessageId < options.replyAfterMessageId))
    ? session.activeMessageId : null;
  let activeMessageId = olderMessageId === null ? session.activeMessageId : null;
  const sameKind = activeMessageId !== null && !showWidget && session.activeMessageKind === displayKind;
  if (sameKind && activeMessageId) {
    try {
      if (richHtml && provider.editRichMessage) {
        await provider.editRichMessage({
          token, chatId: update.telegramChatId, messageId: activeMessageId,
          html: richHtml, keyboard: payload.keyboard, photo, gallery, rtl: session.locale === "ar",
        });
      } else if (payload.kind === "photo") {
        await provider.editMessageMedia({
          token,
          chatId: update.telegramChatId,
          messageId: activeMessageId,
          photoUrl: payload.photoUrl,
          photo,
          entities: payload.entities,
          caption: payload.caption,
          keyboard: payload.keyboard,
        });
      } else {
        await provider.editMessageText({
          token,
          chatId: update.telegramChatId,
          messageId: activeMessageId,
          text: payload.text,
          entities: payload.entities,
          keyboard: payload.keyboard,
        });
      }
    } catch (error) {
      if (!(error instanceof TelegramProviderError)) throw error;
      if (error.code === "message_not_modified") {
        // The active message already shows this view.
      } else if (error.code === "photo_rejected") {
        return deliverView(db, provider, connection, update, notice, appOrigin, now, { ...options, omitPhoto: true });
      } else if (error.code === "rich_rejected") {
        return fallBackToNative();
      } else if (error.code === "message_not_found") {
        activeMessageId = null;
      } else {
        throw error;
      }
    }
  } else if (activeMessageId) {
    await provider.deleteMessage({
      token,
      chatId: update.telegramChatId,
      messageId: activeMessageId,
    }).catch((error) => {
      if (error instanceof TelegramProviderError && error.code === "message_not_found") return;
      throw error;
    });
    activeMessageId = null;
  }

  if (!activeMessageId) {
    if (showWidget && view.kind === "product" && provider.sendQuantityWidget) {
      try {
        const sent = await provider.sendQuantityWidget({
          token,
          chatId: update.telegramChatId,
          html: renderQuantityWidget(view.product, session.locale, session.navigationRevision, view.cartQuantity),
          caption: quantityWidgetCaption(view.product, session.locale),
          keyboard: renderQuantityNavigation(view.cartCount, session.locale, session.navigationRevision),
        });
        activeMessageId = sent.messageId;
      } catch (error) {
        if (error instanceof TelegramProviderError && error.code === "widget_rejected") {
          return fallBackToNative();
        }
        throw error;
      }
    } else if (richHtml && provider.sendRichMessage) {
      try {
        const sent = await provider.sendRichMessage({
          token, chatId: update.telegramChatId, html: richHtml, keyboard: payload.keyboard, photo, gallery, rtl: session.locale === "ar",
        });
        activeMessageId = sent.messageId;
      } catch (error) {
        if (error instanceof TelegramProviderError && error.code === "rich_rejected") {
          return fallBackToNative();
        }
        throw error;
      }
    } else if (payload.kind === "photo") {
      const sent = await provider.sendPhoto({
        token,
        chatId: update.telegramChatId,
        photoUrl: payload.photoUrl,
        photo,
        entities: payload.entities,
        caption: payload.caption,
        keyboard: payload.keyboard,
      }).catch((error: unknown) => {
        if (error instanceof TelegramProviderError && error.code === "photo_rejected") return null;
        throw error;
      });
      if (!sent) return deliverView(db, provider, connection, update, notice, appOrigin, now, { ...options, omitPhoto: true });
      activeMessageId = sent.messageId;
    } else {
      const sent = await provider.sendMessage({
        token,
        chatId: update.telegramChatId,
        text: payload.text,
        entities: payload.entities,
        keyboard: payload.keyboard,
      });
      activeMessageId = sent.messageId;
    }
  }

  const promptToDelete = session.inputState === "none" ? session.promptMessageId : null;
  const messagePatch = {
    activeMessageId,
    activeMessageKind: displayKind,
    ...(promptToDelete !== null ? { promptMessageId: null } : {}),
  };
  if (olderMessageId !== null) {
    // Keep the previous message until its replacement has been sent and saved.
    // A concurrent navigation may have moved the session while Telegram responded.
    const [saved] = await db.update(channelBuyerSessions)
      .set({ ...messagePatch, updatedAt: now })
      .where(and(
        eq(channelBuyerSessions.buyerId, session.buyerId),
        eq(channelBuyerSessions.storeId, session.storeId),
        eq(channelBuyerSessions.activeMessageId, olderMessageId),
        eq(channelBuyerSessions.navigationRevision, session.navigationRevision),
      ))
      .returning({ buyerId: channelBuyerSessions.buyerId });
    const messageToDelete = saved ? olderMessageId : activeMessageId;
    if (messageToDelete !== null) {
      await deleteMessageQuietly(provider, { token, chatId: update.telegramChatId, messageId: messageToDelete });
    }
    if (!saved) return;
  } else {
    await sessionPatch(db, session, messagePatch, now);
  }
  if (promptToDelete !== null) {
    await deleteMessageQuietly(provider, { token, chatId: update.telegramChatId, messageId: promptToDelete });
  }
}

async function deliverInquiry(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  appOrigin: string,
  now: Date,
): Promise<void> {
  const [inquiry] = await db
    .select()
    .from(channelInquiries)
    .where(
      and(
        eq(channelInquiries.connectionId, connection.id),
        eq(channelInquiries.sourceUpdateId, update.updateId),
      ),
    )
    .limit(1);
  if (!inquiry) throw new Error("Inquiry was not found.");
  const session = await loadBuyerSession(db, inquiry.buyerId, connection.storeId);
  if (!session) throw new Error("Buyer session was not found.");
  const copy = channelBotCopy[session.locale];
  const token = botTokenFor(connection);
  let status = inquiry.status;

  const storefront = await getPublicStorefront(db, connection.storeId);
  const recipient = await inquiryDestination(db, connection, storefront.inquiryRecipient);
  if ((status === "pending" || status === "failed") && recipient) {
    const product = await getBuyerProduct(db, connection.storeId, {
      locale: session.locale,
      productId: inquiry.productId,
    });
    const productLink = connection.botUsername ? `https://t.me/${connection.botUsername}?start=p_${inquiry.productId}` : "";
    try {
      const sent = await provider.sendMessage({
        token: recipient.token(),
        chatId: recipient.chatId,
        text: copy.inquiryMessage({
          product: inquiry.productName,
          price: product ? formatChannelPrice(product.priceMinor, session.locale) : "",
          buyer: inquiry.buyerUsername
            ? `@${inquiry.buyerUsername}`
            : copy.buyerWithoutUsername,
          question: inquiry.question,
        }) + (productLink ? `\n\n${productLink}` : ""),
      });
      status = "sent";
      await db
        .update(channelInquiries)
        .set({
          status: "sent",
          providerMessageId: sent.messageId,
          deliveredAt: now,
        })
        .where(eq(channelInquiries.id, inquiry.id));
    } catch (error) {
      if (error instanceof TelegramProviderError) {
        status = error.code === "ambiguous" ? "unknown" : "failed";
        await db
          .update(channelInquiries)
          .set({ status })
          .where(eq(channelInquiries.id, inquiry.id));
      } else {
        throw error;
      }
    }
  } else if (status === "pending" && !recipient) {
    status = "failed";
    await db
      .update(channelInquiries)
      .set({ status: "failed" })
      .where(eq(channelInquiries.id, inquiry.id));
  }

  const acknowledgement =
    status === "sent"
      ? copy.sellerAck
      : status === "unknown"
        ? copy.sellerUnknown
        : copy.sellerFailed;
  await provider.sendMessage({
    token,
    chatId: update.telegramChatId,
    text: acknowledgement,
  });
  if (session.promptMessageId) {
    await deleteMessageQuietly(provider, {
      token,
      chatId: update.telegramChatId,
      messageId: session.promptMessageId,
    });
    await sessionPatch(db, session, { promptMessageId: null }, now);
  }
  await deliverView(db, provider, connection, update, "none", appOrigin, now);
}

async function deliverOrderConfirmed(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  session: ChannelBuyerSession,
  checkoutKey: string | undefined,
  appOrigin: string,
  now: Date,
): Promise<void> {
  if (!update.buyerId) throw new Error("Buyer is required for an order confirmation.");
  if (!checkoutKey) throw new Error("Checkout identity is required for receipt delivery.");
  const order = await loadOrderByCheckoutKey(
    db,
    { buyerId: session.buyerId, storeId: connection.storeId },
    checkoutKey,
  );
  if (!order) throw new Error("Confirmed order was not found.");
  const intent = await loadOrderReceiptIntent(db, connection.storeId, order.id);
  if (!intent) throw new Error("Receipt intent was not found.");
  const transport = createNotificationTransport(db, { provider, appOrigin });
  let retryRequired = false;
  if (intent.status === "pending" || intent.status === "failed") {
    const outcome = await dispatchBuyerIntentById(db, {
      intentId: intent.id,
      transport,
      now,
    });
    if (outcome === "retry" || outcome === "unknown") retryRequired = true;
  }
  if (order.paymentMethod === "manual_wallet") {
    const instructionsIntent = await loadWalletInstructionsIntent(
      db,
      connection.storeId,
      order.id,
    );
    if (!instructionsIntent) throw new Error("Wallet instruction intent was not found.");
    if (instructionsIntent.status === "pending" || instructionsIntent.status === "failed") {
      const outcome = await dispatchBuyerIntentById(db, {
        intentId: instructionsIntent.id,
        transport,
        now,
      });
      if (outcome === "retry" || outcome === "unknown") retryRequired = true;
    }
  }
  if (retryRequired) throw new TelegramProviderError("provider_unavailable");
  await deliverView(db, provider, connection, update, "none", appOrigin, now);
}

async function paymentOrderForUpdate(
  db: Database,
  connection: ChannelConnection,
  update: ChannelUpdate,
) {
  if (!update.buyerId || !update.paymentOrderId) {
    throw new Error("Payment order context is missing.");
  }
  const order = await getBuyerOrder(
    db,
    { buyerId: update.buyerId, storeId: connection.storeId },
    update.paymentOrderId,
  );
  if (!order) throw new Error("Payment order was not found.");
  return order;
}

async function sendSimplePaymentNotice(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  notice: ChannelNotice,
  now: Date,
): Promise<void> {
  const buyerSession = update.buyerId
    ? await loadBuyerSession(db, update.buyerId, connection.storeId)
    : null;
  const copy = channelBotCopy[buyerSession?.locale ?? "ar"];
  const text =
    notice === "payment_sender_phone_required"
      ? copy.senderPhonePrompt
      : notice === "payment_sender_phone_invalid"
        ? copy.senderPhoneInvalid
        : notice === "payment_proof_invalid"
          ? copy.proofInvalid
          : notice === "payment_already_submitted"
            ? copy.paymentAlreadySubmitted
            : notice === "payment_already_verified"
              ? copy.paymentAlreadyVerified
              : copy.paymentUnavailable;
  await provider.sendMessage({
    token: botTokenFor(connection),
    chatId: update.telegramChatId,
    text,
  });
  await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
}

async function deliverPaymentInstructions(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  notice: "payment_instructions" | "payment_proof_prompt",
  now: Date,
): Promise<void> {
  const buyerSession = update.buyerId
    ? await loadBuyerSession(db, update.buyerId, connection.storeId)
    : null;
  if (!buyerSession) throw new Error("Buyer session was not found.");
  const copy = channelBotCopy[buyerSession.locale];
  if (notice === "payment_proof_prompt") {
    await provider.sendMessage({
      token: botTokenFor(connection),
      chatId: update.telegramChatId,
      text: copy.proofPrompt,
    });
    await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
    return;
  }
  const order = await paymentOrderForUpdate(db, connection, update);
  const rendered = renderWalletInstructions(order, {
    locale: buyerSession.locale,
    revision: buyerSession.navigationRevision,
  });
  await provider.sendMessage({
    token: botTokenFor(connection),
    chatId: update.telegramChatId,
    text: rendered.text,
    keyboard: rendered.keyboard,
  });
  await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
}

async function deliverPaymentAcknowledgement(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  now: Date,
): Promise<void> {
  const order = await paymentOrderForUpdate(db, connection, update);
  const evidence = update.paymentEvidenceId
    ? await getPaymentEvidenceById(db, connection.storeId, update.paymentEvidenceId)
    : null;
  if (!evidence) throw new Error("Payment evidence was not found.");
  const buyerSession = update.buyerId
    ? await loadBuyerSession(db, update.buyerId, connection.storeId)
    : null;
  if (!buyerSession) throw new Error("Buyer session was not found.");
  const rendered = renderPaymentAcknowledgement(order, evidence, {
    locale: buyerSession.locale,
    revision: buyerSession.navigationRevision,
  });
  await provider.sendMessage({
    token: botTokenFor(connection),
    chatId: update.telegramChatId,
    text: rendered.text,
    keyboard: rendered.keyboard,
  });
  await sessionPatch(
    db,
    buyerSession,
    {
      paymentOrderId: null,
      paymentStep: null,
      paymentInputUpdateId: null,
    },
    now,
  );
  await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
}

async function deliverPaymentProofMedia(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  now: Date,
): Promise<void> {
  if (!update.buyerId || !update.paymentOrderId || !update.paymentProofFileId) {
    await sendSimplePaymentNotice(
      db,
      provider,
      connection,
      update,
      "payment_proof_invalid",
      now,
    );
    return;
  }
  const bytes = await provider.downloadFile({
    token: botTokenFor(connection),
    fileId: update.paymentProofFileId,
  });
  const contentType = detectContentType(bytes);
  if (!contentType) {
    await sendSimplePaymentNotice(
      db,
      provider,
      connection,
      update,
      "payment_proof_invalid",
      now,
    );
    return;
  }
  const actor: PaymentBuyerActor = {
    buyerId: update.buyerId,
    storeId: connection.storeId,
  };
  try {
    const submitted = await submitManualPaymentEvidence(db, actor, {
      orderId: update.paymentOrderId,
      submissionKey: `t:${connection.id}:${update.updateId}`,
      evidence: { kind: "screenshot", bytes, contentType },
      now,
    });
    await db
      .update(channelUpdates)
      .set({ paymentEvidenceId: submitted.evidence.id, updatedAt: now })
      .where(
        and(
          eq(channelUpdates.connectionId, connection.id),
          eq(channelUpdates.updateId, update.updateId),
        ),
      );
    await deliverPaymentAcknowledgement(
      db,
      provider,
      connection,
      { ...update, paymentEvidenceId: submitted.evidence.id },
      now,
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = (error as { code?: string }).code;
    if (
      code === "media_invalid" ||
      code === "payment_sender_phone_required" ||
      code === "payment_evidence_duplicate" ||
      code === "payment_already_submitted" ||
      code === "payment_already_verified" ||
      code === "payment_not_allowed" ||
      code === "payment_method_unavailable" ||
      code === "not_found"
    ) {
      const notice: ChannelNotice =
        code === "media_invalid"
          ? "payment_proof_invalid"
          : code === "payment_sender_phone_required"
            ? "payment_sender_phone_required"
            : code === "payment_evidence_duplicate" || code === "payment_already_submitted"
              ? "payment_already_submitted"
              : code === "payment_already_verified"
                ? "payment_already_verified"
                : "payment_unavailable";
      await sendSimplePaymentNotice(db, provider, connection, update, notice, now);
      return;
    }
    throw error;
  }
}

export async function deliverUpdate(
  db: Database,
  input: {
    connection: ChannelConnection;
    update: ChannelUpdate;
    checkoutKey?: string;
    widgetQueryId?: string;
    startMessageId?: number;
    buyerTextMessageId?: number;
    provider: TelegramProvider;
    appOrigin: string;
    now?: Date;
  },
): Promise<DeliveryOutcome> {
  const now = input.now ?? new Date();
  const { connection, update, provider } = input;
  const notice = (update.notice as ChannelNotice) || "none";
  try {
    const storefront = await getPublicStorefront(db, connection.storeId);
    const buyerSession = update.buyerId
      ? await loadBuyerSession(db, update.buyerId, connection.storeId)
      : null;
    const copy = channelBotCopy[buyerSession?.locale ?? storefront.defaultLocale];
    const token = botTokenFor(connection);

    if (input.widgetQueryId) {
      try {
        await provider.answerQuantityWidget?.({
          token,
          queryId: input.widgetQueryId,
          result: notice === "none" ? "ok" : "unavailable",
        });
      } catch {
        // The committed cart and updated product card remain the source of truth.
      }
      if (notice === "quantity_stale") {
        const session = update.buyerId
          ? await loadBuyerSession(db, update.buyerId, connection.storeId)
          : null;
        if (session?.activeMessageKind === "widget") {
          await sessionPatch(
            db,
            session,
            {
              ...(session.view === "quantity" ? { view: "product" } : {}),
              navigationRevision: session.navigationRevision + 1,
            },
            now,
          );
          await deliverView(
            db,
            provider,
            connection,
            update,
            notice,
            input.appOrigin,
            now,
            { forceNative: true },
          );
        }
        await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
        return "processed";
      }
      if (notice !== "none") {
        await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
        return "processed";
      }
    }
    if (update.callbackQueryId) {
      try {
        await provider.answerCallbackQuery({
          token,
          callbackQueryId: update.callbackQueryId,
          ...(notice === "stale_menu" ? { text: copy.staleMenu } : {}),
        });
      } catch {
        // Answering the callback is a UI convenience; the durable message state still applies.
      }
    }

    if (notice === "stale_menu") {
      await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
      return "processed";
    }

    if (
      notice === "link_waiting" ||
      notice === "link_expired" ||
      notice === "link_ambiguous" ||
      notice === "store_unavailable" ||
      notice === "invalid_input"
    ) {
      const text =
        notice === "link_waiting"
          ? copy.linkWaiting
          : notice === "link_expired"
            ? copy.linkExpired
            : notice === "link_ambiguous"
              ? copy.linkAmbiguous
              : notice === "store_unavailable"
                ? copy.storeUnavailable
                : copy.invalidInput;
      await provider.sendMessage({
        token,
        chatId: update.telegramChatId,
        text,
      });
      await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
      return "processed";
    }

    if (notice === "order_confirmed") {
      if (!update.buyerId) throw new Error("Buyer is required for an order confirmation.");
      const session = await loadBuyerSession(db, update.buyerId, connection.storeId);
      if (!session) throw new Error("Buyer session was not found.");
      await deliverOrderConfirmed(db, provider, connection, update, session, input.checkoutKey, input.appOrigin, now);
      await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
      return "processed";
    }

    if (
      notice === "payment_sender_phone_required" ||
      notice === "payment_sender_phone_invalid" ||
      notice === "payment_proof_invalid" ||
      notice === "payment_already_submitted" ||
      notice === "payment_already_verified" ||
      notice === "payment_unavailable"
    ) {
      await sendSimplePaymentNotice(db, provider, connection, update, notice, now);
      return "processed";
    }

    if (notice === "payment_instructions" || notice === "payment_proof_prompt") {
      await deliverPaymentInstructions(
        db,
        provider,
        connection,
        update,
        notice,
        now,
      );
      return "processed";
    }

    if (notice === "payment_evidence_submitted") {
      await deliverPaymentAcknowledgement(db, provider, connection, update, now);
      return "processed";
    }

    if (notice === "payment_proof_media") {
      await deliverPaymentProofMedia(db, provider, connection, update, now);
      return "processed";
    }

    if (notice === "search_prompt" || notice === "seller_prompt") {
      if (!update.buyerId) throw new Error("Buyer is required for a prompt.");
      const session = await loadBuyerSession(db, update.buyerId, connection.storeId);
      if (!session) throw new Error("Buyer session was not found.");
      await deliverPrompt(db, provider, connection, update, session, notice, now);
      await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
      return "processed";
    }

    if (notice === "ask_seller_delivery") {
      await deliverInquiry(db, provider, connection, update, input.appOrigin, now);
      await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
      return "processed";
    }

    await deliverView(
      db,
      provider,
      connection,
      update,
      notice,
      input.appOrigin,
      now,
      {
        replyAfterMessageId: input.startMessageId ??
          (buyerSession?.checkoutInputUpdateId === update.updateId ? input.buyerTextMessageId : undefined),
      },
    );
    await markUpdate(db, connection.id, update.updateId, "processed", undefined, now);
    return "processed";
  } catch (error) {
    const errorCode =
      error instanceof TelegramProviderError ? error.code : "internal";
    const abandoned = update.attempts >= MAX_UPDATE_ATTEMPTS;
    await markUpdate(
      db,
      connection.id,
      update.updateId,
      abandoned ? "abandoned" : "failed",
      errorCode,
      now,
    );
    return abandoned ? "abandoned" : "retry";
  }
}
