import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { stores, storeShippingZones } from "@/db/schema";
import type { StorefrontLabelOverridesByLocale } from "@/shared/storefront-labels";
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
  storefrontLabelOverrides: StorefrontLabelOverridesByLocale;
  categoryLayout: "grouped" | "expanded";
  telegramDefaultZoneId: string | null;
  telegramStorefrontMode: "classic" | "smart";
  telegramFlatFeeMinor: number | null;
  fulfillmentMethod: "delivery" | "pickup";
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: "required" | "optional" | "hidden";
  pickupCustomerPhoneRequirement: "required" | "optional" | "hidden";
  deliveryCustomerNameRequirement: "required" | "optional" | "hidden";
  otherAreaShippingFeeMinor: number | null;
  quantitySelectionEnabled: boolean;
  defaultLocale: "ar" | "en";
  currency: "EGP";
  coverMediaId: string | null;
  settingsRevision: number;
  cashOnDeliveryEnabled: boolean;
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
      storefrontLabelOverrides: stores.storefrontLabelOverrides,
      categoryLayout: stores.categoryLayout,
      telegramDefaultZoneId: stores.telegramDefaultZoneId,
      telegramStorefrontMode: stores.telegramStorefrontMode,
      telegramFlatFeeMinor: storeShippingZones.feeMinor,
      fulfillmentMethod: stores.fulfillmentMethod,
      pickupInstructionsAr: stores.pickupInstructionsAr,
      pickupInstructionsEn: stores.pickupInstructionsEn,
      pickupCustomerNameRequirement: stores.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: stores.pickupCustomerPhoneRequirement,
      deliveryCustomerNameRequirement: stores.deliveryCustomerNameRequirement,
      otherAreaShippingFeeMinor: stores.otherAreaShippingFeeMinor,
      quantitySelectionEnabled: stores.quantitySelectionEnabled,
      defaultLocale: stores.defaultLocale,
      currency: stores.currency,
      coverMediaId: stores.coverMediaId,
      settingsRevision: stores.settingsRevision,
      cashOnDeliveryEnabled: stores.cashOnDeliveryEnabled,
      status: stores.status,
      updatedAt: stores.updatedAt,
    })
    .from(stores)
    .leftJoin(storeShippingZones, and(
      eq(storeShippingZones.id, stores.telegramDefaultZoneId),
      eq(storeShippingZones.storeId, stores.id),
      eq(storeShippingZones.flatRate, true),
    ))
    .where(eq(stores.id, storeId))
    .limit(1);
  if (!row) throw new AppError("not_found", 404);
  return { settings: row, access };
}
