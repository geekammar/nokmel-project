import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { dashboardCopy } from "@/i18n/dashboard";
import { requireUserPage } from "../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings`);

  const copy = dashboardCopy[locale];
  const entries = [
    {
      key: "fulfillment",
      href: `/${locale}/app/stores/${storeId}/settings/fulfillment`,
      ...copy.settings.salesProcess,
    },
    {
      key: "storefront",
      href: `/${locale}/app/stores/${storeId}/settings/storefront`,
      ...copy.settings.storefront,
    },
    {
      key: "telegram",
      href: `/${locale}/app/stores/${storeId}/settings/telegram`,
      ...copy.settings.telegram,
    },
    {
      key: "payments",
      href: `/${locale}/app/stores/${storeId}/settings/payments`,
      ...copy.settings.payments,
    },
    {
      key: "shipping",
      href: `/${locale}/app/stores/${storeId}/settings/shipping`,
      ...copy.settings.shipping,
    },
  ];

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <h1>{copy.settings.title}</h1>
        <p className="muted">{copy.settings.description}</p>
      </div>
      <ul className="settings-list">
        {entries.map((entry) => (
          <li key={entry.key}>
            <Link className="settings-link" href={entry.href}>
              <span className="settings-link-title">{entry.title}</span>
              <span className="muted">{entry.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
