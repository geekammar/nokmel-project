import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { paymentsCopy } from "@/i18n/payments";
import { AppError } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { getManualWalletSettings } from "@/modules/payments";
import { WalletSettingsPanel } from "@/ui/wallet-settings-panel";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantPaymentsSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/payments">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let storeStatus: "draft" | "active" | "suspended";
  let wallet;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeStatus = settings.access.storeStatus;
    wallet = await getManualWalletSettings(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const payments = paymentsCopy[locale];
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
        <h1>{dashboard.pages.payments.title}</h1>
        <p className="muted">{dashboard.pages.payments.description}</p>
      </div>
      <WalletSettingsPanel
        storeId={storeId}
        settings={wallet}
        csrf={csrf}
        copy={payments.wallet}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
