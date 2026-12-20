import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { listCategories } from "@/modules/catalog";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { isMerchantWriter } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { CategoryManager } from "@/ui/category-manager";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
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
  const identity = identityCopy[locale];
  const readOnly = storeStatus === "suspended" || viewer;

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <Link
          className="text-link workspace-back"
          href={fromProduct ? draftHref : catalogListLocation(productsHref, listContext)}
        >
          {fromProduct ? copy.categories.backToProductDraft : copy.categories.backToProducts}
        </Link>
        <h1 id="categories-title">{copy.categories.title}</h1>
        <p className="muted">{copy.categories.description}</p>
      </div>
      {fromProduct ? (
        <div className="next-step-callout" role="note">
          <span className="next-step-kicker">{copy.products.nextStepTitle}</span>
          <strong>{copy.categories.fromProductTitle}</strong>
          <p className="muted">{copy.categories.fromProductHint}</p>
          <p>
            <Link className="button" href={draftHref}>
              {copy.categories.backToProductDraft}
            </Link>
          </p>
        </div>
      ) : null}
      <CategoryManager
        storeId={storeId}
        categories={categories}
        csrf={csrf}
        copy={copy.categories}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
