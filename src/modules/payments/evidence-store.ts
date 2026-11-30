import type { Database, Executor } from "@/db/types";

export type StoredPaymentEvidence = {
  evidenceId: string;
  storeId: string;
  bytes: Buffer;
};

export type PaymentEvidenceStore = {
  put(executor: Executor, object: StoredPaymentEvidence): Promise<void>;
  remove(executor: Executor, evidenceId: string): Promise<void>;
  get(db: Database, evidenceId: string): Promise<Buffer | null>;
};
