import { isControlledOrder } from "../controlled-cod";
import { and, asc, eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { orderLines, orders } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantAccess,
  type Principal,
} from "../identity";
import {
  consumeOrderReservations,
  releaseOrderReservations,
  restockReturnedOrder,
} from "../inventory";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { enqueueOrderStatusTx } from "../notifications/enqueue";
import {
  assertManualPaymentCanCancel,
  assertPaymentAllowsShipment,
} from "../payments";
import { loadOrderDetail, type MerchantOrderDetail } from "./merchant-orders";
import { insertOrderEvent } from "./order-events";
import {
  assertOrderTransition,
  type OrderCommandName,
  type OrderFulfillmentStatus,
  type OrderPaymentStatus,
} from "./state";
import {
  assertCarrier,
  assertOperationSource,
  assertOrderAddress,
  assertOrderId,
  assertOrderNote,
  assertOrderOperationKey,
  assertOrderReason,
  assertOrderRevision,
  assertTrackingNumber,
} from "./validation";

export type OrderCommand =
  | { type: "accept" }
  | { type: "prepare" }
  | { type: "ready_for_pickup" }
  | { type: "ship"; carrier: string | null; trackingNumber: string | null }
  | { type: "deliver" }
  | { type: "collect" }
  | { type: "cancel"; reason: string }
  | { type: "correct_address"; addressText: string }
  | { type: "fail_delivery"; reason: string }
  | { type: "cod_follow_up"; note: string }
  | { type: "return_stock"; note: string | null };

export type ExecuteOrderCommandInput = {
  storeId: unknown;
  orderId: unknown;
  source: unknown;
  operationKey: unknown;
  expectedVersion: unknown;
  command: unknown;
  carrier?: unknown;
  trackingNumber?: unknown;
  reason?: unknown;
  note?: unknown;
  addressText?: unknown;
  now?: Date;
};

export type ExecutedOrderCommand = {
  order: MerchantOrderDetail;
  replayed: boolean;
};

function parseCommand(input: ExecuteOrderCommandInput): OrderCommand {
  switch (input.command) {
    case "accept":
      return { type: "accept" };
    case "prepare":
      return { type: "prepare" };
    case "ready_for_pickup":
      return { type: "ready_for_pickup" };
    case "ship":
      return {
        type: "ship",
        carrier: assertCarrier(input.carrier),
        trackingNumber: assertTrackingNumber(input.trackingNumber),
      };
    case "deliver":
      return { type: "deliver" };
    case "collect":
      return { type: "collect" };
    case "cancel":
      return { type: "cancel", reason: assertOrderReason(input.reason) };
    case "correct_address":
      return { type: "correct_address", addressText: assertOrderAddress(input.addressText) };
    case "fail_delivery":
      return { type: "fail_delivery", reason: assertOrderReason(input.reason) };
    case "cod_follow_up": {
      const note = assertOrderNote(input.note);
      if (!note) throw new AppError("invalid_input", 400, { field: "note" });
      return { type: "cod_follow_up", note };
    }
    case "return_stock":
      return { type: "return_stock", note: assertOrderNote(input.note) };
    default:
      throw new AppError("invalid_input", 400, { field: "command" });
  }
}

async function returnableItems(
  tx: Executor,
  storeId: string,
  orderId: string,
): Promise<{ skuId: string; quantity: number }[]> {
  return tx
    .select({ skuId: orderLines.skuId, quantity: orderLines.quantity })
    .from(orderLines)
    .where(and(eq(orderLines.storeId, storeId), eq(orderLines.orderId, orderId)))
    .orderBy(asc(orderLines.skuId))
    .limit(100);
}

