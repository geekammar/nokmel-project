import "server-only";
import { sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { AppError } from "../identity";

// No HTTP endpoint accepts a proof or a grant in user input. The issuing
// adapter's capability is process-local and never travels over a wire.
export const ROOH_COD_STORE = "58b86706-ffac-446d-9d2f-c79896bf08df";
export const COD_STAGE_SERVICE = "srv-dcj6akuc6qcc73af6skg";
export const COD_STAGE_ORIGIN = "https://nokmel-rnd02c-staging.onrender.com";
export type PilotBuyer = { storeId: string; buyerId: string };
export type ControlledCodPermit = {
  id: string; sku_id: string; zone_id: string; unit_price_minor: number;
  shipping_fee_minor: number; bound_quote_id: string | null; notification_target_id: string;
  target_generation: number;
};
export function denyControlledCod(): never { throw new AppError("store_orders_paused", 409); }


type Verify = (tx: Executor, actor: PilotBuyer, replayOf?: string) => Promise<ControlledCodPermit>;
const capabilities = new WeakMap<object, Verify>();
export function authenticatedPilotWitness(actor: PilotBuyer, verify: Verify): PilotBuyer {
  const result = Object.freeze({ storeId: actor.storeId, buyerId: actor.buyerId });
  capabilities.set(result, verify);
  return result;
}
export function controlledCodRequested(storeId: string): boolean {
  return storeId === ROOH_COD_STORE && process.env.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID !== undefined;
}

export function historicalCodScope(storeId: string) {
  // These are *service* markers, not temporary activation flags. Never touch a
  // different environment's schema to classify an ordinary order. The DB
  // terminal guard remains authoritative even on a rollback/misconfiguration.
  return storeId === ROOH_COD_STORE && process.env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    process.env.RENDER_SERVICE_ID === COD_STAGE_SERVICE &&
    (process.env.APP_ORIGIN === COD_STAGE_ORIGIN || process.env.APP_ORIGIN === "https://staging.nokmel.tech");
}
function environmentFor(id: string) {
  return process.env.NODE_ENV === "production" && process.env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    process.env.RENDER_SERVICE_ID === COD_STAGE_SERVICE && process.env.APP_ORIGIN === COD_STAGE_ORIGIN &&
    process.env.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID === id && /^[0-9a-f]{40}$/.test(process.env.RENDER_GIT_COMMIT ?? "");
}
export async function resolveControlledPermit(tx: Executor, input: unknown, actor: PilotBuyer, replayOf?: string) {
  const verify = typeof input === "object" && input !== null ? capabilities.get(input) : undefined;
  if (!controlledCodRequested(actor.storeId) || !verify) denyControlledCod();
  const p = await verify(tx, actor, replayOf);
  if (!environmentFor(p.id)) denyControlledCod();
  return p;
}
type CommercialLine = { skuId: string; quantity: number; unitPriceMinor: number };
export function assertControlledItems(p: ControlledCodPermit, lines: readonly CommercialLine[]): void {
  if (lines.length !== 1 || lines[0].skuId !== p.sku_id || lines[0].quantity !== 1 ||
      lines[0].unitPriceMinor !== p.unit_price_minor || p.unit_price_minor <= 0) denyControlledCod();
}

export function assertControlledQuote(p: ControlledCodPermit, q: {
  fulfillmentMethod: string; paymentMethod: string; zoneId: string | null; otherAreaSelected: boolean;
  inventoryTracking: boolean; subtotalMinor: number; shippingFeeMinor: number; totalMinor: number;
  lines: readonly CommercialLine[];
}): void {
  assertControlledItems(p, q.lines);
  if (q.fulfillmentMethod !== "delivery" || q.paymentMethod !== "cod" || !q.inventoryTracking ||
      q.otherAreaSelected || q.zoneId !== p.zone_id || q.subtotalMinor !== p.unit_price_minor ||
      q.shippingFeeMinor !== p.shipping_fee_minor || q.totalMinor !== p.unit_price_minor + p.shipping_fee_minor) denyControlledCod();
}

export async function bindControlledQuote(tx: Executor, p: ControlledCodPermit, quoteId: string) {
  if (!environmentFor(p.id)) denyControlledCod();
  const res = await tx.execute(sql`update public.staging_cod_permits set bound_quote_id=${quoteId}::uuid
    where id=${p.id}::uuid and bound_quote_id is null and revoked_at is null and consumed_order_id is null
      and expires_at>clock_timestamp() returning id`);
  if (res.length !== 1) denyControlledCod();
}

export async function consumeControlledPermit(tx: Executor, p: ControlledCodPermit, quoteId: string, orderId: string) {
  if (!environmentFor(p.id)) denyControlledCod();
  const rows = await tx.execute(sql`update public.staging_cod_permits
    set consumed_order_id=${orderId}::uuid, consumed_at=clock_timestamp()
    where id=${p.id}::uuid and bound_quote_id=${quoteId}::uuid and revoked_at is null
      and consumed_order_id is null and expires_at>clock_timestamp() returning id`);
  if (rows.length !== 1) denyControlledCod();
}


export async function controlledOrderId(tx: Executor, storeId: string): Promise<string | null> {
  if (!historicalCodScope(storeId)) return null;
  const [p] = await tx.execute<{ id: string | null }>(sql`select consumed_order_id as id
    from public.staging_cod_permits where store_id=${storeId}::uuid limit 1`);
  return p?.id ?? null;
}
export async function isControlledOrder(tx: Executor, storeId: string, orderId: string) {
  return (await controlledOrderId(tx, storeId)) === orderId;
}

/** Pending reviews are historical markers too: turning off the one-time
 * selector must not display their controls as an ordinary shopper's review. */
export async function isControlledQuote(tx: Executor, storeId: string, quoteId: string) {
  if (!historicalCodScope(storeId)) return false;
  const rows = await tx.execute(sql`select 1 from public.staging_cod_permits
    where store_id=${storeId}::uuid and bound_quote_id=${quoteId}::uuid limit 1`);
  return rows.length === 1;
}
