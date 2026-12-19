import { sql } from "drizzle-orm";
import { products } from "@/db/schema";

// A read projection, not a translation and not a write back to either legacy slot.
// The original wins per field; unresolved historical records keep their real translations.
export const productContentRead = {
  name: products.name,
  description: products.description,
  nameLocale: products.nameLocale,
  descriptionLocale: products.descriptionLocale,
  nameAr: sql<string>`coalesce(${products.name}, ${products.nameAr}, '')`,
  nameEn: sql<string>`coalesce(${products.name}, ${products.nameEn}, '')`,
  descriptionAr: sql<string>`coalesce(${products.description}, ${products.descriptionAr}, '')`,
  descriptionEn: sql<string>`coalesce(${products.description}, ${products.descriptionEn}, '')`,
};
