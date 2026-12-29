import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { AcceptInviteFormV2, AuthShellV2 } from "@/ui/merchant-v2/auth";
import authStyles from "@/ui/merchant-v2/auth/auth.module.css";

export default async function InvitePage({ params }: PageProps<"/[locale]/invite">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const other = locale === "ar" ? "en" : "ar";
  const copy = identityCopy[locale];

  return (
    <AuthShellV2
      locale={locale}
      brand={copy.common.brand}
      languageLabel={copy.common.language}
      localeHref={`/${other}/invite`}
      preserveHash
      pageId="invite-page"
    >
      <div className={authStyles.intro}>
        <h1 className={authStyles.title}>{copy.invite.title}</h1>
        <p className={authStyles.description}>{copy.invite.description}</p>
      </div>
      <AcceptInviteFormV2 locale={locale} copy={copy.invite} errors={copy.errors} />
    </AuthShellV2>
  );
}
