import { eq } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { stores } from "@/db/schema";
import type { StorefrontLabelOverridesByLocale } from "@/shared/storefront-labels";
import { AppError, assertUuid } from "../identity";

export type PublicStorefront = {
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
  fulfillmentMethod: "delivery" | "pickup";
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: "required" | "optional" | "hidden";
  pickupCustomerPhoneRequirement: "required" | "optional" | "hidden";
  deliveryCustomerNameRequirement: "required" | "optional" | "hidden";
  otherAreaShippingFeeMinor: number | null;
  quantitySelectionEnabled: boolean;
  inventoryTrackingEnabled: boolean;
  defaultLocale: "ar" | "en";
  currency: "EGP";
  coverMediaId: string | null;
  status: "draft" | "active" | "suspended";
};

export async function getPublicStorefront(
  db: Executor,
  storeIdValue: unknown,
): Promise<PublicStorefront> {
  const storeId = assertUuid(storeIdValue, "storeId");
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
      fulfillmentMethod: stores.fulfillmentMethod,
      pickupInstructionsAr: stores.pickupInstructionsAr,
      pickupInstructionsEn: stores.pickupInstructionsEn,
      pickupCustomerNameRequirement: stores.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: stores.pickupCustomerPhoneRequirement,
      deliveryCustomerNameRequirement: stores.deliveryCustomerNameRequirement,
      otherAreaShippingFeeMinor: stores.otherAreaShippingFeeMinor,
      quantitySelectionEnabled: stores.quantitySelectionEnabled,
      inventoryTrackingEnabled: stores.inventoryTrackingEnabled,
      defaultLocale: stores.defaultLocale,
      currency: stores.currency,
      coverMediaId: stores.coverMediaId,
      status: stores.status,
    })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);
  if (!row) throw new AppError("not_found", 404);
  return row;
}