export async function executeOrderCommand(
  db: Database,
  actor: Principal | null,
  input: ExecuteOrderCommandInput,
): Promise<ExecutedOrderCommand> {
  const storeId = assertUuid(input.storeId, "storeId");
  const orderId = assertOrderId(input.orderId);
  const source = assertOperationSource(input.source);
  const operationKey = assertOrderOperationKey(input.operationKey);
  const expectedVersion = assertOrderRevision(input.expectedVersion);
  const command = parseCommand(input);
  const now = input.now ?? new Date();
  const operation = `orders.${command.type}:${storeId}:${orderId}`;

  return db.transaction(async (tx) => {
    const access = await requireMerchantAccess(tx, actor, storeId, "write", { lock: true });
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const order = await loadOrderDetail(tx, access.storeId, orderId);
      if (!order) throw new AppError("conflict", 409);
      return {
        order: {
          ...order,
          canOperate: access.storeStatus === "active",
          access: { role: access.role, storeStatus: access.storeStatus },
        },
        replayed: true,
      };
    }

    const [current] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, access.storeId), eq(orders.id, orderId)))
      .for("update")
      .limit(1);
    if (!current) throw new AppError("not_found", 404);
    if (command.type !== "cancel" && await isControlledOrder(tx, access.storeId, orderId)) throw new AppError("order_state_invalid", 409);
    if (current.revision !== expectedVersion) {
      throw new AppError("stale_revision", 409, { field: "expectedVersion" });
    }

    const transition = assertOrderTransition(
      command.type,
      current.fulfillmentStatus,
      current.fulfillmentMethod,
    );
    if (command.type === "collect") {
      if (current.fulfillmentMethod === "pickup") {
        if (current.paymentMethod !== "manual_wallet" ||
            current.paymentStatus !== "wallet_verified") {
          throw new AppError("order_state_invalid", 409);
        }
      } else if (
        current.paymentMethod !== "cod" ||
        current.paymentStatus !== "cod_pending"
      ) {
        throw new AppError("order_state_invalid", 409);
      }
    }
    if (
      command.type === "cod_follow_up" &&
      (current.paymentMethod !== "cod" || current.paymentStatus !== "cod_pending")
    ) {
      throw new AppError("order_state_invalid", 409);
    }
    if (command.type === "ship" || command.type === "ready_for_pickup") {
      assertPaymentAllowsShipment(current);
    }
    if (command.type === "cancel") {
      assertManualPaymentCanCancel(current);
    }
    if (command.type === "return_stock" && (
      current.stockReturnedAt ||
      (current.paymentMethod === "manual_wallet" && current.paymentStatus !== "wallet_verified")
    )) {
      throw new AppError("order_return_not_allowed", 409);
    }

    const nextStatus: OrderFulfillmentStatus =
      transition.to ?? current.fulfillmentStatus;
    let nextPayment: OrderPaymentStatus =
      transition.paymentTo ?? current.paymentStatus;
    if (current.paymentMethod === "manual_wallet") {
      if (command.type === "cancel" && current.paymentStatus !== "wallet_verified") {
        nextPayment = "wallet_cancelled";
      }
      if (command.type === "return_stock") {
        nextPayment = "wallet_refund_due";
      }
    }
    const nextRevision = current.revision + 1;
    const patch: Partial<typeof orders.$inferInsert> = {
      fulfillmentStatus: nextStatus,
      paymentStatus: nextPayment,
      revision: nextRevision,
      updatedAt: now,
    };
    let note: string | null = null;
    let addressBefore: string | null = null;
    let addressAfter: string | null = null;

    switch (command.type) {
      case "accept":
      case "prepare":
        break;
      case "ready_for_pickup":
        patch.readyForPickupAt = now;
        break;
      case "ship":
        if (current.inventoryTracking && current.fulfillmentStatus === "preparing") {
          await consumeOrderReservations(tx, {
            storeId: access.storeId,
            orderId,
            now,
          });
        }
        patch.shippedAt = current.shippedAt ?? now;
        if (command.carrier !== null) patch.carrier = command.carrier;
        if (command.trackingNumber !== null) patch.trackingNumber = command.trackingNumber;
        break;
      case "deliver":
        patch.deliveredAt = now;
        break;
      case "collect":
        if (current.inventoryTracking && current.fulfillmentMethod === "pickup") {
          await consumeOrderReservations(tx, {
            storeId: access.storeId,
            orderId,
            now,
          });
        }
        patch.collectedAt = now;
        break;
      case "cancel":
        if (current.inventoryTracking) {
          await releaseOrderReservations(tx, {
            storeId: access.storeId,
            orderId,
            now,
          });
        }
        patch.cancelledAt = now;
        patch.cancellationReason = command.reason;
        note = command.reason;
        break;
      case "correct_address":
        addressBefore = current.addressText;
        addressAfter = command.addressText;
        patch.addressText = command.addressText;
        break;
      case "fail_delivery":
        patch.deliveryFailedAt = now;
        patch.deliveryFailureReason = command.reason;
        note = command.reason;
        break;
      case "cod_follow_up":
        patch.codFollowUpAt = now;
        patch.codFollowUpNote = command.note;
        note = command.note;
        break;
      case "return_stock": {
        const items = await returnableItems(tx, access.storeId, orderId);
        if (items.length === 0) throw new AppError("order_return_not_allowed", 409);
        if (current.inventoryTracking) {
          await restockReturnedOrder(tx, {
            storeId: access.storeId,
            items,
            now,
          });
          patch.stockReturnedAt = now;
        }
        note = command.note;
        break;
      }
    }

    const updated = await tx
      .update(orders)
      .set(patch)
      .where(
        and(
          eq(orders.storeId, access.storeId),
          eq(orders.id, orderId),
          eq(orders.revision, expectedVersion),
        ),
      )
      .returning({ id: orders.id, revision: orders.revision });
    if (updated.length !== 1) throw new AppError("stale_revision", 409);

    const result: Record<string, unknown> = {
      command: command.type,
      fulfillmentStatus: nextStatus,
      paymentStatus: nextPayment,
      orderRevision: nextRevision,
    };
    if (command.type === "ship") {
      result.carrier = command.carrier ?? current.carrier;
      result.trackingNumber = command.trackingNumber ?? current.trackingNumber;
    }
    if (command.type === "return_stock") {
      result.stockReturned = current.inventoryTracking;
      result.inventoryTracking = current.inventoryTracking;
    }

    await insertOrderEvent(tx, {
      storeId: access.storeId,
      orderId,
      actorUserId: actor!.userId,
      source,
      command: command.type as OrderCommandName,
      fromFulfillmentStatus: current.fulfillmentStatus,
      toFulfillmentStatus: nextStatus,
      fromPaymentStatus: current.paymentStatus,
      toPaymentStatus: nextPayment,
      orderRevision: nextRevision,
      note,
      addressBefore,
      addressAfter,
      result,
      now,
    });

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        orderId,
        storeId: access.storeId,
        command: command.type,
        revision: nextRevision,
        source,
      },
      now,
    );

    if (
      current.fulfillmentMethod === "pickup" &&
      (command.type === "ready_for_pickup" || command.type === "collect")
    ) {
      await enqueueOrderStatusTx(tx, {
        order: current,
        eventType: command.type === "ready_for_pickup"
          ? "order.ready_for_pickup"
          : "order.collected",
        now,
      });
    }

    const order = await loadOrderDetail(tx, access.storeId, orderId);
    if (!order) throw new AppError("internal", 500);
    return {
      order: {
        ...order,
        canOperate: access.storeStatus === "active",
        access: { role: access.role, storeStatus: access.storeStatus },
      },
      replayed: false,
    };
  });
}
