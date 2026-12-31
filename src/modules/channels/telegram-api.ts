import { childCredential,type ChildTarget } from "./stage-child-cleanup";
import { founderStageManagerPair, type ManagedBotPurpose } from "./managed-bot-config";
import { operatorWindow, type ManagerOperation } from "./stage-manager-policy";
import { assertStagingTelegramTransport } from "./staging-telegram-transport";
import { blocksTelegramDuringStagingSimulation } from "@/shared/staging-conversations";
import {
  TelegramProviderError,
  type TelegramManagerProvider,
  type TelegramBotIdentity,
  type TelegramKeyboard,
  type TelegramProvider,
  type TelegramSendMessage,
} from "./telegram-provider";
import { assertBotToken, assertTelegramProviderUserId, assertTelegramUsername } from "./validation";

const API_ORIGIN = "https://api.telegram.org";
const RESPONSE_MAX_BYTES = 64 * 1_024;
const FILE_MAX_BYTES = 4_000_000;
const REQUEST_TIMEOUT_MS = 8_000;

// Keep the physical transport disabled even when a synthetic Staging fixture has an
// accidentally live credential, or a new call site omits a feature guard.
function requireTelegramNetwork(): void {
  if (blocksTelegramDuringStagingSimulation()) throw new TelegramProviderError("provider_unavailable");
}

type TelegramResponse = {
  ok?: unknown;
  result?: unknown;
  description?: unknown;
  error_code?: unknown;
  parameters?: {
    retry_after?: unknown;
  };
};

function keyboardPayload(keyboard: TelegramKeyboard | undefined): Record<string, unknown> | undefined {
  if (!keyboard) return undefined;
  return {
    inline_keyboard: keyboard.map((row) =>
      row.map((button) => {
        return {
          text: button.text,
          ...(button.url ? { url: button.url } : { callback_data: button.callbackData }),
          ...(button.style ? { style: button.style } : {}),
        };
      }),
    ),
  };
}

async function readResponseText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > RESPONSE_MAX_BYTES) {
      await reader.cancel();
      throw new TelegramProviderError("ambiguous");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

function messageIdOf(result: unknown): number {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new TelegramProviderError("ambiguous");
  }
  const messageId = (result as { message_id?: unknown }).message_id;
  if (!Number.isSafeInteger(messageId) || (messageId as number) < 1) {
    throw new TelegramProviderError("ambiguous");
  }
  return messageId as number;
}

function richPayload(input: { html: string; rtl?: boolean; photo?: Blob; gallery?: Blob[] }) {
  return {
    html: input.html,
    ...(input.rtl ? { is_rtl: true } : {}),
    ...(input.gallery?.length ? {
      media: input.gallery.map((_, index) => ({
        id: `gallery${index}`,
        media: { type: "photo", media: `attach://gallery${index}` },
      })),
    } : input.photo ? { media: [{ id: "storefront", media: { type: "photo", media: "attach://image" } }] } : {}),
  };
}

