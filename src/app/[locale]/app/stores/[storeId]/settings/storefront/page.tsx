import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { myStoreCopy } from "@/i18n/my-store";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { mediaUploadsEnabled, usesStagingMediaPolicy } from "@/modules/media";
import { isMerchantWriter } from "@/modules/identity";
import { conversationsEnabled } from "@/modules/conversations";
import { getStoreSettings } from "@/modules/stores";
import { StoreSettingsForm } from "@/ui/store-settings-form";
import { StateMessage } from "@/ui/state-message";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";

export const dynamic = "force-dynamic";

export default async function MerchantStorefrontSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/storefront">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const destination = `/${locale}/app/stores/${storeId}/settings/storefront`;
  const principal = await requireUserPage(locale, destination);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  let viewer: boolean;
  try {
    const result = await getStoreSettings(db, principal, storeId);
    settings = result.settings;
    viewer = !isMerchantWriter(result.access.role);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const readOnly = settings.status === "suspended" || viewer;

  return (
    <div className="workspace-stack">
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.storefront}>
        <p>
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}/preview`}>
            {copy.common.preview}
          </Link>
        </p>
      </SettingsHeading>
      {settings.status === "suspended" ? <StateMessage kind="warning">{myStoreCopy[locale].suspended}</StateMessage> : null}
      <StoreSettingsForm
        locale={locale}
        storeId={storeId}
        settings={settings}
        csrf={csrf}
        copy={copy.setup}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly}
        mediaAvailable={(!usesStagingMediaPolicy() && process.env.NOKMEL_DEPLOYMENT_ENV !== "production") || mediaUploadsEnabled(storeId)}
        openAdvanced={false}
        conversationsEnabled={conversationsEnabled(storeId)}
      />
    </div>
  );
}
