export type TelegramInlineButton = {
  text: string;
  callbackData?: string;
  url?: string;
  style?: "primary" | "success" | "danger";
};

export type TelegramKeyboard = TelegramInlineButton[][];

// Telegram counts entity offsets and lengths in UTF-16 code units.
export type TelegramTextEntity = { type: "bold" | "code"; offset: number; length: number };

export type TelegramBotIdentity = {
  canManageBots?: boolean;
  id: string;
  username: string;
};

export type TelegramProviderErrorCode =
  | "provider_rejected"
  | "rich_rejected"
  | "photo_rejected"
  | "widget_rejected"
  | "provider_unavailable"
  | "ambiguous"
  | "reply_anchor_missing"
  | "destination_rejected"
  | "bot_blocked"
  | "rate_limited"
  | "message_not_found"
  | "message_not_modified";

export class TelegramProviderError extends Error {
  readonly code: TelegramProviderErrorCode;
  readonly retryAfterSeconds: number | null;

  constructor(code: TelegramProviderErrorCode, retryAfterSeconds?: number) {
    super(code);
    this.name = "TelegramProviderError";
    this.code = code;
    this.retryAfterSeconds =
      typeof retryAfterSeconds === "number" &&
      Number.isSafeInteger(retryAfterSeconds) &&
      retryAfterSeconds > 0
        ? retryAfterSeconds
        : null;
  }
}

export type TelegramSendMarkup =
  | { keyboard?: TelegramKeyboard; forceReply?: never }
  | { keyboard?: never; forceReply: { placeholder?: string } };

export type TelegramSendMessage = {
  token: string;
  chatId: string;
  text: string;
  entities?: TelegramTextEntity[];
  replyToMessageId?: number;
} & TelegramSendMarkup;

export type TelegramDeliveryResult =
  | { status: "sent"; messageId: number }
  | { status: "safe_retry"; retryAfterSeconds: number | null }
  | { status: "reply_anchor_missing" }
  | { status: "permanent_failure"; fallbackAllowed: boolean; blocked?: true }
  | { status: "unknown" };

export async function sendTelegramDelivery(
  provider: Pick<TelegramProvider, "sendMessage" | "sendClassifiedMessage">,
  input: TelegramSendMessage,
): Promise<TelegramDeliveryResult> {
  try {
    const { messageId } = await (provider.sendClassifiedMessage
      ? provider.sendClassifiedMessage(input)
      : provider.sendMessage(input));
    return Number.isSafeInteger(messageId) && messageId > 0
      ? { status: "sent", messageId }
      : { status: "unknown" };
  } catch (error) {
    if (error instanceof TelegramProviderError) {
      switch (error.code) {
        case "rate_limited":
          return { status: "safe_retry", retryAfterSeconds: error.retryAfterSeconds };
        case "reply_anchor_missing":
          return { status: "reply_anchor_missing" };
        case "destination_rejected":
          return { status: "permanent_failure", fallbackAllowed: true };
        case "bot_blocked":
          return { status: "permanent_failure", fallbackAllowed: true, blocked: true };
        case "provider_rejected":
          return { status: "permanent_failure", fallbackAllowed: false };
      }
    }
    return { status: "unknown" };
  }
}

export type TelegramProvider = {
  getMe(input: { token: string }): Promise<TelegramBotIdentity>;
  getWebhookUrl(input: { token: string }): Promise<string>;
  setWebhook(input: { token: string; url: string; secretToken: string; allowWidgetQueries?: boolean }): Promise<void>;
  setPrivateCommands?(input: {
    token: string;
    languageCode?: "ar";
    commands: { command: string; description: string }[];
  }): Promise<void>;
  sendMessage(input: TelegramSendMessage): Promise<{ messageId: number }>;
  sendClassifiedMessage?(input: TelegramSendMessage): Promise<{ messageId: number }>;
  sendDocument?(input: {
    token: string;
    chatId: string;
    document: Blob;
    filename: string;
    caption: string;
    keyboard?: TelegramKeyboard;
  }): Promise<{ messageId: number }>;
  editMessageText(input: {
    token: string;
    chatId: string;
    messageId: number;
    text: string;
    entities?: TelegramTextEntity[];
    keyboard?: TelegramKeyboard;
  }): Promise<void>;
  sendRichMessage?(input: {
    token: string;
    chatId: string;
    html: string;
    keyboard: TelegramKeyboard;
    photo?: Blob;
    rtl?: boolean;
    gallery?: Blob[];
  }): Promise<{ messageId: number }>;
  editRichMessage?(input: {
    token: string;
    chatId: string;
    messageId: number;
    html: string;
    keyboard: TelegramKeyboard;
    photo?: Blob;
    rtl?: boolean;
    gallery?: Blob[];
  }): Promise<void>;
  sendQuantityWidget?(input: {
    token: string;
    chatId: string;
    html: string;
    caption?: string;
    keyboard: TelegramKeyboard;
  }): Promise<{ messageId: number }>;
  answerQuantityWidget?(input: {
    token: string;
    queryId: string;
    result: "ok" | "unavailable";
  }): Promise<void>;
  sendPhoto(input: {
    token: string;
    chatId: string;
    photoUrl: string;
    photo?: Blob;
    entities?: TelegramTextEntity[];
    caption: string;
    keyboard?: TelegramKeyboard;
  }): Promise<{ messageId: number }>;
  editMessageMedia(input: {
    token: string;
    chatId: string;
    messageId: number;
    photoUrl: string;
    photo?: Blob;
    entities?: TelegramTextEntity[];
    caption: string;
    keyboard?: TelegramKeyboard;
  }): Promise<void>;
  deleteMessage(input: { token: string; chatId: string; messageId: number }): Promise<void>;
  downloadFile(input: { token: string; fileId: string }): Promise<Buffer>;
  answerCallbackQuery(input: {
    token: string;
    callbackQueryId: string;
    text?: string;
  }): Promise<void>;
};

export type TelegramManagerProvider = {
  setManagerWebhook(input: { token: string; url: string; secretToken: string }): Promise<void>;
  requestManagedBot(input: {
    token: string;
    chatId: string;
    text: string;
    label: string;
    requestId: number;
    suggestedName: string;
    suggestedUsername: string;
  }): Promise<{ messageId: number }>;
  restrictManagedBotToOwner(input: { token: string; botId: string }): Promise<void>;
  getManagedBotToken(input: { token: string; botId: string }): Promise<string>;
  /** Explicit historical recovery only; never used for status or normal linking. */
  replaceManagedBotToken?(input: { token: string; botId: string }): Promise<string>;
};
