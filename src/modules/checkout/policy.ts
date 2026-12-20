import { and, eq } from "drizzle-orm";
import { isStagingOptionalDeliveryAreaEnabled } from "@/shared/staging-delivery";
import type { Executor } from "@/db/types";
import {
  stores,
  storeShippingZones,
  type CheckoutQuote,
} from "@/db/schema";
import { AppError } from "../identity";
import { getCheckoutPaymentOptions, type ManualWalletSettings } from "../payments";
import { classifyShippingPricing } from "../stores";
import {
  resolveSalesFlowPolicy,
  type SalesFlowPolicy,
} from "./sales-policy";

type SalesFlowSettings = {
  status: "draft" | "active" | "suspended";
  telegramDefaultZoneId: string | null;
  stagingDefaultZone?: { id: string; enabled: boolean; flatRate: boolean; feeMinor: number } | null;
  fulfillmentMethod: (typeof stores.$inferSelect)["fulfillmentMethod"];
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: (typeof stores.$inferSelect)["pickupCustomerNameRequirement"];
  pickupCustomerPhoneRequirement: (typeof stores.$inferSelect)["pickupCustomerPhoneRequirement"];
  deliveryCustomerNameRequirement: (typeof stores.$inferSelect)["deliveryCustomerNameRequirement"];
  otherAreaShippingFeeMinor: number | null;
  quantitySelectionEnabled: boolean;
  inventoryTrackingEnabled: boolean;
};

export type StoreSalesSettings = SalesFlowSettings & {
  orderIntakeEnabled: boolean;
  orderIntakeRevision: number;
};

export async function loadSalesSettings(
  executor: Executor,
  storeId: string,
  options: { lock?: boolean } = {},
): Promise<StoreSalesSettings> {
  const query = executor
    .select({
      status: stores.status,
      orderIntakeEnabled: stores.orderIntakeEnabled,
      orderIntakeRevision: stores.orderIntakeRevision,
      telegramDefaultZoneId: stores.telegramDefaultZoneId,
      fulfillmentMethod: stores.fulfillmentMethod,
      pickupInstructionsAr: stores.pickupInstructionsAr,
      pickupInstructionsEn: stores.pickupInstructionsEn,
      pickupCustomerNameRequirement: stores.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: stores.pickupCustomerPhoneRequirement,
      deliveryCustomerNameRequirement: stores.deliveryCustomerNameRequirement,
      otherAreaShippingFeeMinor: stores.otherAreaShippingFeeMinor,
      quantitySelectionEnabled: stores.quantitySelectionEnabled,
      inventoryTrackingEnabled: stores.inventoryTrackingEnabled,
    })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);
  const [store] = await (options.lock ? query.for("share") : query);
  if (!store) throw new AppError("not_found", 404);
  // Undefined preserves the legacy interpretation. A scoped row (or explicit
  // null when no valid row exists) opts the isolated environment into Option A.
  if (!isStagingOptionalDeliveryAreaEnabled() || store.fulfillmentMethod === "pickup") return store;
  if (store.telegramDefaultZoneId === null) return { ...store, stagingDefaultZone: null };
  const [zone] = await executor
    .select({
      id: storeShippingZones.id,
      enabled: storeShippingZones.enabled,
      flatRate: storeShippingZones.flatRate,
      feeMinor: storeShippingZones.feeMinor,
    })
    .from(storeShippingZones)
    .where(and(
      eq(storeShippingZones.id, store.telegramDefaultZoneId),
      eq(storeShippingZones.storeId, storeId),
    ))
    .limit(1);
  return { ...store, stagingDefaultZone: zone ?? null };
}

export function assertOrderIntakeOpen(store: StoreSalesSettings): void {
  if (store.status !== "active") throw new AppError("store_inactive", 409);
  if (!store.orderIntakeEnabled) throw new AppError("store_orders_paused", 409);
}

export function walletIsReady(
  wallet: Pick<ManualWalletSettings, "enabled" | "recipientName" | "recipientPhone">,
): boolean {
  return wallet.enabled && Boolean(wallet.recipientName && wallet.recipientPhone);
}

export function policyFromSalesSettings(
  store: SalesFlowSettings,
  methods: Parameters<typeof resolveSalesFlowPolicy>[0]["paymentMethods"],
  wallet: Pick<ManualWalletSettings, "enabled" | "recipientName" | "recipientPhone">,
): SalesFlowPolicy {
  const pricing = store.stagingDefaultZone === undefined
    ? undefined
    : classifyShippingPricing(store.telegramDefaultZoneId, store.stagingDefaultZone);
  return resolveSalesFlowPolicy({
    defaultZoneId: store.telegramDefaultZoneId,
    stagingDeliveryPricing: pricing,
    paymentMethods: methods,
    fulfillmentMethod: store.fulfillmentMethod,
    pickupInstructionsAr: store.pickupInstructionsAr,
    pickupInstructionsEn: store.pickupInstructionsEn,
    pickupCustomerNameRequirement: store.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: store.pickupCustomerPhoneRequirement,
    deliveryCustomerNameRequirement: store.deliveryCustomerNameRequirement,
    otherAreaShippingFeeMinor: store.otherAreaShippingFeeMinor,
    quantitySelectionEnabled: store.quantitySelectionEnabled,
    inventoryTrackingEnabled: store.inventoryTrackingEnabled,
    walletReady: walletIsReady(wallet),
  });
}

export function pickupWalletMatchesQuote(
  quote: CheckoutQuote,
  wallet: ManualWalletSettings,
): boolean {
  if (quote.fulfillmentMethod !== "pickup" || quote.paymentMethod !== "manual_wallet") return true;
  return (
    walletIsReady(wallet) &&
    quote.paymentRecipientName === wallet.recipientName &&
    quote.paymentRecipientPhone === wallet.recipientPhone &&
    quote.paymentInstructionsAr === wallet.instructionsAr &&
    quote.paymentInstructionsEn === wallet.instructionsEn &&
    quote.paymentExpiresAt?.getTime() === quote.createdAt.getTime() + wallet.expiryHours * 60 * 60 * 1_000
  );
}

export async function loadCheckoutPolicy(
  executor: Executor,
  storeId: string,
  options: { lock?: boolean; lockStore?: boolean } = {},
): Promise<{
  store: StoreSalesSettings;
  policy: SalesFlowPolicy;
  wallet: ManualWalletSettings;
}> {
  const store = await loadSalesSettings(executor, storeId, {
    lock: options.lock || options.lockStore,
  });
  const { methods, wallet } = await getCheckoutPaymentOptions(executor, storeId, options);
  return { store, wallet, policy: policyFromSalesSettings(store, methods, wallet) };
}
