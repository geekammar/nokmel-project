import { eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { manualPaymentEvidenceBlobs } from "@/db/schema";
import type { PaymentEvidenceStore, StoredPaymentEvidence } from "./evidence-store";

export const databasePaymentEvidenceStore: PaymentEvidenceStore = {
  async put(executor: Executor, object: StoredPaymentEvidence): Promise<void> {
    await executor.insert(manualPaymentEvidenceBlobs).values({
      evidenceId: object.evidenceId,
      storeId: object.storeId,
      bytes: object.bytes,
    });
  },

  async remove(executor: Executor, evidenceId: string): Promise<void> {
    await executor
      .delete(manualPaymentEvidenceBlobs)
      .where(eq(manualPaymentEvidenceBlobs.evidenceId, evidenceId));
  },

  async get(db: Database, evidenceId: string): Promise<Buffer | null> {
    const [row] = await db
      .select({ bytes: manualPaymentEvidenceBlobs.bytes })
      .from(manualPaymentEvidenceBlobs)
      .where(eq(manualPaymentEvidenceBlobs.evidenceId, evidenceId))
      .limit(1);
    return row ? Buffer.from(row.bytes) : null;
  },
};