async function call(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  photo?: Blob | Blob[],
  classifyDelivery = false,
  lane: "child" | "manager" | "operator-cleanup" | ChildTarget = "child",
  document?: { blob: Blob; filename: string },
): Promise<unknown> {
  requireTelegramNetwork();
  await assertStagingTelegramTransport(token, method, payload, lane);
  let form: FormData | undefined;
  if (photo || document) {
    form = new FormData();
    for (const [key, value] of Object.entries(payload)) {
      if (value !== undefined) form.set(key, typeof value === "string" ? value : JSON.stringify(value));
    }
    if (document) form.set("document", document.blob, document.filename);
    const files = Array.isArray(photo) ? photo.map((blob, index) => [`gallery${index}`, blob] as const) : photo ? [["image", photo] as const] : [];
    for (const [name, blob] of files) {
      const extension = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png";
      form.set(name, blob, `${name}.${extension}`);
    }
  }
  let response: Response;
  try {
    response = await fetch(`${API_ORIGIN}/bot${token}/${method}`, {
      method: "POST",
      headers: form ? undefined : { "Content-Type": "application/json" },
      body: form ?? JSON.stringify(payload),
      cache: "no-store",
      ...(classifyDelivery || lane !== "child" ? { redirect: "error" as const } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new TelegramProviderError("ambiguous");
  }

  let text: string;
  try {
    text = await readResponseText(response);
  } catch {
    throw new TelegramProviderError("ambiguous");
  }

  let body: TelegramResponse = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as TelegramResponse;
    }
  } catch {
    throw new TelegramProviderError("ambiguous");
  }

  if (response.status >= 500 || (body.ok !== false && !(response.ok && body.ok === true))) {
    throw new TelegramProviderError("ambiguous");
  }
  if (body.ok === false) {
    if (classifyDelivery && (body.error_code !== response.status || ![400, 401, 403, 429].includes(response.status))) {
      throw new TelegramProviderError("ambiguous");
    }
    if (response.status === 429) {
      const retryAfter = body.parameters?.retry_after;
      throw new TelegramProviderError(
        classifyDelivery ? "rate_limited" : "provider_unavailable",
        typeof retryAfter === "number" ? retryAfter : undefined,
      );
    }
    const description = typeof body.description === "string" ? body.description.toLowerCase() : "";
    if (classifyDelivery) {
      if (response.status === 400 && payload.reply_parameters &&
        /^bad request: (message to be replied not found|reply message not found)$/.test(description)) {
        throw new TelegramProviderError("reply_anchor_missing");
      }
      if (response.status === 403 && description === "forbidden: bot was blocked by the user") {
        throw new TelegramProviderError("bot_blocked");
      }
      if (
        response.status === 401 ||
        (response.status === 400 && description === "bad request: chat not found") ||
        (response.status === 403 &&
          /^forbidden: (user is deactivated|bot can't initiate conversation with a user)$/.test(description))
      ) {
        throw new TelegramProviderError("destination_rejected");
      }
      throw new TelegramProviderError("provider_rejected");
    }
    if (description.includes("message is not modified")) {
      throw new TelegramProviderError("message_not_modified");
    }
    if (
      description.includes("message to edit not found") ||
      description.includes("message to delete not found") ||
      description.includes("message can't be edited")
    ) {
      throw new TelegramProviderError("message_not_found");
    }
    if (method === "sendRichMessage" || (method === "editMessageText" && payload.rich_message)) {
      throw new TelegramProviderError("rich_rejected");
    }
    if (response.status === 400 && photo && ["sendPhoto", "editMessageMedia"].includes(method)) {
      throw new TelegramProviderError("photo_rejected");
    }
    if (method === "sendWidget") throw new TelegramProviderError("widget_rejected");
    throw new TelegramProviderError("provider_rejected");
  }
  return body.result;
}

function sendOptions(input: TelegramSendMessage): Record<string, unknown> {
  const { forceReply, keyboard, replyToMessageId } = input;
  if (
    (forceReply && keyboard) ||
    (forceReply?.placeholder !== undefined && (
      forceReply.placeholder.length < 1 || forceReply.placeholder.length > 64
    )) ||
    (replyToMessageId !== undefined && (!Number.isSafeInteger(replyToMessageId) || replyToMessageId < 1))
  ) {
    throw new TelegramProviderError("provider_rejected");
  }
  return {
    ...(replyToMessageId === undefined ? {} : {
      reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: false },
    }),
    ...(forceReply ? {
      reply_markup: { force_reply: true, input_field_placeholder: forceReply.placeholder },
    } : keyboard ? { reply_markup: keyboardPayload(keyboard) } : {}),
  };
}

function sendMessage(input: TelegramSendMessage, classifyDelivery: boolean, lane: "child" | "manager" = "child") {
  const heading = input.entities?.[0];
  const headingLength = input.text.split("\n", 1)[0].length;
  // Classified delivery accepts one bounded, literal heading. User text remains plain.
  const validHeading = input.entities === undefined || (input.entities.length === 1 &&
    heading?.type === "bold" && heading.offset === 0 &&
    Number.isSafeInteger(heading.length) && heading.length > 0 && heading.length <= headingLength);
  if (classifyDelivery && (
    !input.text.trim() || input.text.length > 4096 || !validHeading ||
    (input.keyboard && (input.keyboard.length > 8 || input.keyboard.some((row) =>
      row.length < 1 || row.length > 8 || row.some((button) =>
        !button.text.trim() || button.text.length > 64 ||
        Boolean(button.url) === Boolean(button.callbackData) ||
        (button.callbackData && Buffer.byteLength(button.callbackData, "utf8") > 64),
      ),
    )))
  )) throw new TelegramProviderError("provider_rejected");
  return call(input.token, "sendMessage", {
    chat_id: input.chatId,
    text: input.text,
    entities: input.entities,
    ...(classifyDelivery ? { link_preview_options: { is_disabled: true } } : {
      disable_web_page_preview: true,
    }),
    ...sendOptions(input),
  }, undefined, classifyDelivery, lane);
}

function buildTelegramProvider(readAndNoticeLane: "child" | "manager"): TelegramProvider {
  return {
    async getMe(input) {
      const result = await call(input.token, "getMe", {}, undefined, false, readAndNoticeLane);
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new TelegramProviderError("provider_rejected");
      }
      const raw = result as { id?: unknown; username?: unknown; can_manage_bots?: unknown };
      try {
        const id = assertTelegramProviderUserId(String(raw.id ?? ""), "botId");
        const username = assertTelegramUsername(raw.username);
        if (!username) throw new TelegramProviderError("provider_rejected");
        return { id, username, ...(raw.can_manage_bots === true ? { canManageBots: true } : {}) } satisfies TelegramBotIdentity;
      } catch {
        throw new TelegramProviderError("provider_rejected");
      }
    },
    async getWebhookUrl(input) {
      const result = await call(input.token, "getWebhookInfo", {}, undefined, false, readAndNoticeLane);
      if (!result || typeof result !== "object" || !("url" in result) || typeof result.url !== "string") {
        throw new TelegramProviderError("provider_rejected");
      }
      return result.url;
    },
    async setWebhook(input) {
      const result = await call(input.token, "setWebhook", {
        url: input.url,
        secret_token: input.secretToken,
        allowed_updates: input.allowWidgetQueries ? ["message", "callback_query", "widget_query"] : ["message", "callback_query"],
        drop_pending_updates: false,
      });
      if (result !== true) throw new TelegramProviderError("ambiguous");
    },
    async setPrivateCommands(input) {
      const result = await call(input.token, "setMyCommands", {
        scope: { type: "all_private_chats" },
        language_code: input.languageCode,
        commands: input.commands,
      });
      if (result !== true) throw new TelegramProviderError("ambiguous");
    },
    async sendMessage(input) {
      const result = await sendMessage(input, false, readAndNoticeLane);
      return { messageId: messageIdOf(result) };
    },
    async sendClassifiedMessage(input) {
      const result = await sendMessage(input, true);
      return { messageId: messageIdOf(result) };
    },

    async sendDocument(input) {
      if (!input.caption.trim() || input.caption.length > 1024 ||
          input.document.type !== "application/pdf" || input.document.size < 5 || input.document.size > 2 * 1024 * 1024 ||
          input.filename.length > 120 || !/^[^/\\\p{C}]+\.pdf$/iu.test(input.filename)) {
        throw new TelegramProviderError("provider_rejected");
      }
      const result = await call(input.token, "sendDocument", {
        chat_id: input.chatId,
        caption: input.caption,
        disable_content_type_detection: true,
        reply_markup: keyboardPayload(input.keyboard),
      }, undefined, true, "child", { blob: input.document, filename: input.filename });
      return { messageId: messageIdOf(result) };
    },

    async editMessageText(input) {
      await call(input.token, "editMessageText", {
        chat_id: input.chatId,
        message_id: input.messageId,
        text: input.text,
        entities: input.entities,
        disable_web_page_preview: true,
        ...(input.keyboard ? { reply_markup: keyboardPayload(input.keyboard) } : {}),
      });
    },
    async sendRichMessage(input) {
      const result = await call(input.token, "sendRichMessage", {
        chat_id: input.chatId,
        rich_message: richPayload(input),
        reply_markup: keyboardPayload(input.keyboard),
      }, input.gallery ?? input.photo);
      return { messageId: messageIdOf(result) };
    },
    async editRichMessage(input) {
      await call(input.token, "editMessageText", {
        chat_id: input.chatId,
        message_id: input.messageId,
        rich_message: richPayload(input),
        reply_markup: keyboardPayload(input.keyboard),
      }, input.gallery ?? input.photo);
    },
    async sendQuantityWidget(input) {
      const result = await call(input.token, "sendWidget", {
        chat_id: input.chatId,
        html: input.html,
        allow_queries: true,
        ...(input.caption ? { caption: input.caption } : {}),
        reply_markup: keyboardPayload(input.keyboard),
      });
      return { messageId: messageIdOf(result) };
    },
    async answerQuantityWidget(input) {
      await call(input.token, "answerWidgetQuery", { widget_query_id: input.queryId, data: input.result });
    },
    async sendPhoto(input) {
      const result = await call(input.token, "sendPhoto", {
        chat_id: input.chatId,
        photo: input.photo ? "attach://image" : input.photoUrl,
        caption: input.caption,
        caption_entities: input.entities,
        ...(input.keyboard ? { reply_markup: keyboardPayload(input.keyboard) } : {}),
      }, input.photo);
      return { messageId: messageIdOf(result) };
    },
    async editMessageMedia(input) {
      await call(input.token, "editMessageMedia", {
        chat_id: input.chatId,
        message_id: input.messageId,
        media: {
          type: "photo",
          media: input.photo ? "attach://image" : input.photoUrl,
          caption: input.caption,
          caption_entities: input.entities,
        },
        ...(input.keyboard ? { reply_markup: keyboardPayload(input.keyboard) } : {}),
      }, input.photo);
    },
    async deleteMessage(input) {
      await call(input.token, "deleteMessage", {
        chat_id: input.chatId,
        message_id: input.messageId,
      });
    },
    async downloadFile(input) {
      const result = await call(input.token, "getFile", { file_id: input.fileId });
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new TelegramProviderError("provider_rejected");
      }
      const filePath = (result as { file_path?: unknown }).file_path;
      if (
        typeof filePath !== "string" ||
        filePath.length === 0 ||
        filePath.length > 300 ||
        filePath.includes("..") ||
        !/^[A-Za-z0-9_./-]+$/.test(filePath)
      ) {
        throw new TelegramProviderError("provider_rejected");
      }
      requireTelegramNetwork();
      await assertStagingTelegramTransport(input.token, "getFile", { file_id: input.fileId });
      let response: Response;
      try {
        response = await fetch(`${API_ORIGIN}/file/bot${input.token}/${filePath}`, {
          method: "GET",
          cache: "no-store",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new TelegramProviderError("ambiguous");
      }
      if (!response.ok) {
        throw new TelegramProviderError(
          response.status >= 500 ? "provider_unavailable" : "provider_rejected",
        );
      }
      const reader = response.body?.getReader();
      if (!reader) throw new TelegramProviderError("provider_rejected");
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > FILE_MAX_BYTES) {
          await reader.cancel();
          throw new TelegramProviderError("provider_rejected");
        }
        chunks.push(value);
      }
      if (received === 0) throw new TelegramProviderError("provider_rejected");
      return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
    },
    async answerCallbackQuery(input) {
      await call(input.token, "answerCallbackQuery", {
        callback_query_id: input.callbackQueryId,
        ...(input.text ? { text: input.text } : {}),
      });
    },
  };
}

