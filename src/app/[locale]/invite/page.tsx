import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { AcceptInviteForm } from "@/ui/accept-invite-form";
import { PageHeader } from "@/ui/page-header";

export default async function InvitePage({ params }: PageProps<"/[locale]/invite">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = identityCopy[locale];

  return (
    <div className="shell auth-shell">
      <PageHeader locale={locale} path="/invite" copy={copy.common} />
      <main className="auth-main">
        <div className="auth-intro">
          <h1>{copy.invite.title}</h1>
          <p>{copy.invite.description}</p>
        </div>
        <AcceptInviteForm locale={locale} copy={copy.invite} errors={copy.errors} />
      </main>
    </div>
  );
}
