import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/locale";
import { welcome } from "@/i18n/welcome";
import { BrandMark } from "@/ui/brand-mark";

export default async function WelcomePage({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const copy = welcome[locale];

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand brand-lockup">
          <BrandMark />
          <span className="brand-wordmark">{copy.brand}</span>
        </span>
        <nav className="top-actions" aria-label="Account">
          <Link className="locale-link" href={locale === "ar" ? "/en" : "/ar"} lang={locale === "ar" ? "en" : "ar"}>
            {locale === "ar" ? "English" : "العربية"}
          </Link>
          <Link className="button button-secondary" href={`/${locale}/login`}>
            {copy.signIn}
          </Link>
        </nav>
      </header>
      <main className="hero">
        <div className="intro">
          <h1>{copy.title}</h1>
          <p>{copy.description}</p>
        </div>
        <section className="journey" aria-labelledby="journey-title">
          <h2 id="journey-title">{copy.process}</h2>
          <ul>{copy.steps.map((step) => <li key={step}>{step}</li>)}</ul>
        </section>
      </main>
    </div>
  );
}
