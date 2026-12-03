import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { stores } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type MerchantAccess,
  type Principal,
} from "../identity";

export type StoreSettings = {
  id: string;
  name: string;
  nameAr: string;
  nameEn: string;
  greetingAr: string;
  greetingEn: string;
  supportPhone: string;
  inquiryRecipient: "storefront" | "notification";
  hiddenStorefrontEntries: string[];
  storefrontOrder: string[];
  categoryLayout: "grouped" | "expanded";
  telegramDefaultZoneId: string | null;
  defaultLocale: "ar" | "en";
  currency: "EGP";
  coverMediaId: string | null;
  settingsRevision: number;
  status: "draft" | "active" | "suspended";
  updatedAt: Date;
};

export async function getStoreSettings(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<{ settings: StoreSettings; access: MerchantAccess }> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const [row] = await db
    .select({
      id: stores.id,
      name: stores.name,
      nameAr: stores.nameAr,
      nameEn: stores.nameEn,
      greetingAr: stores.greetingAr,
      greetingEn: stores.greetingEn,
      supportPhone: stores.supportPhone,
      inquiryRecipient: stores.inquiryRecipient,
      hiddenStorefrontEntries: stores.hiddenStorefrontEntries,
      storefrontOrder: stores.storefrontOrder,
      categoryLayout: stores.categoryLayout,
      telegramDefaultZoneId: stores.telegramDefaultZoneId,
      defaultLocale: stores.defaultLocale,
      currency: stores.currency,
      coverMediaId: stores.coverMediaId,
      settingsRevision: stores.settingsRevision,
      status: stores.status,
      updatedAt: stores.updatedAt,
    })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);
  if (!row) throw new AppError("not_found", 404);
  return { settings: row, access };
}
