import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { salesProcessCopy } from "@/i18n/sales-process";
import { AppError } from "@/modules/identity";
import { getSalesProcessSettings } from "@/modules/stores";
import { SalesProcessForm } from "@/ui/sales-process-form";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantSalesProcessSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/fulfillment">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings/fulfillment`);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  try {
    settings = await getSalesProcessSettings(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const sales = salesProcessCopy[locale];
  const readOnly = settings.storeStatus === "suspended";

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/settings`}>
            {copy.common.back}
          </Link>
        </p>
        <h1>{dashboard.pages.salesProcess.title}</h1>
        <p className="muted">{dashboard.pages.salesProcess.description}</p>
      </div>
      <SalesProcessForm
        locale={locale}
        storeId={storeId}
        settings={settings}
        csrf={csrf}
        copy={sales}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
