"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

export function LocaleSwitchLink({
  href,
  lang,
  label,
}: {
  href: string;
  lang: string;
  label: string;
}) {
  const router = useRouter();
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
