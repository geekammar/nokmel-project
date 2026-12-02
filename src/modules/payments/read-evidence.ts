import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { manualPaymentEvidence } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { databasePaymentEvidenceStore } from "./database-evidence-store";
import { assertPaymentEvidenceId } from "./validation";

export type ReadablePaymentEvidence = {
  id: string;
  storeId: string;
  orderId: string;
  contentType: string;
  byteSize: number;
  bytes: Buffer;
};

export async function readPaymentEvidenceForMerchant(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  evidenceIdValue: unknown,
): Promise<ReadablePaymentEvidence> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const evidenceId = assertPaymentEvidenceId(evidenceIdValue);
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const [evidence] = await db
    .select()
    .from(manualPaymentEvidence)
    .where(
      and(
        eq(manualPaymentEvidence.storeId, storeId),
        eq(manualPaymentEvidence.id, evidenceId),
      ),
    )
    .limit(1);
  if (!evidence || evidence.kind !== "screenshot" || !evidence.contentType || !evidence.byteSize) {
    throw new AppError("not_found", 404);
  }
  const bytes = await databasePaymentEvidenceStore.get(db, evidence.id);
  if (!bytes) throw new AppError("not_found", 404);
  return {
    id: evidence.id,
    storeId: evidence.storeId,
    orderId: evidence.orderId,
    contentType: evidence.contentType,
    byteSize: evidence.byteSize,
    bytes,
  };
}
