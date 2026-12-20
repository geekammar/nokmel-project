import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { MerchantStoreChooser } from "../../store-chooser";

export const dynamic = "force-dynamic";

export default async function MerchantShortcut({ params }: PageProps<"/[locale]/app/shortcuts/[destination]">) {
  const { locale, destination } = await params;
  if (!isLocale(locale) || (destination !== "orders" && destination !== "conversations")) notFound();
  return <MerchantStoreChooser locale={locale} destination={destination} />;
}