/** Default for every stored or supplied child credential. */
export function createTelegramProvider(): TelegramProvider { return buildTelegramProvider("child"); }

/** Only trusted registrar diagnostics and manager-originated owner notices receive this surface. */
export function createTelegramManagerAccount() {
  const { getMe, getWebhookUrl, sendMessage } = buildTelegramProvider("manager");
  return { getMe, getWebhookUrl, sendMessage };
}

function managerCall(token: string, method: string, payload: Record<string, unknown>) {
  return call(token, method, payload, undefined, false, "manager");
}

export function createTelegramManagerProvider(): TelegramManagerProvider {
  return {
    async setManagerWebhook({ token, url, secretToken }) {
      const result = await managerCall(token, "setWebhook", {
        url,
        secret_token: secretToken,
        allowed_updates: ["message", "managed_bot"],
        max_connections: 1,
        drop_pending_updates: false,
      });
      if (result !== true) throw new TelegramProviderError("ambiguous");
    },
    async requestManagedBot({ token, chatId, text, label, requestId, suggestedName, suggestedUsername }) {
      const result = await managerCall(token, "sendMessage", {
        chat_id: chatId,
        text,
        reply_markup: {
          keyboard: [[{
            text: label,
            request_managed_bot: {
              request_id: requestId,
              suggested_name: suggestedName,
              suggested_username: suggestedUsername,
            },
          }]],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      });
      return { messageId: messageIdOf(result) };
    },
    async restrictManagedBotToOwner({ token, botId }) {
      const id = Number(assertTelegramProviderUserId(botId, "botId"));
      if (!Number.isSafeInteger(id)) throw new TelegramProviderError("provider_rejected");
      const changed = await managerCall(token, "setManagedBotAccessSettings", {
        user_id: id, is_access_restricted: true, added_user_ids: [],
      });
      if (changed !== true) throw new TelegramProviderError("ambiguous");
      const result = await managerCall(token, "getManagedBotAccessSettings", { user_id: id });
      const settings = result as { is_access_restricted?: unknown; added_users?: unknown } | null;
      if (!settings || settings.is_access_restricted !== true ||
        (settings.added_users !== undefined && (!Array.isArray(settings.added_users) || settings.added_users.length !== 0))) {
        throw new TelegramProviderError("provider_rejected");
      }
    },
    async replaceManagedBotToken({ token, botId }) {
      const id = Number(assertTelegramProviderUserId(botId, "botId"));
      if (!Number.isSafeInteger(id)) throw new TelegramProviderError("provider_rejected");
      const result = await managerCall(token, "replaceManagedBotToken", { user_id: id });
      try {
        return assertBotToken(result);
      } catch {
        // A malformed mutation response is ambiguous, not safe to replay.
        throw new TelegramProviderError("ambiguous");
      }
    },
    async getManagedBotToken({ token, botId }) {
      const id = Number(assertTelegramProviderUserId(botId, "botId"));
      if (!Number.isSafeInteger(id)) throw new TelegramProviderError("provider_rejected");
      const result = await managerCall(token, "getManagedBotToken", { user_id: id });
      try {
        return assertBotToken(result);
      } catch {
        throw new TelegramProviderError("provider_rejected");
      }
    },
  };
}

/** Only fixed Stage manager identities from approved runtime storage. The
 * caller cannot supply provider methods, credentials, identifiers or URLs. */
export function founderManagerApi(purpose: ManagedBotPurpose, mode:ManagerOperation) {
  const config = () => founderStageManagerPair(mode)[purpose];
  const lane = mode === "cleanup" ? "operator-cleanup" : "manager";
  return {
    async observe() {
      const manager=config();
      const me=await call(manager.token,"getMe",{},undefined,false,lane) as {
        id?:unknown; is_bot?:unknown; username?:unknown; can_manage_bots?:unknown;
      } | null;
      if (!me || me.is_bot !== true || me.can_manage_bots !== true || !Number.isSafeInteger(me.id) ||
          String(me.id) !== manager.botId || typeof me.username !== "string" ||
          me.username.toLowerCase() !== manager.username) throw new TelegramProviderError("provider_rejected");
      const info=await call(config().token,"getWebhookInfo",{},undefined,false,lane) as {
        url?:unknown; pending_update_count?:unknown;
      } | null;
      if (!info || typeof info.url !== "string" || typeof info.pending_update_count !== "number" ||
          !Number.isSafeInteger(info.pending_update_count) || info.pending_update_count < 0)
        throw new TelegramProviderError("ambiguous");
      const expected=manager.origin+"/api/channels/managed/telegram/"+purpose+"/webhook";
      if(info.url!=="" && info.url!==expected) throw new TelegramProviderError("provider_rejected");
      return {owned:info.url===expected, pending:info.pending_update_count};
    },
    async mutate() {
      const m=config();
      if (operatorWindow().mode !== mode) throw new TelegramProviderError("provider_rejected");
      if (mode==="register") {
        await createTelegramManagerProvider().setManagerWebhook({token:m.token,
          url:m.origin+"/api/channels/managed/telegram/"+purpose+"/webhook",secretToken:m.secret});
      } else if (await call(m.token,"deleteWebhook",{drop_pending_updates:false},undefined,false,"operator-cleanup") !== true)
        throw new TelegramProviderError("ambiguous");
    },
  };
}

/** Internal DB-minted capability. It only permits no-drop removal of one exact child callback. */
export const founderChildCleanupApi={
  async observe(c:ChildTarget) {
    const token=childCredential(c).token;
    const me=await call(token,"getMe",{},undefined,false,c) as {id?:unknown;is_bot?:unknown;username?:unknown;can_manage_bots?:unknown}|null;
    if(me?.is_bot!==true || (me.can_manage_bots!==undefined && me.can_manage_bots!==false) || !Number.isSafeInteger(me.id) || String(me.id)!==c.botId ||
      typeof me.username!=="string" || me.username.toLowerCase()!==c.username) throw new TelegramProviderError("provider_rejected");
    const info=await call(token,"getWebhookInfo",{},undefined,false,c) as {url?:unknown;pending_update_count?:unknown}|null;
    if(!info || (info.url!=="" && info.url!==c.url) || typeof info.pending_update_count!=="number" ||
      !Number.isSafeInteger(info.pending_update_count) || info.pending_update_count<0) throw new TelegramProviderError("ambiguous");
    return {owned:info.url===c.url,pending:info.pending_update_count};
  },
  async mutate(c:ChildTarget) {
    if(await call(childCredential(c).token,"deleteWebhook",{drop_pending_updates:false},undefined,false,c)!==true)
      throw new TelegramProviderError("ambiguous");
  },
  async probe(c:ChildTarget) {
    const {secret}=childCredential(c);
    for(const header of [null,secret==="x".repeat(43)?"y".repeat(43):"x".repeat(43),secret]) {
      childCredential(c);
      const r=await fetch(c.url,{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000),
        headers:{"content-type":"application/json",...(header?{"x-telegram-bot-api-secret-token":header}:{})},body:'{"update_id":0}'});
      const code=(r.status===404 || r.status===503)?(await r.json())?.error?.code:null;
      if(!(r.status===404&&code==="staging_integration_disabled" || r.status===503&&code==="staging_access_unavailable"))
        throw new TelegramProviderError("provider_rejected");
    }
  },
};
