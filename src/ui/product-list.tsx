import Link from "next/link";
import { formatMoneyMinor } from "./money";
import { ProductStatusBadge } from "./product-status";
import type { CatalogCopy } from "@/i18n/catalog";

type Product = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  status: "draft" | "published" | "archived";
  categoryNameAr: string;
  categoryNameEn: string;
  priceMinor: number;
  onHand: number;
  imageMediaId: string | null;
};

export function ProductList({
  locale,
  storeId,
  products,
  copy,
  labels,
}: {
  locale: "ar" | "en";
  storeId: string;
  products: Product[];
  copy: CatalogCopy["products"];
  labels: CatalogCopy["labels"];
}) {
  if (products.length === 0) return <p className="muted">{copy.empty}</p>;
  return (
    <ul className="product-list">
      {products.map((product) => (
        <li key={product.id} className="product-list-item">
          {product.imageMediaId ? (
            <img className="product-thumb" src={`/api/media/${product.imageMediaId}`} alt="" />
          ) : (
            <span className="product-thumb product-thumb-empty" aria-hidden="true" />
          )}
          <div className="product-list-body">
            <Link
              className="entity-title"
              href={`/${locale}/app/stores/${storeId}/products/${product.id}`}
            >
              {locale === "ar" ? product.nameAr : product.nameEn}
            </Link>
            <span className="muted">
              {locale === "ar" ? product.categoryNameAr : product.categoryNameEn} ·{" "}
              {formatMoneyMinor(product.priceMinor, locale, "EGP")} · {copy.stock}: {product.onHand}
            </span>
            <span className="muted" dir="ltr">/{product.slug}</span>
          </div>
          <ProductStatusBadge status={product.status} labels={labels} />
        </li>
      ))}
    </ul>
  );
}
