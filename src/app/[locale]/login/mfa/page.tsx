import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { founderMfaCopy } from "@/i18n/founder-mfa";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { MFA_PENDING_COOKIE } from "@/shared/cookies";
import { FounderMfaForm } from "@/ui/founder-mfa-form";
import { PageHeader } from "@/ui/page-header";

export default async function FounderMfaPage({ params }: PageProps<"/[locale]/login/mfa">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  if (!(await cookies()).get(MFA_PENDING_COOKIE)?.value) redirect(`/${locale}/login`);
  return (
    <div className="shell auth-shell">
      <PageHeader locale={locale} path="/login/mfa" copy={identityCopy[locale].common} />
      <main className="auth-main">
        <h1>{founderMfaCopy[locale].title}</h1>
        <FounderMfaForm locale={locale} errors={identityCopy[locale].errors} />
      </main>
    </div>
  );
}
