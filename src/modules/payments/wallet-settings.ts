import { eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { manualWalletSettings } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import {
  assertWalletEnabled,
  assertWalletExpiryHours,
  assertWalletInstructions,
  assertWalletRecipientName,
  assertWalletRecipientPhone,
  assertPaymentSettingsRevision,
  assertPaymentOperationKey,
} from "./validation";

export type ManualWalletSettings = {
  storeId: string;
  enabled: boolean;
  recipientName: string;
  recipientPhone: string;
  instructionsAr: string;
  instructionsEn: string;
  expiryHours: number;
  revision: number;
  updatedAt: Date;
};

export type UpdatedManualWalletSettings = ManualWalletSettings & {
  replayed: boolean;
};

const DISABLED_SETTINGS: Omit<ManualWalletSettings, "storeId"> = {
  enabled: false,
  recipientName: "",
  recipientPhone: "",
  instructionsAr: "",
  instructionsEn: "",
  expiryHours: 24,
  revision: 0,
  updatedAt: new Date(0),
};

export async function getManualWalletSettingsForCheckout(
  executor: Executor,
  storeIdValue: unknown,
  options: { lock?: boolean } = {},
): Promise<ManualWalletSettings> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const query = executor
    .select()
    .from(manualWalletSettings)
    .where(eq(manualWalletSettings.storeId, storeId))
    .limit(1);
  const [row] = await (options.lock ? query.for("share") : query);
  return row ? { ...row } : { storeId, ...DISABLED_SETTINGS };
}

export async function getManualWalletSettings(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<ManualWalletSettings> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  return getManualWalletSettingsForCheckout(db, storeId);
}

/** Return only the revision, never wallet destination details, for an explicit recovery read. */
export async function getEditableWalletRevision(db: Database, actor: Principal | null, value: unknown) {
  const storeId = assertUuid(value, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const [row] = await db.select({ revision: manualWalletSettings.revision })
    .from(manualWalletSettings).where(eq(manualWalletSettings.storeId, storeId)).limit(1);
  return { id: storeId, storeId, revision: row?.revision ?? 0 };
}

export async function updateManualWalletSettings(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    enabled: unknown;
    recipientName: unknown;
    recipientPhone: unknown;
    instructionsAr: unknown;
    instructionsEn: unknown;
    expiryHours: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<UpdatedManualWalletSettings> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const enabled = assertWalletEnabled(input.enabled);
  const recipientName =
    !enabled && (input.recipientName === "" || input.recipientName === undefined)
      ? ""
      : assertWalletRecipientName(input.recipientName);
  const recipientPhone =
    !enabled && (input.recipientPhone === "" || input.recipientPhone === undefined)
      ? ""
      : assertWalletRecipientPhone(input.recipientPhone);
  const instructionsAr = assertWalletInstructions(input.instructionsAr, "instructionsAr");
  const instructionsEn = assertWalletInstructions(input.instructionsEn, "instructionsEn");
  const expiryHours = assertWalletExpiryHours(input.expiryHours);
  const expectedRevision = assertPaymentSettingsRevision(input.expectedRevision);
  const operationKey = assertPaymentOperationKey(input.operationKey);
  const operation = `payments.wallet:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const current = await getManualWalletSettingsForCheckout(tx, access.storeId, { lock: true });
      // Bind the recorded actor/store operation to its exact normalized, still-current
      // settings. No names, phone numbers, instructions or fingerprints enter receipts.
      if (existing.storeId !== access.storeId || existing.revision !== expectedRevision + 1 ||
          current.revision !== existing.revision || current.enabled !== enabled ||
          current.recipientName !== recipientName || current.recipientPhone !== recipientPhone ||
          current.instructionsAr !== instructionsAr || current.instructionsEn !== instructionsEn ||
          current.expiryHours !== expiryHours) throw new AppError("conflict", 409);
      return { ...current, replayed: true };
    }

    await tx
      .insert(manualWalletSettings)
      .values({ storeId: access.storeId, createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    const [current] = await tx
      .select()
      .from(manualWalletSettings)
      .where(eq(manualWalletSettings.storeId, access.storeId))
      .for("update")
      .limit(1);
    if (!current) throw new AppError("conflict", 409);
    if (current.revision !== expectedRevision) {
      throw new AppError("stale_revision", 409);
    }

    const [updated] = await tx
      .update(manualWalletSettings)
      .set({
        enabled,
        recipientName,
        recipientPhone,
        instructionsAr,
        instructionsEn,
        expiryHours,
        revision: current.revision + 1,
        updatedAt: now,
      })
      .where(eq(manualWalletSettings.storeId, access.storeId))
      .returning();
    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { storeId: access.storeId, revision: updated.revision },
      now,
    );
    return { ...updated, replayed: false };
  });
}
