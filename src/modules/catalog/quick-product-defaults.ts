import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { categories } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError } from "../identity";

/** Called under the store row lock. Never reactivate or rename a disabled category. */
export async function resolveProductCategory(tx: Transaction, storeId: string, chosen: string | null) {
  if (chosen !== null) {
    const [category] = await tx.select({ id: categories.id }).from(categories)
      .where(and(eq(categories.storeId, storeId), eq(categories.id, chosen))).limit(1);
    if (!category) throw new AppError("invalid_input", 400, { field: "categoryId" });
    return category.id;
  }
  const [existing] = await tx.select({ id: categories.id }).from(categories)
    .where(and(eq(categories.storeId, storeId), eq(categories.enabled, true)))
    .orderBy(desc(sql`${categories.slug} = 'general'`), asc(categories.createdAt), asc(categories.id)).limit(1);
  if (existing) return existing.id;
  for (let attempt = 0; attempt < 3; attempt++) {
    const slug = attempt === 0 ? "general" : `general-${randomUUID()}`;
    const [category] = await tx.insert(categories).values({
      storeId, slug, nameAr: "عام", nameEn: "General",
    }).onConflictDoNothing({ target: [categories.storeId, categories.slug] }).returning({ id: categories.id });
    if (category) return category.id;
  }
  throw new AppError("conflict", 409);
}

export function suggestProductSlug(name: string, addSuffix: boolean) {
  const base = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const usable = base.length >= 2;
  if (usable && !addSuffix) return base.slice(0, 64).replace(/-+$/g, "");
  const prefix = usable ? base.slice(0, 29).replace(/-+$/g, "") : "product";
  return `${prefix}-${randomUUID().replaceAll("-", "")}`;
}
