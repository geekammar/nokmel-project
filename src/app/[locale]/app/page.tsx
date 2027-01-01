import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { MerchantStoreChooser } from "./store-chooser";

export const dynamic = "force-dynamic";

export default async function MerchantAppPage({ params, searchParams }: PageProps<"/[locale]/app">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <MerchantStoreChooser locale={locale} guided={(await searchParams).setup === "activity"} />;
}
