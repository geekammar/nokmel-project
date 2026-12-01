import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { listCategories } from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { CategoryManager } from "@/ui/category-manager";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantCategoriesPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/products/categories">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let storeStatus: "draft" | "active" | "suspended";
  let categories;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeStatus = settings.access.storeStatus;
    categories = await listCategories(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const readOnly = storeStatus === "suspended";

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}/products`}>
            {copy.common.back}
          </Link>
        </p>
        <h1>{copy.categories.title}</h1>
        <p className="muted">{copy.categories.description}</p>
      </div>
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
