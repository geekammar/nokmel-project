import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { allowedCodStageTarget } from "@/http/staging-cod-target";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { FounderCodOperator } from "@/ui/founder-cod-operator";
import { pageCsrfToken, requireAdminPage } from "../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function FounderCodPage({ params }: PageProps<"/[locale]/admin/stores/[storeId]/cod-operator">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale) || !allowedCodStageTarget(storeId, await headers())) notFound();
  const storePage = `/${locale}/admin/stores/${storeId}`;
  await requireAdminPage(locale, storePage);
  const csrf = await pageCsrfToken(locale, true);
  return <main className="panel">
    <Link href={storePage}>{locale === "ar" ? "العودة إلى المتجر" : "Return to store"}</Link>
    <h1>{locale === "ar" ? "اعتماد إذن COD على Staging" : "Approve a Staging COD operation"}</h1>
    <FounderCodOperator storeId={storeId} locale={locale} csrf={csrf} errors={identityCopy[locale].errors}/>
  </main>;
}
