import { isStorefrontMenuEntry, isStorefrontOrder } from "@/shared/storefront-menu";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { stores, storeShippingZones } from "@/db/schema";
import type { StorefrontLabelOverridesByLocale } from "@/shared/storefront-labels";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import {
  attachStoreCover,
  detachStoreCover,
} from "../media";
import { findOperation, lockOperation, recordOperation } from "../operations";
import {
  assertRevision,
  assertStoreCurrency,
  assertShippingFeeMinor,
  assertStoreGreeting,
  assertStoreLocale,
  assertStorefrontLabelOverrides,
  assertStorefrontName,
  assertSupportPhone,
} from "./validation";

export type UpdatedStoreSettings = {
  id: string;
  nameAr: string;
  nameEn: string;
  greetingAr: string;
  greetingEn: string;
  supportPhone: string;
  inquiryRecipient: "storefront" | "notification";
  hiddenStorefrontEntries: string[];
  storefrontOrder: string[];
  storefrontLabelOverrides: StorefrontLabelOverridesByLocale;
  categoryLayout: "grouped" | "expanded";
  telegramDefaultZoneId: string | null;
  telegramStorefrontMode: "classic" | "smart";
  defaultLocale: "ar" | "en";
  currency: "EGP";
  coverMediaId: string | null;
  settingsRevision: number;
  replayed: boolean;
};

type CoverInput = { kind: "keep" } | { kind: "clear" } | { kind: "set"; mediaId: string };

function parseCover(value: unknown): CoverInput {
  if (value === undefined) return { kind: "keep" };
  if (value === null || value === "") return { kind: "clear" };
  return { kind: "set", mediaId: assertUuid(value, "coverMediaId") };
}

