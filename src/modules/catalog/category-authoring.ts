import { createHash } from "node:crypto";
import { AppError } from "../identity";
import { assertCatalogName } from "./validation";

export function optionalCategoryName(value: unknown, field: "nameAr" | "nameEn") {
  if (value === undefined) return undefined;
  if (typeof value === "string" && value.trim() === "") return "";
  return assertCatalogName(value, field);
}

export function requireCategoryName(nameAr: string, nameEn: string) {
  if (!nameAr && !nameEn) throw new AppError("invalid_input", 400, { field: "name" });
}


export function categoryCommandFingerprint(components: unknown[]) {
  return createHash("sha256").update(JSON.stringify(components)).digest("hex");
}

export function assertCategoryReplay(
  existing: Record<string, unknown>,
  fingerprint: string,
  categoryId?: string,
) {
  if ((existing.fingerprint !== undefined && existing.fingerprint !== fingerprint) ||
      (categoryId !== undefined && existing.categoryId !== categoryId)) throw new AppError("conflict", 409);
}
