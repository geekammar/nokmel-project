import { cookies } from "next/headers";
import { CSRF_COOKIE } from "@/shared/cookies";
import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { LoginForm } from "@/ui/login-form";
import { PageHeader } from "@/ui/page-header";
import { assertFounderDestination, founderLoginHref } from "@/http/return-path";
import { optionalPageSession } from "../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function FounderLoginPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/login">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const { next } = await searchParams;
  const principal = await optionalPageSession();
  if (principal && (!principal.isPlatformAdmin || (await cookies()).get(CSRF_COOKIE)?.value)) {
    // A pre-existing session never gains access here: an authenticated founder
    // continues to a validated founder destination, and an authenticated
    // merchant returns to their own dashboard. Neither can loop back to this
    // page because /admin/login is not a founder destination.
    redirect(principal.isPlatformAdmin
      ? assertFounderDestination(next, locale) ?? `/${locale}/admin`
      : `/${locale}/app`);
  }

  const returnTo = assertFounderDestination(next, locale);
  const other = locale === "ar" ? "en" : "ar";
  const localeHref = founderLoginHref(other, returnTo ? `/${other}${returnTo.slice(3)}` : null);
  const copy = identityCopy[locale];
  return (
    <div className="shell auth-shell">
      <PageHeader locale={locale} path="/admin/login" localeHref={localeHref} copy={copy.common} />
      <main className="auth-main">
        <div className="auth-intro">
          <h1>{copy.founderLogin.title}</h1>
          <p>{copy.founderLogin.description}</p>
        </div>
        <LoginForm
          locale={locale}
          copy={copy.login}
          errors={copy.errors}
          returnTo={returnTo}
          entry="founder"
          showInvitationNote={false}
        />
      </main>
    </div>
  );
}
