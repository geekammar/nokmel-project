import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { merchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { listCategories } from "@/modules/catalog";
import { isMerchantWriter } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import {
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
  MerchantPageHeading,
} from "@/ui/merchant-v2";
import { CategoryManagerView } from "@/ui/merchant-v2/catalog";
import catalogStyles from "@/ui/merchant-v2/catalog/catalog.module.css";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { catalogListLocation, parseCatalogListContext } from "../navigation";

export const dynamic = "force-dynamic";

export default async function MerchantCategoriesPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/products/categories">) {
  const { locale, storeId } = await params;
  const query = await searchParams;
  let fromProduct = query.from === "product";
  if (!isLocale(locale)) notFound();
  const productsHref = `/${locale}/app/stores/${storeId}/products`;
  const categoriesHref = `${productsHref}/categories`;
  const listContext = parseCatalogListContext(query);
  const draftHref = catalogListLocation(productsHref, listContext, "create");
  const principal = await requireUserPage(
    locale,
    catalogListLocation(categoriesHref, listContext, fromProduct ? "draft-categories" : undefined),
  );
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let viewer: boolean;
  let storeStatus: "draft" | "active" | "suspended";
  let categories;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeStatus = settings.access.storeStatus;
    viewer = !isMerchantWriter(settings.access.role);
    if (viewer) fromProduct = false;
    categories = await listCategories(db, principal, storeId);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const v2Copy = merchantV2CatalogCopy[locale];
  const identity = identityCopy[locale];
  const readOnly = storeStatus === "suspended" || viewer;

  return (
    <div className={catalogStyles.stack}>
      <Link
        className={`${catalogStyles.backLink} workspace-back`}
        href={fromProduct ? draftHref : catalogListLocation(productsHref, listContext)}
      >
        <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
        <span>
          {fromProduct ? copy.categories.backToProductDraft : copy.categories.backToProducts}
        </span>
      </Link>

      <MerchantPageHeading
        title={copy.categories.title}
        description={copy.categories.description}
      />

      {fromProduct ? (
        <MerchantNotice tone="info" icon="info" title={copy.categories.fromProductTitle}>
          <div className={catalogStyles.compactStack}>
            <span>{copy.categories.fromProductHint}</span>
            <div className={catalogStyles.headingActions}>
              <MerchantLinkButton href={draftHref} variant="primary" compact>
                {copy.categories.backToProductDraft}
              </MerchantLinkButton>
            </div>
          </div>
        </MerchantNotice>
      ) : null}

      <CategoryManagerView
        storeId={storeId}
        categories={categories}
        csrf={csrf}
        copy={copy.categories}
        v2Copy={v2Copy}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
