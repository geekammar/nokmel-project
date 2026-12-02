import type { Executor } from "@/db/types";
import type { OrderEvent } from "@/db/schema";
import { orderEvents } from "@/db/schema";
import type {
  OrderCommandName,
  OrderFulfillmentStatus,
  OrderPaymentStatus,
} from "./state";
import type { OrderOperationSource } from "./validation";

export async function insertOrderEvent(
  executor: Executor,
  input: {
    storeId: string;
    orderId: string;
    actorUserId: string;
    source: OrderOperationSource;
    command: OrderCommandName;
    fromFulfillmentStatus: OrderFulfillmentStatus;
    toFulfillmentStatus: OrderFulfillmentStatus;
    fromPaymentStatus: OrderPaymentStatus;
    toPaymentStatus: OrderPaymentStatus;
    orderRevision: number;
    note: string | null;
    addressBefore: string | null;
    addressAfter: string | null;
    result: Record<string, unknown>;
    now: Date;
  },
): Promise<OrderEvent> {
  const [event] = await executor
    .insert(orderEvents)
    .values({
      storeId: input.storeId,
      orderId: input.orderId,
      actorUserId: input.actorUserId,
      source: input.source,
      command: input.command,
      fromFulfillmentStatus: input.fromFulfillmentStatus,
      toFulfillmentStatus: input.toFulfillmentStatus,
      fromPaymentStatus: input.fromPaymentStatus,
      toPaymentStatus: input.toPaymentStatus,
      orderRevision: input.orderRevision,
      note: input.note,
      addressBefore: input.addressBefore,
      addressAfter: input.addressAfter,
      result: input.result,
      createdAt: input.now,
    })
    .returning();
  return event;
}
