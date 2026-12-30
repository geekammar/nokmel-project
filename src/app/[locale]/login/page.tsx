import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { merchantV2AuthCopy } from "@/i18n/merchant-v2-auth";
import { AuthShellV2, LoginFormV2 } from "@/ui/merchant-v2/auth";
import authStyles from "@/ui/merchant-v2/auth/auth.module.css";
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
  const login = merchantV2AuthCopy[locale].login;

  return (
    <AuthShellV2
      locale={locale}
      brand={copy.common.brand}
      languageLabel={copy.common.language}
      localeHref={localeHref}
      preserveHash={false}
      pageId={returnTo ? "m08-login-page" : "m01-login-page"}
    >
      <div className={authStyles.intro}>
        <h1 className={authStyles.title}>{login.title}</h1>
        <p className={authStyles.description}>{login.description}</p>
      </div>
      <LoginFormV2
        locale={locale}
        copy={copy.login}
        errors={copy.errors}
        returnTo={returnTo}
      />
    </AuthShellV2>
  );
}
