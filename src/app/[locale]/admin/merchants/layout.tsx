import { notFound } from "next/navigation";
import "@/ui/founder-merchant.css";
import { isLocale } from "@/i18n/locale";
import { requireAdminPage } from "../../_lib/page-session";

export const dynamic = "force-dynamic";

/** Gate the segment before its loading boundary can stream a shell. */
export default async function MerchantsLayout({
  children,
  params,
}: LayoutProps<"/[locale]/admin/merchants">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPage(locale, `/${locale}/admin/merchants`);
  return children;
}
