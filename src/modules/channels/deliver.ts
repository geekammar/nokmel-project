import { controlledCodRequested, isControlledOrder } from "../controlled-cod";
import { controlledAlertAllowed } from "./controlled-cod-witness";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { isManagerChildRow } from "./manager-identities";
import { and, eq, isNull, lte, or } from "drizzle-orm";
import type { Database } from "@/db/types";
import { resolveStorefrontLabels } from "@/shared/storefront-labels";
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
import { getBuyerOrder, loadOrderByCheckoutKey, CART_QUANTITY_MAX } from "../checkout";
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
import { renderRichProduct } from "./render-rich";
import { loadChannelView } from "./load-view";
import type { ChannelNotice } from "./notices";
import { DELIVERY_LEASE_MS, MAX_UPDATE_ATTEMPTS } from "./notices";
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
import { scheduleStagingOrderPlacedAlert, type ScheduleStagingOrderAlert } from "./staging-order-alerts";
import { TelegramProviderError, type TelegramTextEntity, type TelegramProvider } from "./telegram-provider";
import { channelUpdateKey } from "./update-key";
import { ensureClassicCommands, recordPresentationEvent, storefrontPresentation } from "./storefront-presentation";
import { conversationsEnabled } from "@/modules/conversations";

export type DeliveryOutcome = "processed" | "retry" | "abandoned";

class UnknownViewSend extends Error {}
class ViewDeliveryBusy extends Error {}

async function markUpdate(
  db: Database,
  update: ChannelUpdate,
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
    .where(and(channelUpdateKey(update), eq(channelUpdates.attempts, update.attempts)));
}

async function savePromptMessage(
  db: Database,
  session: ChannelBuyerSession,
  promptMessageId: number | null,
  now: Date,
): Promise<void> {
  await db
    .update(channelBuyerSessions)
    .set({ promptMessageId, updatedAt: now })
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
  await savePromptMessage(db, session, sent.messageId, now);
}

async function inquiryDestination(
  db: Database,
  connection: ChannelConnection,
  mode: "storefront" | "notification",
) {
  if (mode === "notification") {
    const bot = await loadNotificationBot(db, connection.storeId);
    if (bot?.status !== "active" || isManagerChildRow(bot) || !bot.linkedTelegramChatId) return null;
    return { chatId: bot.linkedTelegramChatId, username: bot.linkedTelegramUsername, token: () => notificationBotToken(bot) };
  }
  if (isManagerChildRow(connection) || !connection.linkedTelegramChatId) return null;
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
  options: { replyAfterMessageId?: number; forceNative?: boolean } = {},
): Promise<void> {
  if (!update.buyerId) throw new Error("Buyer is required for a browse update.");
  const scope = and(
    eq(channelBuyerSessions.buyerId, update.buyerId),
    eq(channelBuyerSessions.storeId, connection.storeId),
    eq(channelBuyerSessions.connectionId, connection.id),
  );
  const currentTime = new Date();
  const until = new Date(currentTime.getTime() + DELIVERY_LEASE_MS);
  // A short DB claim serializes Telegram edits/replacements for this session.
  // Routing can still advance the revision while the network request is in flight.
  const [session] = await db.update(channelBuyerSessions).set({ viewDeliveryUntil: until })
    .where(and(
      scope,
      update.viewRevision === null ? undefined : eq(channelBuyerSessions.navigationRevision, update.viewRevision),
      or(isNull(channelBuyerSessions.viewDeliveryUntil), lte(channelBuyerSessions.viewDeliveryUntil, currentTime)),
    )).returning();
  if (!session) {
    const latest = await loadBuyerSession(db, update.buyerId, connection.storeId);
    if (latest && (update.viewRevision === null || latest.navigationRevision === update.viewRevision)) {
      throw new ViewDeliveryBusy();
    }
    return;
  }
  try {
    const recoveryReady = await ensureClassicCommands(db, connection, provider);
    await renderAndDeliverView(db, provider, connection, update, notice, appOrigin, now, session, {
      ...options, recoveryReady,
    });
  } finally {
    await db.update(channelBuyerSessions).set({ viewDeliveryUntil: null })
      .where(and(scope, eq(channelBuyerSessions.viewDeliveryUntil, until)));
  }
}