export async function updateStoreSettings(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    nameAr: unknown;
    nameEn: unknown;
    greetingAr: unknown;
    greetingEn: unknown;
    supportPhone: unknown;
    inquiryRecipient?: unknown;
    hiddenStorefrontEntries?: unknown;
    storefrontOrder?: unknown;
    storefrontLabelOverrides?: unknown;
    categoryLayout?: unknown;
    telegramDefaultZoneId?: unknown;
    telegramStorefrontMode?: unknown;
    telegramFlatFeeMinor?: unknown;
    defaultLocale: unknown;
    currency: unknown;
    coverMediaId?: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<UpdatedStoreSettings> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const nameAr = assertStorefrontName(input.nameAr, "nameAr");
  const nameEn = assertStorefrontName(input.nameEn, "nameEn");
  const greetingAr = assertStoreGreeting(input.greetingAr, "greetingAr");
  const greetingEn = assertStoreGreeting(input.greetingEn, "greetingEn");
  const supportPhone = assertSupportPhone(input.supportPhone);
  const { inquiryRecipient } = input;
  if (inquiryRecipient !== undefined && inquiryRecipient !== "storefront" && inquiryRecipient !== "notification") {
    throw new AppError("invalid_input", 400, { field: "inquiryRecipient" });
  }
  const entries = input.hiddenStorefrontEntries;
  if (entries !== undefined && (!Array.isArray(entries) || entries.length > 6 || !entries.every(isStorefrontMenuEntry))) {
    throw new AppError("invalid_input", 400, { field: "hiddenStorefrontEntries" });
  }
  const { storefrontOrder, categoryLayout } = input;
  if (storefrontOrder !== undefined && !isStorefrontOrder(storefrontOrder)) {
    throw new AppError("invalid_input", 400, { field: "storefrontOrder" });
  }
  const storefrontLabelOverrides = input.storefrontLabelOverrides === undefined
    ? undefined
    : assertStorefrontLabelOverrides(input.storefrontLabelOverrides);
  if (categoryLayout !== undefined && categoryLayout !== "grouped" && categoryLayout !== "expanded") {
    throw new AppError("invalid_input", 400, { field: "categoryLayout" });
  }
  const telegramDefaultZoneId = input.telegramDefaultZoneId == null
    ? input.telegramDefaultZoneId
    : assertUuid(input.telegramDefaultZoneId, "telegramDefaultZoneId");
  const { telegramStorefrontMode } = input;
  if (telegramStorefrontMode !== undefined && telegramStorefrontMode !== "classic" && telegramStorefrontMode !== "smart") {
    throw new AppError("invalid_input", 400, { field: "telegramStorefrontMode" });
  }
  let flatFee: number | undefined;
  if (input.telegramFlatFeeMinor != null) {
    if (typeof input.telegramFlatFeeMinor !== "number" || telegramDefaultZoneId != null) {
      throw new AppError("invalid_input", 400, { field: "telegramFlatFeeMinor" });
    }
    flatFee = assertShippingFeeMinor(input.telegramFlatFeeMinor);
  }
  const defaultLocale = assertStoreLocale(input.defaultLocale);
  const currency = assertStoreCurrency(input.currency);
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const cover = parseCover(input.coverMediaId);
  const operation = `store.settings:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const [row] = await tx
        .select({
          id: stores.id,
          nameAr: stores.nameAr,
          nameEn: stores.nameEn,
          greetingAr: stores.greetingAr,
          greetingEn: stores.greetingEn,
          supportPhone: stores.supportPhone,
          inquiryRecipient: stores.inquiryRecipient,
          hiddenStorefrontEntries: stores.hiddenStorefrontEntries,
          storefrontOrder: stores.storefrontOrder,
          storefrontLabelOverrides: stores.storefrontLabelOverrides,
          categoryLayout: stores.categoryLayout,
          telegramDefaultZoneId: stores.telegramDefaultZoneId,
          telegramStorefrontMode: stores.telegramStorefrontMode,
          defaultLocale: stores.defaultLocale,
          currency: stores.currency,
          coverMediaId: stores.coverMediaId,
          settingsRevision: stores.settingsRevision,
        })
        .from(stores)
        .where(eq(stores.id, access.storeId))
        .limit(1);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    const [current] = await tx
      .select({ coverMediaId: stores.coverMediaId, settingsRevision: stores.settingsRevision })
      .from(stores)
      .where(eq(stores.id, access.storeId))
      .for("update")
      .limit(1);
    if (!current) throw new AppError("not_found", 404);
    if (current.settingsRevision !== expectedRevision) {
      throw new AppError("stale_revision", 409);
    }

    if (telegramDefaultZoneId) {
      const [zone] = await tx.select({ id: storeShippingZones.id }).from(storeShippingZones)
        .where(and(
          eq(storeShippingZones.id, telegramDefaultZoneId),
          eq(storeShippingZones.storeId, access.storeId),
          eq(storeShippingZones.enabled, true),
          eq(storeShippingZones.flatRate, false),
        )).for("share").limit(1);
      if (!zone) throw new AppError("invalid_input", 400, { field: "telegramDefaultZoneId" });
    }

    let selectedZoneId = telegramDefaultZoneId;
    if (flatFee !== undefined) {
      const fees = {
        nameAr: flatFee === 0 ? "شحن مجاني" : "شحن بسعر موحّد",
        nameEn: flatFee === 0 ? "Free shipping" : "Flat-rate shipping",
        feeMinor: flatFee,
        enabled: true,
        updatedAt: now,
      };
      const [zone] = await tx.insert(storeShippingZones)
        .values({ storeId: access.storeId, flatRate: true, ...fees })
        .onConflictDoUpdate({
          target: storeShippingZones.storeId,
          targetWhere: sql`${storeShippingZones.flatRate}`,
          set: fees,
        })
        .returning({ id: storeShippingZones.id });
      selectedZoneId = zone.id;
    } else if (telegramDefaultZoneId !== undefined) {
      await tx.update(storeShippingZones).set({ enabled: false, updatedAt: now }).where(and(
        eq(storeShippingZones.storeId, access.storeId),
        eq(storeShippingZones.flatRate, true),
        eq(storeShippingZones.enabled, true),
      ));
    }

    let coverMediaId = current.coverMediaId;
    if (cover.kind === "set") {
      await attachStoreCover(tx, { storeId: access.storeId, mediaId: cover.mediaId, now });
      if (current.coverMediaId && current.coverMediaId !== cover.mediaId) {
        await detachStoreCover(tx, { storeId: access.storeId, mediaId: current.coverMediaId });
      }
      coverMediaId = cover.mediaId;
    } else if (cover.kind === "clear") {
      if (current.coverMediaId) {
        await detachStoreCover(tx, { storeId: access.storeId, mediaId: current.coverMediaId });
      }
      coverMediaId = null;
    }

    const [updated] = await tx
      .update(stores)
      .set({
        nameAr,
        nameEn,
        greetingAr,
        greetingEn,
        supportPhone,
        inquiryRecipient,
        storefrontOrder,
        storefrontLabelOverrides,
        categoryLayout,
        telegramDefaultZoneId: selectedZoneId,
        telegramStorefrontMode,
        hiddenStorefrontEntries: entries === undefined ? undefined : [...new Set(entries)],
        defaultLocale,
        currency,
        coverMediaId,
        settingsRevision: current.settingsRevision + 1,
        updatedAt: now,
      })
      .where(eq(stores.id, access.storeId))
      .returning({
        id: stores.id,
        nameAr: stores.nameAr,
        nameEn: stores.nameEn,
        greetingAr: stores.greetingAr,
        greetingEn: stores.greetingEn,
        supportPhone: stores.supportPhone,
        inquiryRecipient: stores.inquiryRecipient,
        hiddenStorefrontEntries: stores.hiddenStorefrontEntries,
        storefrontOrder: stores.storefrontOrder,
        storefrontLabelOverrides: stores.storefrontLabelOverrides,
        categoryLayout: stores.categoryLayout,
        telegramDefaultZoneId: stores.telegramDefaultZoneId,
        telegramStorefrontMode: stores.telegramStorefrontMode,
        defaultLocale: stores.defaultLocale,
        currency: stores.currency,
        coverMediaId: stores.coverMediaId,
        settingsRevision: stores.settingsRevision,
      });

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { storeId: updated.id, settingsRevision: updated.settingsRevision },
      now,
    );

    return { ...updated, replayed: false };
  });
}
