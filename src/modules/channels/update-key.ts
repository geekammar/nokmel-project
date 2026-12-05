import { and, eq } from "drizzle-orm";
import { channelUpdates, type ChannelUpdate } from "@/db/schema";

export function channelUpdateKey(key: Pick<ChannelUpdate, "connectionId" | "providerBotId" | "updateId">) {
  return and(
    eq(channelUpdates.connectionId, key.connectionId),
    eq(channelUpdates.providerBotId, key.providerBotId),
    eq(channelUpdates.updateId, key.updateId),
  );
}
