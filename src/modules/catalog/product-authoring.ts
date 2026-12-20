import { createHash } from "node:crypto";
import { AppError } from "../identity";
import { assertCatalogName, assertProductDescription } from "./validation";

type Locale = "ar" | "en";
type MutableContent = {
  name?: string; nameLocale?: Locale; description?: string | null; descriptionLocale?: Locale | null;
  nameAr?: string; nameEn?: string; descriptionAr?: string; descriptionEn?: string;
};
export type ProductContentInput = {
  name?: unknown; nameLocale?: unknown; description?: unknown; descriptionLocale?: unknown;
  nameAr?: unknown; nameEn?: unknown; descriptionAr?: unknown; descriptionEn?: unknown;
};

function locale(value: unknown, field: string): Locale {
  if (value !== "ar" && value !== "en") throw new AppError("invalid_input", 400, { field });
  return value;
}

/** A locale is a property of authored content, not of this request's dashboard. */
export function parseProductContent(input: ProductContentInput, mode: "create" | "update") {
  const legacy = [input.nameAr, input.nameEn, input.descriptionAr, input.descriptionEn].some(v => v !== undefined);
  // Old write callers can spread the expanded read view over an unchanged
  // bilingual product. Its nullable canonical columns are not authored fields.
  const canonical = [input.name, input.nameLocale, input.description, input.descriptionLocale]
    .some(v => v !== undefined && v !== null);
  if (legacy && canonical) throw new AppError("invalid_input", 400, { field: "name" });
  const values: MutableContent = {};
  if (legacy) {
    values.nameAr = assertCatalogName(input.nameAr, "nameAr");
    values.nameEn = assertCatalogName(input.nameEn, "nameEn");
    values.descriptionAr = assertProductDescription(input.descriptionAr, "descriptionAr");
    values.descriptionEn = assertProductDescription(input.descriptionEn, "descriptionEn");
    return { values, legacy };
  }
  if (mode === "create" || input.name !== undefined || input.nameLocale !== undefined) {
    values.name = assertCatalogName(input.name, "name");
    values.nameLocale = locale(input.nameLocale, "nameLocale");
  }
  if (input.description !== undefined || input.descriptionLocale !== undefined) {
    if (typeof input.description !== "string") throw new AppError("invalid_input", 400, { field: "description" });
    const text = assertProductDescription(input.description, "description");
    values.description = text || null;
    values.descriptionLocale = text ? locale(input.descriptionLocale, "descriptionLocale") : null;
  }
  return { values, legacy };
}

export function productCommandFingerprint(fields: unknown[]) {
  // Normalized and ordered by the command; never store the original product payload in the operations table.
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

export function verifyProductReplay(existing: Record<string, unknown>, fingerprint: string, productId?: string) {
  if ((existing.fingerprint !== undefined && existing.fingerprint !== fingerprint) ||
      (productId !== undefined && existing.productId !== productId)) throw new AppError("conflict", 409);
}
