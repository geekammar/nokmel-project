import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import { getStoreSettings, listShippingZones } from "@/modules/stores";
import { ShippingZonesPanel } from "@/ui/shipping-zones-panel";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantShippingSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/shipping">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings/shipping`);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let storeStatus: "draft" | "active" | "suspended";
  let zones;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeStatus = settings.access.storeStatus;
    zones = await listShippingZones(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const readOnly = storeStatus === "suspended";

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/settings`}>
            {copy.common.back}
          </Link>
        </p>
        <h1>{dashboard.pages.shipping.title}</h1>
        <p className="muted">{dashboard.pages.shipping.description}</p>
      </div>
      <ShippingZonesPanel
        storeId={storeId}
        zones={zones}
        csrf={csrf}
        copy={copy.zones}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
