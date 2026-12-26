import { database } from "@/db/client";
import { allDiscoveryStoresEnabled, allPreviewStoresEnabled, conversationPilotStores, conversationsEnabled } from "@/modules/conversations";
import { listStoresForMerchant } from "@/modules/stores";
import { optionalPageSession } from "../../_lib/page-session";
import { isLocale } from "@/i18n/locale";
import type { MetadataRoute } from "next";

export async function GET(_request: Request, { params }: RouteContext<"/[locale]/app/manifest.webmanifest">) {
  const { locale } = await params;
  if (!isLocale(locale)) return new Response(null, { status: 404 });
  // Two existing route prefixes, one installed identity. Never scope to "/":
  // the founder console, auth, store bots and buyer pages are not this app.
  const scope = `/${locale}/app`;
  const shortcuts: NonNullable<MetadataRoute.Manifest["shortcuts"]> = [
    { name: locale === "ar" ? "الطلبات" : "Orders", url: scope + "/shortcuts/orders" },
  ];
  // Shortcuts never contain an account or store ID. Even if an OS retains an
  // old shortcut across signout, its destination rechecks current eligibility.
  if (allDiscoveryStoresEnabled() || allPreviewStoresEnabled() || conversationPilotStores().length > 0) {
    const actor = await optionalPageSession();
    if (actor && (await listStoresForMerchant(database(), actor)).some(store => conversationsEnabled(store.id))) {
      shortcuts.push({ name: locale === "ar" ? "المحادثات" : "Conversations", url: scope + "/shortcuts/conversations" });
    }
  }
  const manifest: MetadataRoute.Manifest = {
    id: "/merchant-dashboard",
    name: locale === "ar" ? "نكمل — لوحة التاجر" : "Nokmel Merchant",
    short_name: locale === "ar" ? "نكمل" : "Nokmel",
    lang: locale, dir: locale === "ar" ? "rtl" : "ltr",
    start_url: scope, scope, shortcuts,
    display: "standalone", background_color: "#F5F7FB", theme_color: "#192B50",
    icons: ([192, 512] as const).flatMap((size) => (["any", "maskable"] as const).map((purpose) => ({
      src: `/merchant-install/nokmel-v1-${size}.png`,
      type: "image/png", sizes: `${size}x${size}`, purpose,
    }))),
  };
  return Response.json(manifest, { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, no-store", Vary: "Cookie" } });
}
