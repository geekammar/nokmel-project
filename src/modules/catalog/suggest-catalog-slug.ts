import { randomUUID } from "node:crypto";

export function suggestCatalogSlug(name: string, addSuffix: boolean, fallback: "product" | "category") {
  const base = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const usable = base.length >= 2;
  if (usable && !addSuffix) return base.slice(0, 64).replace(/-+$/g, "");
  const prefix = usable ? base.slice(0, 29).replace(/-+$/g, "") : fallback;
  return `${prefix}-${randomUUID().replaceAll("-", "")}`;
}
