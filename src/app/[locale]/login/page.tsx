import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { LoginForm } from "@/ui/login-form";
import { PageHeader } from "@/ui/page-header";
import { assertFounderReturnPath, assertReturnPath } from "@/http/return-path";
import { optionalPageSession } from "../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function LoginPage({ params, searchParams }: PageProps<"/[locale]/login">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const { next } = await searchParams;
  const principal = await optionalPageSession();
  const returnTo = principal && !principal.isPlatformAdmin
    ? assertReturnPath(next, locale)
    : assertFounderReturnPath(next, locale);
  if (principal) {
    redirect(returnTo ?? `/${locale}/${principal.isPlatformAdmin ? "admin" : "app"}`);
  }

  const other = locale === "ar" ? "en" : "ar";
  const localizedReturn = returnTo ? `/${other}${returnTo.slice(3)}` : null;
  const localeHref = `/${other}/login${localizedReturn ? `?next=${encodeURIComponent(localizedReturn)}` : ""}`;
  const copy = identityCopy[locale];
  return (
    <div className="shell auth-shell">
      <PageHeader locale={locale} path="/login" localeHref={localeHref} copy={copy.common} />
      <main className="auth-main">
        <div className="auth-intro">
          <h1>{copy.login.title}</h1>
          <p>{copy.login.description}</p>
        </div>
        <LoginForm locale={locale} copy={copy.login} errors={copy.errors} returnTo={returnTo} />
      </main>
    </div>
  );
}
