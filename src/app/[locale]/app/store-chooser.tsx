import { redirect } from "next/navigation";
import { database } from "@/db/client";
import type { Locale } from "@/i18n/locale";
import { conversationsEnabled } from "@/modules/conversations";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { listStoresForMerchant } from "@/modules/stores";
import { AuthShellV2, StoreChooserV2, type ChooserStore } from "@/ui/merchant-v2/auth";
import { pageCsrfToken, requireUserPage } from "../_lib/page-session";

export async function MerchantStoreChooser({ locale, destination, guided }: {
  locale: Locale; guided?: boolean; destination?: "orders" | "conversations";
}) {
  const path = destination ? `/app/shortcuts/${destination}` : "/app";
  const principal = await requireUserPage(locale, destination ? `/${locale}${path}` : undefined);
  const csrf = await pageCsrfToken(locale);
  const allStores = await listStoresForMerchant(database(), principal);
  const filteredStores = destination === "conversations"
    ? allStores.filter((store) => conversationsEnabled(store.id))
    : allStores;
  function href(id: string) {
    return `/${locale}/app/stores/${id}${destination ? "/" + destination : guided ? "?setup=activity" : ""}`;
  }
  if (filteredStores.length === 1) redirect(href(filteredStores[0].id));
  if (destination && !filteredStores.length) redirect(`/${locale}/app`);

  const stores: ChooserStore[] = filteredStores.map((store) => ({
    id: store.id,
    name: store.name,
    nameAr: store.nameAr,
    nameEn: store.nameEn,
    status: store.status,
    role: store.role,
    href: href(store.id),
  }));

  const other = locale === "ar" ? "en" : "ar";
  const copy = identityCopy[locale];
  const catalog = catalogCopy[locale];

  return (
    <AuthShellV2
      locale={locale}
      brand={copy.common.brand}
      languageLabel={copy.common.language}
      localeHref={`/${other}${path}`}
      preserveHash={false}
      wide
      pageId={stores.length === 0 ? "m07-page" : "m06-page"}
    >
      <StoreChooserV2
        locale={locale}
        destination={destination}
        userEmail={principal.email}
        csrf={csrf}
        isAdmin={principal.isPlatformAdmin}
        stores={stores}
        showInstallAction={!destination && stores.some((store) => store.status === "active")}
        copy={copy.app}
        labels={copy.labels}
        errors={copy.errors}
        openLabel={catalog.common.open}
      />
    </AuthShellV2>
  );
}
