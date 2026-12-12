import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { founderMfaCopy } from "@/i18n/founder-mfa";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { pendingFounderLoginMode } from "@/modules/identity";
import { MFA_PENDING_COOKIE, PREAUTH_COOKIE } from "@/shared/cookies";
import { FounderMfaForm } from "@/ui/founder-mfa-form";
import { PageHeader } from "@/ui/page-header";

export default async function FounderMfaPage({ params }: PageProps<"/[locale]/login/mfa">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const jar = await cookies();
  const token = jar.get(MFA_PENDING_COOKIE)?.value;
  if (!token) redirect(`/${locale}/admin/login`);
  const mode = await pendingFounderLoginMode(database(), token, jar.get(PREAUTH_COOKIE)?.value);
  return (
    <div className="shell auth-shell">
      <PageHeader locale={locale} path="/login/mfa" copy={identityCopy[locale].common} />
      <main className="auth-main">
        <h1>{mode === "activation" ? founderMfaCopy[locale].firstTitle : founderMfaCopy[locale].title}</h1>
        <FounderMfaForm locale={locale} errors={identityCopy[locale].errors} mode={mode ?? "restart"} />
      </main>
    </div>
  );
}
