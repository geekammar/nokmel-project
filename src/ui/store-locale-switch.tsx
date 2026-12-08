"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * Switches locale for the same destination: the first pathname segment is the
 * locale, everything else stays, and the query string and hash are preserved.
 */
export function StoreLocaleSwitch({ lang, label }: { lang: "ar" | "en"; label: string }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => "",
  );
  const segments = pathname.split("/");
  segments[1] = lang;
  const query = search.toString();
  const href = segments.join("/") + (query ? `?${query}` : "");

  return (
    <Link
      className="locale-link"
      href={href + hash}
      lang={lang}
      replace={Boolean(hash)}
    >
      {label}
    </Link>
  );
}
