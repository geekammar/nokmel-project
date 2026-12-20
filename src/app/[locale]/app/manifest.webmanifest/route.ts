import { isLocale } from "@/i18n/locale";
import type { MetadataRoute } from "next";

export async function GET(_request: Request, { params }: RouteContext<"/[locale]/app/manifest.webmanifest">) {
  const { locale } = await params;
  if (!isLocale(locale)) return new Response(null, { status: 404 });
  // Two existing route prefixes, one installed identity. Never scope to "/":
  // the founder console, auth, store bots and buyer pages are not this app.
  const scope = `/${locale}/app`;
  const manifest: MetadataRoute.Manifest = {
    id: "/merchant-dashboard",
    name: locale === "ar" ? "نكمل — لوحة التاجر" : "Nokmel Merchant",
    short_name: locale === "ar" ? "نكمل" : "Nokmel",
    lang: locale, dir: locale === "ar" ? "rtl" : "ltr",
    start_url: scope, scope,
    display: "standalone", background_color: "#F5F7FB", theme_color: "#192B50",
    icons: ([192, 512] as const).flatMap((size) => (["any", "maskable"] as const).map((purpose) => ({
      src: `/merchant-install/nokmel-v1-${size}.png`,
      type: "image/png", sizes: `${size}x${size}`, purpose,
    }))),
  };
  return Response.json(manifest, { headers: { "Content-Type": "application/manifest+json" } });
}
