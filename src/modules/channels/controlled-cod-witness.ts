import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { stageManagers } from "@/shared/telegram-manager-identities";
import type { Executor } from "@/db/types";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { authenticatedPilotWitness, assertControlledQuote, controlledCodRequested, denyControlledCod, historicalCodScope,
  ROOH_COD_STORE, COD_STAGE_SERVICE, COD_STAGE_ORIGIN, type ControlledCodPermit, type PilotBuyer } from "../controlled-cod";
import { AppError } from "../identity";
import { stagingChildProof } from "./staging-managed-proof";
import { loadMerchantNotificationRecipient } from "./merchant-notification-recipient";

const stageService = COD_STAGE_SERVICE, stageOrigin = COD_STAGE_ORIGIN;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
type BoundPermit = ControlledCodPermit & { merchant_bot_id: string; merchant_provider_id: string };
type Witness = PilotBuyer & { connectionId: string; providerBotId: string; privateTelegramId: string };
// Controlled acceptance requires a canonical, verified child record at every
// transaction, not just when its webhook first authenticated. Reject noncanonical
// legacy names (including @-prefixed/space-padded forms) and both manager pins.
function ordinaryStageChild(id: SQL, name: SQL) {
  return sql`(${id} not in (${stageManagers.storefront.id}, ${stageManagers.merchant.id})
    and ${name} ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'
    and lower(${name}) not in (${stageManagers.storefront.username}, ${stageManagers.merchant.username}))`;
}
function scopeFor(storeId: string) {
  if (!controlledCodRequested(storeId)) return null;
  const scope = stagingManagedEnrollment(), id = process.env.NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID;
  const sha = process.env.RENDER_GIT_COMMIT;
  if (!scope || scope.mode !== "direct-test" || scope.storeId !== ROOH_COD_STORE ||
      !scope.ownerId || scope.origin !== stageOrigin || process.env.RENDER_SERVICE_ID !== stageService ||
      process.env.TELEGRAM_MANAGED_BOTS_ENABLED !== "true" || !id || !uuid.test(id) ||
      !sha || !/^[0-9a-f]{40}$/.test(sha)) return null;
  return { id, sha, ownerId: scope.ownerId, ownerTelegramId: scope.ownerTelegramId,
    buyerTelegramId: scope.buyerTelegramId, origin: scope.origin,
    start: process.env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT!,
    end: process.env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT! };
}


// Private callback and sender came from the authenticated storefront ingress only,
// after its bound secret, private chat, child proof and sync_channel_buyer checks.
export function authenticatedControlledCodActor(input: Witness): PilotBuyer {
  const w = Object.freeze({ ...input });
  if (!controlledCodRequested(input.storeId)) return { storeId: input.storeId, buyerId: input.buyerId };
  return authenticatedPilotWitness(w, (tx, actor, replayOrderId) => verifyBinding(tx, w, actor, replayOrderId));
}

