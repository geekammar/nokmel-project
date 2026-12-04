import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { getMerchantProduct, listCategories } from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import { mediaUploadsEnabled } from "@/modules/media";
import { ProductEditForm } from "@/ui/product-edit-form";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function ProductEditPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/products/[productId]">) {
  const { locale, storeId, productId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(
    locale,
    `/${locale}/app/stores/${storeId}/products/${productId}`,
  );
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let product;
  let access;
  let categories;
  try {
    const result = await getMerchantProduct(db, principal, storeId, productId);
    product = result.product;
    access = result.access;
    categories = await listCategories(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];

  return (
    <div className="workspace-main">
      <div className="section-heading store-heading">
        <Link className="text-link" href={`/${locale}/app/stores/${storeId}/products`}>
          {copy.common.back}
        </Link>
        <h1>{locale === "ar" ? product.nameAr : product.nameEn}</h1>
        <p className="muted" dir="ltr">/{product.slug}</p>
      </div>
      <ProductEditForm
        key={product.id}
        mediaAvailable={mediaUploadsEnabled()}
        storeId={storeId}
        locale={locale}
        product={product}
        categories={categories}
        csrf={csrf}
        copy={copy.product}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={access.storeStatus === "suspended"}
      />
    </div>
  );
}
