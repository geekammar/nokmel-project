import Link from "next/link";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { catalogListLocation, type CatalogListContext } from "@/shared/catalog-list-location";
import { localizedCategoryName } from "@/shared/category-name";
import { formatMoneyMinor } from "@/ui/money";
import {
  MerchantButton,
  MerchantCard,
  MerchantEmptyState,
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
  MerchantStatusBadge,
} from "../index";
import {
  productAvailabilityMeta,
  productAvailabilityOf,
  productPublishStatusMeta,
  type ProductPublishStatus,
} from "./product-status-meta";
import styles from "./catalog.module.css";

export type CatalogProductListItem = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  nameLocale: "ar" | "en" | null;
  status: ProductPublishStatus;
  categoryNameAr: string;
  categoryNameEn: string;
  categoryEnabled: boolean;
  saleEnabled: boolean;
  priceMinor: number;
  onHand: number;
  imageMediaId: string | null;
};

export function ProductListView({
  locale,
  productsHref,
  createHref,
  categoriesHref,
  categoriesLabel,
  nextLabel,
  listContext,
  products,
  nextCursor,
  copy,
  v2Copy,
  labels,
  currency,
  trackingEnabled,
  readOnly,
  suspended,
}: {
  locale: "ar" | "en";
  productsHref: string;
  createHref: string;
  categoriesHref: string;
  categoriesLabel: string;
  nextLabel: string;
  listContext: CatalogListContext;
  products: CatalogProductListItem[];
  nextCursor: string | null;
  copy: CatalogCopy["products"];
  v2Copy: MerchantV2CatalogCopy;
  labels: CatalogCopy["labels"];
  currency: "EGP";
  trackingEnabled: boolean;
  readOnly: boolean;
  suspended: boolean;
}) {
  const { search, status: productStatus } = listContext;
  const filtered = Boolean(search || productStatus);

  const filterChips: Array<{ value: ProductPublishStatus | undefined; label: string }> = [
    { value: undefined, label: copy.catalogSearch.all },
    { value: "published", label: labels.productStatus.published },
    { value: "draft", label: labels.productStatus.draft },
    { value: "archived", label: labels.productStatus.archived },
  ];

  const isEmptyCatalog = !filtered && products.length === 0;
  const isEmptyFiltered = filtered && products.length === 0;

  return (
    <div
      className={styles.stack}
      data-merchant-v2={isEmptyCatalog || isEmptyFiltered ? "m18-empty-catalog" : "m17-products-list"}
    >
      {suspended ? (
        <MerchantNotice tone="error" icon="lock">
          {v2Copy.suspendedNotice}
        </MerchantNotice>
      ) : readOnly ? (
        <MerchantNotice tone="warning" icon="lock">
          {v2Copy.readOnlyNotice}
        </MerchantNotice>
      ) : null}

      <div className={readOnly ? styles.m17ActionsSingle : styles.m17Actions}>
        {readOnly ? null : (
          <MerchantLinkButton href={createHref} variant="primary" data-merchant-v2="add-product-cta">
            <MerchantIcon name="add" size={18} />
            <span>{copy.createTitle}</span>
          </MerchantLinkButton>
        )}
        <MerchantLinkButton href={categoriesHref} variant="secondary">
          <MerchantIcon name="folder" size={18} />
          <span>{categoriesLabel}</span>
        </MerchantLinkButton>
      </div>

      {/* Quick status chips (M17) */}
      <nav aria-label={v2Copy.filterLabel} className={styles.chipBar}>
        {filterChips.map((chip) => {
          const active = productStatus === chip.value;
          const href = catalogListLocation(productsHref, {
            search,
            status: chip.value,
          });
          return (
            <Link
              key={chip.value ?? "all"}
              href={href}
              aria-current={active ? "true" : undefined}
              className={[styles.chip, active ? styles.chipActive : ""].filter(Boolean).join(" ")}
            >
              {chip.label}
            </Link>
          );
        })}
      </nav>

      {/* Search & status form (M17) preserving existing GET contract */}
      <MerchantCard>
        <form
          className={styles.searchForm}
          key={JSON.stringify([search, productStatus ?? ""])}
          action={productsHref}
          method="get"
          role="search"
          aria-label={copy.catalogSearch.label}
        >
          <div className={styles.searchRow}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="catalog-product-search">
                {copy.catalogSearch.label}
              </label>
              <input
                id="catalog-product-search"
                className={styles.fieldControl}
                type="search"
                name="q"
                dir="auto"
                maxLength={80}
                defaultValue={search}
              />
            </div>
          </div>
          <div className={styles.filterRow}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="catalog-product-status">
                {copy.catalogSearch.status}
              </label>
              <select
                id="catalog-product-status"
                className={styles.fieldControl}
                name="status"
                defaultValue={productStatus ?? ""}
              >
                <option value="">{copy.catalogSearch.all}</option>
                <option value="draft">{labels.productStatus.draft}</option>
                <option value="published">{labels.productStatus.published}</option>
                <option value="archived">{labels.productStatus.archived}</option>
              </select>
            </div>
            <MerchantButton type="submit" variant="secondary">
              <MerchantIcon name="search" size={18} />
              <span>{copy.catalogSearch.apply}</span>
            </MerchantButton>
          </div>
          {filtered ? (
            <Link className={styles.textLink} href={productsHref}>
              {copy.catalogSearch.reset}
            </Link>
          ) : null}
        </form>
      </MerchantCard>

      {/* M18: Distinct Empty Catalog vs Empty Search/Filter */}
      {isEmptyCatalog ? (
        <MerchantEmptyState
          icon="products"
          title={v2Copy.emptyCatalogTitle}
          description={v2Copy.emptyCatalogBody}
          actions={
            readOnly ? undefined : (
              <MerchantLinkButton href={createHref} variant="primary">
                <MerchantIcon name="add" size={18} />
                <span>{v2Copy.emptyCatalogCta}</span>
              </MerchantLinkButton>
            )
          }
        />
      ) : isEmptyFiltered ? (
        <MerchantEmptyState
          icon="search"
          title={v2Copy.emptySearchTitle}
          description={copy.catalogSearch.empty}
          actions={
            <MerchantLinkButton href={productsHref} variant="secondary">
              <MerchantIcon name="refresh" size={18} />
              <span>{v2Copy.clearFilters}</span>
            </MerchantLinkButton>
          }
        />
      ) : (
        <ul className={`${styles.productList} product-list`}>
          {products.map((product) => {
            const name = locale === "ar" ? product.nameAr : product.nameEn;
            const category = localizedCategoryName(
              product.categoryNameAr,
              product.categoryNameEn,
              locale,
            );
            const publishMeta = productPublishStatusMeta(product.status);
            // listMerchantProducts does not return active reservations; never
            // assert live order readiness from total onHand alone.
            const availability = productAvailabilityOf(
              { ...product, availableQuantity: null, reservedQuantity: null },
              trackingEnabled,
            );
            const availabilityMeta = productAvailabilityMeta(availability);
            const availabilityLabel =
              availability === "listed"
                ? v2Copy.listedForSaleHint
                : availability === "fullyReserved"
                  ? v2Copy.preview.fullyReserved
                  : copy.availability[availability];
            return (
              <li
                key={product.id}
                className={`${styles.productItem} product-list-item`}
                data-merchant-v2-row={`product-${product.id}`}
              >
                {product.imageMediaId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className={styles.thumb}
                    src={`/api/media/${product.imageMediaId}`}
                    alt=""
                    width={56}
                    height={56}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span className={styles.thumbPlaceholder} role="img" aria-label={copy.noImage}>
                    <MerchantIcon name="image" size={22} />
                  </span>
                )}

                <div className={styles.productMain}>
                  <Link
                    className={styles.productName}
                    href={catalogListLocation(`${productsHref}/${product.id}`, listContext)}
                  >
                    <span className="visually-hidden">{copy.openProduct}: </span>
                    <bdi lang={product.nameLocale ?? undefined} dir="auto">
                      {name}
                    </bdi>
                  </Link>
                  <p className={styles.productMeta}>
                    <bdi dir="auto">{category}</bdi>
                    <span aria-hidden="true">·</span>
                    <bdi className={styles.price} dir="auto">
                      {formatMoneyMinor(product.priceMinor, locale, currency)}
                    </bdi>
                  </p>
                  <div className={styles.facts}>
                    <MerchantStatusBadge
                      tone={publishMeta.tone}
                      icon={publishMeta.icon}
                      className={`badge-${product.status}`}
                    >
                      {labels.productStatus[product.status]}
                    </MerchantStatusBadge>
                    <MerchantStatusBadge tone={availabilityMeta.tone} icon={availabilityMeta.icon}>
                      <span className="visually-hidden">{copy.availability.label}: </span>
                      {availabilityLabel}
                    </MerchantStatusBadge>
                    {trackingEnabled ? (
                      <span className={styles.stockText}>
                        {v2Copy.totalOnHandLabel}: {product.onHand}
                      </span>
                    ) : (
                      <span className={styles.stockMuted}>{copy.stockNotTracked}</span>
                    )}
                  </div>
                </div>

                <span className={styles.trailingIcon} aria-hidden="true">
                  <MerchantIcon name="edit" size={18} />
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor ? (
        <div className={styles.paginationRow}>
          <MerchantLinkButton
            href={catalogListLocation(productsHref, { ...listContext, cursor: nextCursor })}
            variant="secondary"
            rel="next"
          >
            <span>{nextLabel}</span>
            <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={18} />
          </MerchantLinkButton>
        </div>
      ) : null}
    </div>
  );
}
