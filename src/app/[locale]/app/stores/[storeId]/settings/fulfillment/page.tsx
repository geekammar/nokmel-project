import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { salesProcessCopy } from "@/i18n/sales-process";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { AppError } from "@/modules/identity";
import { getSalesProcessSettings } from "@/modules/stores";
import { SalesProcessForm } from "@/ui/sales-process-form";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";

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

  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const sales = salesProcessCopy[locale];
  const fulfillment = shippingFulfillmentCopy[locale];
  const readOnly = settings.storeStatus === "suspended";
  const fulfillmentLabel =
    settings.fulfillmentMethod === "pickup" ? fulfillment.pickup : fulfillment.delivery;

  return (
    <div className="workspace-stack">
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.salesProcess} />
      <SalesProcessForm
        locale={locale}
        storeId={storeId}
        settings={settings}
        csrf={csrf}
        copy={sales}
        errors={identity.errors}
        disabled={readOnly}
        fulfillmentLabel={fulfillmentLabel}
      />
    </div>
  );
}
