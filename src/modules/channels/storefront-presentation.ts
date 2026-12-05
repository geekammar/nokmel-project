import { and, eq } from "drizzle-orm";
import { channelConnections, type ChannelConnection } from "@/db/schema";
import type { Database } from "@/db/types";
import { botTokenFor } from "./connections";
import type { TelegramProvider } from "./telegram-provider";

export function storefrontPresentation(input: {
  merchantMode: "classic" | "smart";
  buyerClassic: boolean;
  botId: string | null;
  recoveryReady: boolean;
}) {
  // An allowlisted bot is an explicit pilot exception. Telegram supplies no
  // rendering capability for the device behind an ordinary message/callback.
  const pilotBots = process.env.TELEGRAM_STOREFRONT_PILOT_BOT_IDS?.split(",").map((id) => id.trim());
  const eligible = input.merchantMode === "smart" && !input.buyerClassic && input.recoveryReady &&
    input.botId !== null && pilotBots?.includes(input.botId) === true;
  return {
    rich: eligible && process.env.TELEGRAM_RICH_STOREFRONT_ENABLED === "true",
    widget: eligible && process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true",
  };
}

type PresentationEvent =
  | { event: "api_delivery"; surface: "classic" | "rich" | "widget"; outcome: "accepted" | "rejected" | "unknown" }
  | { event: "buyer_interaction"; surface: "classic_command" | "rich_message_button" | "widget_query" }
  | { event: "command_menu_registration"; outcome: "accepted" | "unconfirmed" };

export function recordPresentationEvent(event: PresentationEvent): void {
  // Closed vocabulary: no IDs, message text, provider payloads, or errors.
  console.info("telegram_storefront", event);
}

const commands = [
  ["simple", "استعادة العرض الكلاسيكي", "Recover the Classic storefront"],
  ["cart", "عرض السلة", "Open the Classic cart"],
  ["product", "العودة إلى آخر منتج", "Return to the last product"],
  ["orders", "عرض طلباتي", "Open my orders"],
  ["checkout", "متابعة إتمام الطلب", "Resume checkout"],
  ["home", "الصفحة الرئيسية", "Store home"],
] as const;

export async function ensureClassicCommands(
  db: Database,
  connection: ChannelConnection,
  provider: TelegramProvider,
): Promise<boolean> {
  if (connection.classicCommandsReady) return true;
  if (!provider.setPrivateCommands || !connection.providerBotId) return false;
  const token = botTokenFor(connection);
  try {
    await Promise.all([
      provider.setPrivateCommands({ token, commands: commands.map(([command, , description]) => ({ command, description })) }),
      provider.setPrivateCommands({ token, languageCode: "ar", commands: commands.map(([command, description]) => ({ command, description })) }),
    ]);
  } catch {
    recordPresentationEvent({ event: "command_menu_registration", outcome: "unconfirmed" });
    return false;
  }
  const [saved] = await db.update(channelConnections).set({ classicCommandsReady: true })
    .where(and(
      eq(channelConnections.id, connection.id),
      eq(channelConnections.providerBotId, connection.providerBotId),
      eq(channelConnections.webhookSecretHash, connection.webhookSecretHash),
      eq(channelConnections.status, "active"),
    )).returning({ id: channelConnections.id });
  recordPresentationEvent({ event: "command_menu_registration", outcome: "accepted" });
  return !!saved;
}
