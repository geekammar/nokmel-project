import type { Executor } from "@/db/types";
import type { BuyerActor } from "./actor";
import { assertOrderIntakeOpen, type StoreSalesSettings } from "./policy";
import { controlledCodRequested, denyControlledCod, resolveControlledPermit } from "../controlled-cod";

export async function checkoutIntake(tx: Executor, input: unknown, actor: BuyerActor, store: StoreSalesSettings, replayOf?: string) {
  if (!controlledCodRequested(actor.storeId)) { assertOrderIntakeOpen(store); return null; }
  if (store.status !== "active" || store.orderIntakeEnabled !== false ||
      store.fulfillmentMethod !== "delivery" || !store.inventoryTrackingEnabled) denyControlledCod();
  return resolveControlledPermit(tx, input, actor, replayOf);
}
