import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { LoginForm } from "@/ui/login-form";
import { PageHeader } from "@/ui/page-header";
import { optionalPageSession } from "../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function LoginPage({ params }: PageProps<"/[locale]/login">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const principal = await optionalPageSession();
  if (principal) redirect(`/${locale}/${principal.isPlatformAdmin ? "admin" : "app"}`);

  const copy = identityCopy[locale];
  return (
    <div className="shell auth-shell">
      <PageHeader locale={locale} path="/login" copy={copy.common} />
      <main className="auth-main">
        <div className="auth-intro">
          <h1>{copy.login.title}</h1>
          <p>{copy.login.description}</p>
        </div>
        <LoginForm locale={locale} copy={copy.login} errors={copy.errors} />
      </main>
    </div>
  );
}
