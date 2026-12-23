import { localizedCategoryName } from "@/shared/category-name";
import Link from "next/link";
import type { CatalogCopy } from "@/i18n/catalog";
import { formatMoneyMinor } from "./money";
import styles from "./product-list.module.css";
import { ProductStatusBadge } from "./product-status";

type Product = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  nameLocale: "ar" | "en" | null;
  status: "draft" | "published" | "archived";
  categoryNameAr: string;
  categoryNameEn: string;
  categoryEnabled: boolean;
  saleEnabled: boolean;
  priceMinor: number;
  onHand: number;
  imageMediaId: string | null;
};

type Availability =
  | "available"
  | "notPublished"
  | "notForSale"
  | "categoryDisabled"
  | "outOfStock"
  | "archived";

function availabilityOf(product: Product, trackingEnabled: boolean): Availability {
  if (product.status === "archived") return "archived";
  if (product.status === "draft") return "notPublished";
  if (!product.categoryEnabled) return "categoryDisabled";
  if (!product.saleEnabled) return "notForSale";
  if (trackingEnabled && product.onHand <= 0) return "outOfStock";
  return "available";
}

function availabilityTone(availability: Availability): string {
  switch (availability) {
    case "available":
      return "success";
    case "notForSale":
    case "outOfStock":
      return "error";
    case "categoryDisabled":
      return "warning";
    case "notPublished":
      return "info";
    default:
      return "neutral";
  }
}

function ImagePlaceholder({ label }: { label: string }) {
  return (
    <span
      className={styles.placeholder}
      role="img"
      aria-label={label}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
        <circle cx="9" cy="9.5" r="1.4" />
        <path d="m5.5 17 4.4-4.3 3.3 3.2 2-2 3.3 3.1" />
      </svg>
    </span>
  );
}

export function ProductList({
  locale,
  productHref,
  products,
  copy,
  labels,
  currency,
  trackingEnabled,
}: {
  locale: "ar" | "en";
  productHref: (productId: string) => string;
  products: Product[];
  copy: CatalogCopy["products"];
  labels: CatalogCopy["labels"];
  currency: "EGP";
  trackingEnabled: boolean;
}) {
  if (products.length === 0) return <p className={`muted ${styles.empty}`}>{copy.empty}</p>;

  return (
    <ul className={`${styles.list} product-list`}>
      {products.map((product) => {
        const name = locale === "ar" ? product.nameAr : product.nameEn;
        const category = localizedCategoryName(product.categoryNameAr, product.categoryNameEn, locale);
        const availability = availabilityOf(product, trackingEnabled);
        return (
          <li key={product.id} className={`${styles.item} product-list-item`}>
            {product.imageMediaId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                className={styles.thumb}
                src={`/api/media/${product.imageMediaId}`}
                alt=""
                width={52}
                height={52}
                loading="lazy"
                decoding="async"
              />
            ) : (
              <ImagePlaceholder label={copy.noImage} />
            )}
            <div className={styles.main}>
              <Link
                className={styles.name}
                href={productHref(product.id)}
              >
                <span className="visually-hidden">{copy.openProduct}: </span>
                <bdi lang={product.nameLocale ?? undefined} dir="auto">{name}</bdi>
              </Link>
              <p className={styles.meta}>
                <bdi dir="auto">{category}</bdi>
                <span aria-hidden="true">·</span>
                <bdi className={styles.price} dir="auto">
                  {formatMoneyMinor(product.priceMinor, locale, currency)}
                </bdi>
              </p>
              <div className={styles.facts}>
                <ProductStatusBadge status={product.status} labels={labels} />
                <span className={`badge badge-tone-${availabilityTone(availability)}`}>
                  <span className="visually-hidden">{copy.availability.label}: </span>
                  {copy.availability[availability]}
                </span>
                {trackingEnabled ? (
                  <span className={styles.quantity}>
                    {copy.quantityOnHand}: {product.onHand}
                  </span>
                ) : (
                  <span className={styles.quantityMuted}>{copy.stockNotTracked}</span>
                )}
              </div>
            </div>
            <svg className={styles.editIcon} width="18" height="18" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
              strokeLinejoin="round" aria-hidden="true">
              <path d="m14.5 5.5 4 4M4 20l4.5-1 12-12a2.83 2.83 0 0 0-4-4l-12 12L4 20Z" />
            </svg>
          </li>
        );
      })}
    </ul>
  );
}
