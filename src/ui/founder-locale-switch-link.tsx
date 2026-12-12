"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Locale } from "@/i18n/locale";
import { buildFounderLocaleHref } from "./founder-locale-switch";

/**
 * Switches locale inside the Founder Workspace while preserving only the
 * allowlisted valid query context for the active Founder route.
 */
export function FounderLocaleSwitch({
  lang,
  label,
  className = "founder-locale-link",
  onNavigate,
}: {
  lang: Locale;
  label: string;
  className?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const href = buildFounderLocaleHref(pathname, searchParams, lang);

  return (
    <Link className={className} href={href} lang={lang} onClick={onNavigate}>
      {label}
    </Link>
  );
}
