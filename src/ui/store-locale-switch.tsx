"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Switches locale for the same destination: the first pathname segment is the
 * locale, everything else stays, and the query string and hash are preserved.
 */
export function StoreLocaleSwitch({ lang, label }: { lang: "ar" | "en"; label: string }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const segments = pathname.split("/");
  segments[1] = lang;
  const query = search.toString();
  const href = segments.join("/") + (query ? `?${query}` : "");

  return (
    <Link
      className="locale-link"
      href={href}
      lang={lang}
      onClick={(event) => {
        const fragment = window.location.hash;
        if (!fragment) return;
        event.preventDefault();
        router.replace(`${href}${fragment}`);
      }}
    >
      {label}
    </Link>
  );
}
