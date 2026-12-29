import "@fontsource/ibm-plex-sans-arabic/500.css";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { deploymentRevision } from "@/shared/deployment-revision";
import { MerchantPlatform } from "@/ui/merchant-platform";

export default async function MerchantLayout({ children, params }: LayoutProps<"/[locale]/app">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <>
      {/* Send same-origin credentials so the manifest respects protected Staging too. */}
      <link rel="manifest" href={`/${locale}/app/manifest.webmanifest`} crossOrigin="use-credentials" />
      <link rel="apple-touch-icon" href="/merchant-install/nokmel-v1-192.png" />
      <span hidden data-merchant-appearance-scope />
      <MerchantPlatform locale={locale} revision={deploymentRevision()}>{children}</MerchantPlatform>
    </>
  );
}