async function verifyBinding(tx: Executor, w: Readonly<Witness>, actor: PilotBuyer, replayOrderId?: string): Promise<ControlledCodPermit> {
  const scope = scopeFor(actor.storeId);
  if (!scope || w.storeId !== actor.storeId || w.buyerId !== actor.buyerId ||
      w.privateTelegramId !== scope.buyerTelegramId) denyControlledCod();
  // SELECTs return identifiers/booleans only, never tokens or contact details.
  // Lock the run, enrollment, current binding and target on the SAME transaction
  // as the quote/order. Runtime only needs selective column UPDATE privileges.
  const matches = await tx.execute<BoundPermit>(sql`
    select p.id, p.sku_id, p.zone_id, p.unit_price_minor, p.shipping_fee_minor, p.bound_quote_id,
           p.notification_target_id, p.target_generation, b.id as merchant_bot_id,
           b.provider_bot_id as merchant_provider_id
    from public.staging_cod_permits p
    join public.users owner_user on owner_user.id=p.owner_id and owner_user.status='active' and not owner_user.is_platform_admin
    join public.users approver on approver.id=p.approved_by and approver.status='active' and approver.is_platform_admin
    join public.managed_bot_enrollments e on e.store_id=p.store_id and e.owner_id=p.owner_id
         and e.status='active' and e.revoked_at is null and e.approved_at=p.enrollment_approved_at
         and e.telegram_user_id=${scope.ownerTelegramId}
    join public.channel_connections c on c.id=p.storefront_connection_id and c.store_id=p.store_id
         and c.status='active' and c.provider='telegram' and c.provider_bot_id=${w.providerBotId}
         and c.activated_at=p.storefront_activated_at and c.provider_verified_at<=c.activated_at
         and c.linked_by_user_id=p.owner_id
         and c.linked_telegram_user_id=${scope.ownerTelegramId} and c.linked_telegram_chat_id=${scope.ownerTelegramId}
         and c.webhook_url=${scope.origin + "/api/channels/telegram/" + w.connectionId + "/webhook"}
    join public.channel_link_attempts sl on sl.store_id=c.store_id and sl.connection_id=c.id
         and sl.state='confirmed' and sl.confirmed_at=c.activated_at and sl.confirmed_by_user_id=p.owner_id
         and sl.expected_telegram_user_id=${scope.ownerTelegramId} and sl.candidate_telegram_user_id=${scope.ownerTelegramId}
         and sl.candidate_chat_id=${scope.ownerTelegramId}
    join public.managed_bot_attempts sf on sf.id=sl.managed_provisioning_id and sf.store_id=p.store_id
         and sf.owner_id=p.owner_id and sf.purpose='storefront' and sf.child_bot_id=c.provider_bot_id
         and sf.telegram_user_id=${scope.ownerTelegramId} and sf.provisioned_at is not null and sf.revoked_at is null
    join public.provider_bot_claims sc on sc.provider='telegram' and sc.provider_bot_id=c.provider_bot_id
         and sc.store_id=p.store_id and sc.role='storefront' and sc.target_row_id=c.id and sc.phase='completed'
         and not sc.unresolved_external_effect and sc.allow_widget_queries is false
         and sc.webhook_url=c.webhook_url and sc.webhook_secret_hash=c.webhook_secret_hash
    join public.notification_targets t on t.id=p.notification_target_id and t.store_id=p.store_id
         and t.active and t.generation=p.target_generation and t.provider='telegram'
    join public.notification_bots b on b.id=t.bot_id and b.store_id=t.store_id and b.status='active'
         and b.generation=t.generation and b.provider='telegram'
         and b.webhook_url=(${scope.origin} || '/api/channels/notification/telegram/' || b.id::text || '/webhook')
    join public.provider_bot_claims mc on mc.provider='telegram' and mc.provider_bot_id=b.provider_bot_id
         and mc.store_id=p.store_id and mc.role='merchant' and mc.target_row_id=b.id and mc.phase='completed'
         and not mc.unresolved_external_effect and mc.allow_widget_queries is false
         and mc.webhook_url=b.webhook_url and mc.webhook_secret_hash=b.webhook_secret_hash
    where ${ordinaryStageChild(sql`c.provider_bot_id`, sql`c.bot_username`)}
      and ${ordinaryStageChild(sql`b.provider_bot_id`, sql`b.bot_username`)}
      and p.id=${scope.id}::uuid and p.store_id=${actor.storeId}::uuid and p.owner_id=${scope.ownerId}::uuid
      and p.buyer_id=${actor.buyerId}::uuid and c.id=${w.connectionId}::uuid
      and p.service_id=${stageService} and p.release_sha=${scope.sha}
      and p.approved_at >= ${scope.start}::timestamptz and p.expires_at <= ${scope.end}::timestamptz
      and p.approved_at<=clock_timestamp() and p.expires_at>clock_timestamp()
      and p.revoked_at is null and p.consumed_order_id is not distinct from ${replayOrderId ?? null}::uuid
    for update of p for share of c,t,b,e,owner_user,approver,sl,sf,sc,mc
  `);
  if (matches.length !== 1 || !scopeFor(actor.storeId)) denyControlledCod();
  const p = matches[0];
  const [buyer] = await tx.execute<{ matches: boolean }>(sql`
    select (connection_id=${w.connectionId}::uuid and provider_bot_id=${w.providerBotId}
       and provider_user_id=${scope.buyerTelegramId}) as matches
    from nokmel_private.lock_channel_buyer(${actor.storeId}::uuid,${actor.buyerId}::uuid)
  `);
  if (!buyer?.matches) denyControlledCod();
  // Serialize against managed-attempt revocation; the existing purpose-bound
  // domain proof additionally checks manager identity and current membership.
  await tx.execute(sql`select id from public.managed_bot_attempts
    where store_id=${actor.storeId}::uuid and owner_id=${scope.ownerId}::uuid and
      (child_bot_id=${w.providerBotId} or child_bot_id=${p.merchant_provider_id})
    order by id for share`);
  if (!await stagingChildProof(tx, "storefront", w.providerBotId, actor.storeId) ||
      !await stagingChildProof(tx, "merchant", p.merchant_provider_id, actor.storeId)) denyControlledCod();
  const recipient = await loadMerchantNotificationRecipient(tx, { storeId: actor.storeId,
    botId: p.merchant_bot_id, generation: p.target_generation, purpose: "deliver" });
  if (!recipient?.managed || recipient.ownerUserId !== scope.ownerId ||
      recipient.telegramChatId !== scope.ownerTelegramId || recipient.providerBotId !== p.merchant_provider_id) denyControlledCod();
  return p;
}
// The review may be rendered later as part of delivery, not during the
// original request. Only the mapped private recipient may see a live quote.
export async function visibleControlledReview(db: Executor, w: Witness | undefined, quote: import("@/db/schema").CheckoutQuote) {
  if (!w || w.storeId !== quote.storeId || w.buyerId !== quote.buyerId) return false;
  try {
    return await db.transaction(async (tx) => {
      const p = await verifyBinding(tx, w, w);
      if (p.bound_quote_id !== quote.id) return false;
      assertControlledQuote(p, quote);
      const rows = await tx.execute(sql`select 1 from public.stores where id=${w.storeId}::uuid
        and status='active' and not order_intake_enabled and order_intake_revision=${quote.orderIntakeRevision}
        and inventory_tracking_enabled and fulfillment_method='delivery' and cash_on_delivery_enabled limit 1`);
      return rows.length === 1;
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "store_orders_paused") return false;
    throw error;
  }
}

// Historical safety classification must outlive pilot opt-in or expiry.
export async function controlledAlertAllowed(tx: Executor, storeId: string, orderId: string, connectionId: string, targetId?: string, generation?: number) {
  if (storeId !== ROOH_COD_STORE) return true;
  if (!historicalCodScope(storeId)) return false;
  const scope = scopeFor(storeId);
  const [marker] = await tx.execute<{ eligible: boolean }>(sql`select (
    id=${scope?.id ?? null}::uuid and release_sha=${scope?.sha ?? null} and service_id=${stageService}
    and p.owner_id=${scope?.ownerId ?? null}::uuid and p.revoked_at is null and p.expires_at>clock_timestamp()
    and p.approved_at >= ${scope?.start ?? null}::timestamptz and p.expires_at <= ${scope?.end ?? null}::timestamptz
    and p.storefront_connection_id=${connectionId}::uuid and exists (
      select 1 from public.managed_bot_enrollments e join public.channel_connections c
        on c.store_id=e.store_id and c.id=p.storefront_connection_id
      join public.notification_targets t on t.store_id=e.store_id and t.id=p.notification_target_id
      join public.stores s on s.id=e.store_id and s.status='active' and not s.order_intake_enabled
      join public.orders o on o.id=p.consumed_order_id and o.store_id=p.store_id and o.buyer_id=p.buyer_id
        and o.fulfillment_status='pending' and o.payment_status='cod_pending'
      join public.notification_bots b on b.id=t.bot_id and b.store_id=t.store_id
        and b.status='active' and b.generation=t.generation
      join public.provider_bot_claims sc on sc.provider='telegram' and sc.provider_bot_id=c.provider_bot_id
        and sc.store_id=p.store_id and sc.role='storefront' and sc.target_row_id=c.id and sc.phase='completed'
        and not sc.unresolved_external_effect and sc.allow_widget_queries is false and sc.webhook_url=c.webhook_url
        and sc.webhook_secret_hash=c.webhook_secret_hash
      join public.provider_bot_claims mc on mc.provider='telegram' and mc.provider_bot_id=b.provider_bot_id
        and mc.store_id=p.store_id and mc.role='merchant' and mc.target_row_id=b.id and mc.phase='completed'
        and not mc.unresolved_external_effect and mc.allow_widget_queries is false and mc.webhook_url=b.webhook_url
        and mc.webhook_secret_hash=b.webhook_secret_hash
      where ${ordinaryStageChild(sql`c.provider_bot_id`, sql`c.bot_username`)}
      and ${ordinaryStageChild(sql`b.provider_bot_id`, sql`b.bot_username`)}
        and e.store_id=p.store_id and e.owner_id=p.owner_id and e.status='active' and e.revoked_at is null
        and e.approved_at=p.enrollment_approved_at and e.telegram_user_id=${scope?.ownerTelegramId ?? null}
        and c.status='active' and c.activated_at=p.storefront_activated_at and t.active and t.generation=p.target_generation
    )
    and (${targetId ?? null}::uuid is null or notification_target_id=${targetId ?? null}::uuid)
    and (${generation ?? null}::integer is null or target_generation=${generation ?? null}::integer)
  ) as eligible from public.staging_cod_permits p where p.store_id=${storeId}::uuid
    and consumed_order_id=${orderId}::uuid`);
  return marker ? !!scope && marker.eligible === true : !controlledCodRequested(storeId);
}