async function renderAndDeliverView(
  db: Database,
  provider: TelegramProvider,
  connection: ChannelConnection,
  update: ChannelUpdate,
  notice: ChannelNotice,
  appOrigin: string,
  now: Date,
  session: ChannelBuyerSession,
  options: { recoveryReady: boolean; omitPhoto?: boolean; replyAfterMessageId?: number; forceNative?: boolean },
): Promise<void> {
  const saveView = async (patch: Partial<ChannelBuyerSession>) => {
    const [saved] = await db.update(channelBuyerSessions)
      .set({ ...patch, updatedAt: now })
      .where(and(
        eq(channelBuyerSessions.buyerId, session.buyerId),
        eq(channelBuyerSessions.storeId, connection.storeId),
        eq(channelBuyerSessions.viewDeliveryUntil, session.viewDeliveryUntil!),
        eq(channelBuyerSessions.navigationRevision, session.navigationRevision),
      )).returning({ buyerId: channelBuyerSessions.buyerId });
    return !!saved;
  };
  const storefront = await getPublicStorefront(db, connection.storeId);
  const copy = channelBotCopy[session.locale];
  const labels = resolveStorefrontLabels(storefront.storefrontLabelOverrides, session.locale);
  if (storefront.status !== "active") {
    await provider.sendMessage({
      token: botTokenFor(connection),
      chatId: update.telegramChatId,
      text: copy.storeUnavailable,
    });
    return;
  }

  const relayEnabled = conversationsEnabled(connection.storeId);
  const needsContact = (session.view === "home" && !storefront.hiddenStorefrontEntries.includes("contact")) ||
    (session.view === "orders" && session.lastOrderId !== null && !relayEnabled);
  const contact = needsContact
    ? await inquiryDestination(db, connection, storefront.inquiryRecipient)
    : null;
  const presentationWitness = connection.providerBotId && update.providerBotId === connection.providerBotId && update.buyerId === session.buyerId &&
    update.connectionId === connection.id && session.connectionId === connection.id && update.storeId === connection.storeId
    ? { storeId: connection.storeId, buyerId: session.buyerId, connectionId: connection.id,
        providerBotId: connection.providerBotId, privateTelegramId: update.telegramChatId }
    : undefined;
  let loaded = await loadChannelView(db, storefront, session, contact?.username, presentationWitness);
  const unavailableProduct = loaded.unavailableProduct;
  if (loaded.unavailableProduct) {
    const patch = { view: "home", productId: null } as const;
    if (!(await saveView(patch))) return;
    session = { ...session, ...patch };
    loaded = await loadChannelView(db, storefront, session, contact?.username, presentationWitness);
  }

  const presentation = storefrontPresentation({
    merchantMode: storefront.telegramStorefrontMode,
    buyerClassic: session.simpleView,
    botId: connection.providerBotId,
    recoveryReady: options.recoveryReady,
  });
  const quantityWidgetEnabled = !options.forceNative && presentation.widget &&
    !!provider.sendQuantityWidget && !!provider.answerQuantityWidget;
  async function readPhoto(id: string): Promise<Blob | null> {
    const media = await readMediaForViewer(db, null, id).catch((error: unknown) => {
      if (error instanceof AppError && [401, 403, 404].includes(error.status)) return null;
      throw error;
    });
    return media?.storeId === connection.storeId
      ? new Blob([new Uint8Array(media.bytes)], { type: media.contentType })
      : null;
  }

  const view = loaded.view;
  const imageIds = view.kind === "product"
    ? view.imageMediaIds ?? (view.product.imageMediaId ? [view.product.imageMediaId] : []) : [];
  const galleryPhotos = options.omitPhoto || notice === "product_details"
    ? [] : await Promise.all(imageIds.map(readPhoto));
  const availablePhotoIndexes = galleryPhotos.flatMap((photo, index) => photo ? [index] : []);
  const rendered = renderChannelView(loaded.view, {
    locale: session.locale,
    revision: session.navigationRevision,
    appOrigin,
    botUsername: connection.botUsername,
    quantityWidgetEnabled,
    productDetails: notice === "product_details",
    availablePhotoIndexes,
    conversationsEnabled: relayEnabled,
    labels,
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
              : notice === "checkout_other_area_unavailable"
                ? `${copy.checkoutOtherAreaUnavailable}\n\n`
                : notice === "checkout_payment_unavailable"
                ? `${copy.checkoutPaymentUnavailable}\n\n`
                : notice === "checkout_pickup_payment_unavailable"
                  ? `${copy.checkoutPickupPaymentUnavailable}\n\n`
                  : notice === "checkout_quantity_limit"
                    ? `${copy.checkoutQuantityLimit}\n\n`
                    : notice === "store_orders_paused"
                      ? `${copy.storeOrdersPaused}\n\n`
                      : "";
  const recoveryHint = notice === "classic_recovery"
    ? session.locale === "ar" ? "العرض الكلاسيكي · /cart · /orders · /product · /checkout"
      : "Classic view · /cart · /orders · /product · /checkout"
    : "";
  const recoveryPrefix = recoveryHint && view.kind === "product" ? `${recoveryHint}\n\n` : "";
  const contentPrefix = prefix + recoveryPrefix;
  const content = contentPrefix + (rendered.kind === "photo" ? rendered.caption : rendered.text) +
    (recoveryHint && !recoveryPrefix ? `\n\n${recoveryHint}` : "");
  const text = truncateTelegramText(content, rendered.kind === "photo" ? 1_000 : 3_800);
  const preservedLength = text === content ? text.length : text.length - 1;
  const headingLength = prefix ? 0 : text.split("\n", 1)[0].length;
  const entities: TelegramTextEntity[] | undefined = rendered.entities
    ?.map((entity) => ({ ...entity, offset: contentPrefix.length + entity.offset }))
    .filter((entity) => entity.offset + entity.length <= preservedLength)
    ?? (headingLength ? [{ type: "bold", offset: 0, length: headingLength }] : undefined);
  let payload: RenderedChannelView =
    rendered.kind === "photo"
      ? { ...rendered, caption: text, entities }
      : { ...rendered, text, entities };

  const selectedMediaId = rendered.kind === "photo" ? rendered.mediaId : undefined;
  const photo = selectedMediaId && !options.omitPhoto
    ? (view.kind === "product" ? galleryPhotos[imageIds.indexOf(selectedMediaId)] : await readPhoto(selectedMediaId)) ?? undefined
    : undefined;
  if (payload.kind === "photo" && (options.omitPhoto || (payload.mediaId && !photo))) {
    const mediaNotice = session.locale === "ar" ? "تعذّر عرض الصورة." : "The image could not be displayed.";
    payload = {
      kind: "text",
      text: loaded.view.kind === "product" ? `${text}\n\n${mediaNotice}` : text,
      keyboard: payload.keyboard,
      entities,
    };
  }
  if (payload.kind === "text" && imageIds.length && !availablePhotoIndexes.length && notice !== "product_details") {
    payload.text += session.locale === "ar" ? "\n\nتعذّر عرض الصورة." : "\n\nThe image could not be displayed.";
  }
  const showWidget = quantityWidgetEnabled && view.kind === "product" &&
    view.selectingQuantity && view.product.inStock;
  const renderAgain = (overrides: Partial<typeof options>, current = session) =>
    renderAndDeliverView(db, provider, connection, update, notice, appOrigin, now, current, { ...options, ...overrides });
  if (!showWidget && session.view === "quantity") {
    if (!(await saveView({ view: "product" }))) return;
    return renderAgain({}, { ...session, view: "product" });
  }
  let rich: { html: string; photo?: Blob; gallery?: Blob[] } | undefined;
  if (
    view.kind === "product" && !showWidget && !options.forceNative && notice !== "product_details" &&
    !prefix && presentation.rich && provider.sendRichMessage && provider.editRichMessage
  ) {
    const selected = Math.max(0, imageIds.indexOf(selectedMediaId ?? ""));
    const photos = [...galleryPhotos.slice(selected), ...galleryPhotos.slice(0, selected)]
      .filter((image): image is Blob => image !== null);
    rich = {
      html: renderRichProduct(view, session.locale, {
        count: photos.length,
        missing: photos.length < imageIds.length,
      }, labels),
      ...(photos.length > 1 ? { gallery: photos } : { photo: photos[0] }),
    };
  }
  const displayKind = showWidget ? "widget" : rich ? "rich" : payload.kind;
  const surface = displayKind === "rich" || displayKind === "widget" ? displayKind : "classic";
  const fallBackToNative = async () => {
    recordPresentationEvent({ event: "api_delivery", surface, outcome: "rejected" });
    await renderAgain({ forceNative: true });
  };

  const token = botTokenFor(connection);
  // An edit keeps the old position. Reply below the buyer's text unless a
  // previous delivery has already placed the active message there.
  const previousMessageId = session.activeMessageId;
  const edit = previousMessageId !== null && !showWidget && !options.forceNative &&
    session.activeMessageKind === displayKind &&
    (options.replyAfterMessageId === undefined || previousMessageId >= options.replyAfterMessageId);
  let activeMessageId = edit ? previousMessageId : null;
  if (activeMessageId !== null) {
    try {
      if (rich && provider.editRichMessage) {
        await provider.editRichMessage({
          token, chatId: update.telegramChatId, messageId: activeMessageId,
          ...rich, keyboard: payload.keyboard, rtl: session.locale === "ar",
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
        recordPresentationEvent({ event: "api_delivery", surface, outcome: "rejected" });
        return renderAgain({ omitPhoto: true });
      } else if (error.code === "rich_rejected") {
        return fallBackToNative();
      } else if (error.code === "message_not_found") {
        activeMessageId = null;
      } else {
        if (error.code === "ambiguous") {
          recordPresentationEvent({ event: "api_delivery", surface, outcome: "unknown" });
        } else if (error.code === "provider_rejected") {
          recordPresentationEvent({ event: "api_delivery", surface, outcome: "rejected" });
        }
        throw error;
      }
    }
  }

  if (!activeMessageId) {
    try {
      if (showWidget && view.kind === "product" && provider.sendQuantityWidget) {
        const sent = await provider.sendQuantityWidget({
          token,
          chatId: update.telegramChatId,
          html: renderQuantityWidget(
            view.product,
            session.locale,
            session.navigationRevision,
            view.cartQuantity,
            labels,
            view.maxUnitsPerSku ?? CART_QUANTITY_MAX,
          ),
          caption: quantityWidgetCaption(view.product, session.locale),
          keyboard: renderQuantityNavigation(
            view.cartCount,
            session.locale,
            session.navigationRevision,
            labels,
          ),
        });
        activeMessageId = sent.messageId;
      } else if (rich && provider.sendRichMessage) {
        const sent = await provider.sendRichMessage({
          token, chatId: update.telegramChatId, ...rich, keyboard: payload.keyboard, rtl: session.locale === "ar",
        });
        activeMessageId = sent.messageId;
      } else if (payload.kind === "photo") {
        const sent = await provider.sendPhoto({
          token, chatId: update.telegramChatId, photoUrl: payload.photoUrl, photo,
          entities: payload.entities, caption: payload.caption, keyboard: payload.keyboard,
        });
        activeMessageId = sent.messageId;
      } else {
        const sent = await provider.sendMessage({
          token, chatId: update.telegramChatId, text: payload.text,
          entities: payload.entities, keyboard: payload.keyboard,
        });
        activeMessageId = sent.messageId;
      }
    } catch (error) {
      if (!(error instanceof TelegramProviderError)) throw error;
      if (error.code === "rich_rejected" || error.code === "widget_rejected") return fallBackToNative();
      if (error.code === "ambiguous") {
        recordPresentationEvent({ event: "api_delivery", surface, outcome: "unknown" });
        // Telegram may have created a message. A fresh /simple is the safe
        // way to replace the active view with a known message ID.
        throw new UnknownViewSend();
      }
      if (error.code === "photo_rejected" || error.code === "provider_rejected") {
        recordPresentationEvent({ event: "api_delivery", surface, outcome: "rejected" });
        if (error.code === "photo_rejected") return renderAgain({ omitPhoto: true });
      }
      throw error;
    }
  }

  recordPresentationEvent({ event: "api_delivery", surface, outcome: "accepted" });
  const promptToDelete = session.inputState === "none" ? session.promptMessageId : null;
  const messagePatch: Partial<ChannelBuyerSession> = {
    activeMessageId,
    activeMessageKind: displayKind,
    ...(promptToDelete !== null ? { promptMessageId: null } : {}),
  };
  const saved = await saveView(messagePatch);
  // Durable receipts and payment messages are sent separately and never
  // become active storefront messages.
  if (activeMessageId !== previousMessageId) {
    const messageToDelete = saved ? previousMessageId : activeMessageId;
    if (messageToDelete !== null) await deleteMessageQuietly(provider, { token, chatId: update.telegramChatId, messageId: messageToDelete });
  }
  if (saved && promptToDelete !== null) {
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
  if (!update.buyerId) throw new Error("Buyer is required for an inquiry.");
  const [inquiry] = await db
    .select()
    .from(channelInquiries)
    .where(
      and(
        eq(channelInquiries.connectionId, connection.id),
        eq(channelInquiries.buyerId, update.buyerId),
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
    await savePromptMessage(db, session, null, now);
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
  confirmationMessageId: number | undefined,
  appOrigin: string,
  now: Date,
  scheduleMerchantAlert?: ScheduleStagingOrderAlert,
): Promise<void> {
  if (!update.buyerId) throw new Error("Buyer is required for an order confirmation.");
  if (!checkoutKey) throw new Error("Checkout identity is required for receipt delivery.");
  const order = await loadOrderByCheckoutKey(
    db,
    { buyerId: session.buyerId, storeId: connection.storeId },
    checkoutKey,
  );
  if (!order) throw new Error("Confirmed order was not found.");
  if (controlledCodRequested(order.storeId) || await isControlledOrder(db, order.storeId, order.id)) {
    const scope = stagingManagedEnrollment();
    if (!scope || scope.mode !== "direct-test" || appOrigin !== scope.origin ||
        scope.buyerTelegramId !== update.telegramChatId || session.buyerId !== order.buyerId ||
        update.buyerId !== order.buyerId || session.connectionId !== connection.id ||
        !await controlledAlertAllowed(db, order.storeId, order.id, connection.id)) return;
  }
  scheduleStagingOrderPlacedAlert(db, { schedule: scheduleMerchantAlert, connection, chatId: update.telegramChatId, order, provider, appOrigin });
  const wallet = order.paymentMethod === "manual_wallet";
  const intent = wallet
    ? await loadWalletInstructionsIntent(db, connection.storeId, order.id)
    : await loadOrderReceiptIntent(db, connection.storeId, order.id);
  if (!intent) throw new Error("Order confirmation intent was not found.");
  let sent = intent.status === "sent";
  if (intent.status === "pending" || intent.status === "failed") {
    const outcome = await dispatchBuyerIntentById(db, {
      intentId: intent.id,
      transport: createNotificationTransport(db, { provider, appOrigin }),
      now,
    });
    if (outcome === "retry" || outcome === "unknown") {
      throw new TelegramProviderError("provider_unavailable");
    }
    sent = outcome === "sent";
  }
  if (!wallet) {
    await deliverView(db, provider, connection, update, "none", appOrigin, now);
    return;
  }

  // Wallet instructions serve as the durable confirmation. Keep them at the
  // bottom, and only retire the checkout screen that confirmed this order.
  if (sent && confirmationMessageId !== undefined && session.view === "home" &&
      session.paymentOrderId === order.id && session.lastOrderId === order.id) {
    const [cleared] = await db.update(channelBuyerSessions)
      .set({ activeMessageId: null, activeMessageKind: null, updatedAt: now })
      .where(and(
        eq(channelBuyerSessions.buyerId, session.buyerId),
        eq(channelBuyerSessions.storeId, session.storeId),
        eq(channelBuyerSessions.navigationRevision, session.navigationRevision),
        eq(channelBuyerSessions.activeMessageId, confirmationMessageId),
      ))
      .returning({ buyerId: channelBuyerSessions.buyerId });
    if (cleared) {
      await deleteMessageQuietly(provider, {
        token: botTokenFor(connection), chatId: update.telegramChatId, messageId: confirmationMessageId,
      });
    }
  }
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
  await markUpdate(db, update, "processed", undefined, now);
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
    await markUpdate(db, update, "processed", undefined, now);
    return;
  }
  const order = await paymentOrderForUpdate(db, connection, update);
  const storefront = await getPublicStorefront(db, connection.storeId);
  const rendered = renderWalletInstructions(order, {
    locale: buyerSession.locale,
    revision: buyerSession.navigationRevision,
    labels: resolveStorefrontLabels(storefront.storefrontLabelOverrides, buyerSession.locale),
  });
  await provider.sendMessage({
    token: botTokenFor(connection),
    chatId: update.telegramChatId,
    text: rendered.text,
    entities: rendered.entities,
    keyboard: rendered.keyboard,
  });
  await markUpdate(db, update, "processed", undefined, now);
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
  const storefront = await getPublicStorefront(db, connection.storeId);
  const rendered = renderPaymentAcknowledgement(order, evidence, {
    locale: buyerSession.locale,
    revision: buyerSession.navigationRevision,
    labels: resolveStorefrontLabels(storefront.storefrontLabelOverrides, buyerSession.locale),
  });
  await provider.sendMessage({
    token: botTokenFor(connection),
    chatId: update.telegramChatId,
    text: rendered.text,
    entities: rendered.entities,
    keyboard: rendered.keyboard,
  });
  await db.update(channelBuyerSessions)
    .set({
      paymentOrderId: null,
      paymentStep: null,
      paymentInputUpdateId: null,
      updatedAt: now,
    })
    .where(and(
      eq(channelBuyerSessions.buyerId, buyerSession.buyerId),
      eq(channelBuyerSessions.storeId, connection.storeId),
      or(
        eq(channelBuyerSessions.paymentOrderId, order.id),
        eq(channelBuyerSessions.paymentInputUpdateId, update.updateId),
      ),
    ));
  await markUpdate(db, update, "processed", undefined, now);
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
      submissionKey: `t:${update.viewRevision === null ? connection.id : actor.buyerId}:${update.updateId}`,
      evidence: { kind: "screenshot", bytes, contentType },
      now,
    });
    await db
      .update(channelUpdates)
      .set({ paymentEvidenceId: submitted.evidence.id, updatedAt: now })
      .where(channelUpdateKey(update));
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
    confirmationMessageId?: number;
    widgetQueryId?: string;
    startMessageId?: number;
    returnFromConversationMessageId?: number;
    buyerTextMessageId?: number;
    scheduleMerchantAlert?: ScheduleStagingOrderAlert;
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
      if (notice !== "none" && notice !== "quantity_stale") {
        await markUpdate(db, update, "processed", undefined, now);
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
      await markUpdate(db, update, "processed", undefined, now);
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
      await markUpdate(db, update, "processed", undefined, now);
      return "processed";
    }

    if (notice === "order_confirmed") {
      if (!update.buyerId) throw new Error("Buyer is required for an order confirmation.");
      const session = await loadBuyerSession(db, update.buyerId, connection.storeId);
      if (!session) throw new Error("Buyer session was not found.");
      await deliverOrderConfirmed(db, provider, connection, update, session, input.checkoutKey, input.confirmationMessageId, input.appOrigin, now, input.scheduleMerchantAlert);
      await markUpdate(db, update, "processed", undefined, now);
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
      await markUpdate(db, update, "processed", undefined, now);
      return "processed";
    }

    if (notice === "ask_seller_delivery") {
      await deliverInquiry(db, provider, connection, update, input.appOrigin, now);
      await markUpdate(db, update, "processed", undefined, now);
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
        forceNative: notice === "classic_recovery" || notice === "quantity_stale",
        replyAfterMessageId: input.returnFromConversationMessageId ?? input.startMessageId ??
          (buyerSession?.checkoutInputUpdateId === update.updateId ? input.buyerTextMessageId : undefined),
      },
    );
    await markUpdate(db, update, "processed", undefined, now);
    return "processed";
  } catch (error) {
    const errorCode = error instanceof UnknownViewSend ? "ambiguous"
      : error instanceof ViewDeliveryBusy ? "view_busy"
      : error instanceof TelegramProviderError ? error.code : "internal";
    const abandoned = error instanceof UnknownViewSend || update.attempts >= MAX_UPDATE_ATTEMPTS;
    await markUpdate(
      db,
      update,
      abandoned ? "abandoned" : "failed",
      errorCode,
      now,
    );
    return abandoned ? "abandoned" : "retry";
  }
}
