"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { CSSProperties } from "react";
import type { DashboardCopy } from "@/i18n/dashboard";

type NavKey = keyof DashboardCopy["nav"];

function NavIcon({ name }: { name: NavKey }) {
  // Simple stroke icons for UI navigation only — these are not the brand mark.
  const common = {
    viewBox: "0 0 24 24",
    width: 22,
    height: 22,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  switch (name) {
    case "home":
      return (
        <svg {...common}>
          <path d="M4 10.5 12 4l8 6.5" />
          <path d="M6 9.5V20h12V9.5" />
          <path d="M10 20v-5h4v5" />
        </svg>
      );
    case "orders":
      return (
        <svg {...common}>
          <path d="M5 4h14v3H5z" />
          <path d="M7 7v13h10V7" />
          <path d="M9 11h2M13 11h2M9 15h2M13 15h2" />
        </svg>
      );
    case "conversations":
      return (
        <svg {...common}>
          <path d="M4 5.5h16v10H9l-4 3v-13z" />
          <path d="M8 9h8M8 12h5" />
        </svg>
      );
    case "products":
      return (
        <svg {...common}>
          <path d="M12 3 21 7.5v9L12 21 3 16.5v-9z" />
          <path d="M3 7.5 12 12l9-4.5" />
          <path d="M12 12v9" />
        </svg>
      );
    case "settings":
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="18" cy="6" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="6" cy="18" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="18" cy="18" r="1.6" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export function StoreNav({
  locale,
  storeId,
  copy,
  showConversations,
}: {
  locale: "ar" | "en";
  storeId: string;
  copy: DashboardCopy;
  showConversations: boolean;
}) {
  const pathname = usePathname();
  const base = `/${locale}/app/stores/${storeId}`;
  const items: { key: NavKey; href: string; current: boolean }[] = [
    {
      key: "home",
      href: base,
      current: pathname === base,
    },
    {
      key: "orders",
      href: `${base}/orders`,
      current: pathname === `${base}/orders` || pathname.startsWith(`${base}/orders/`),
    },
    ...(showConversations
      ? [{
          key: "conversations" as const,
          href: `${base}/conversations`,
          current: pathname === `${base}/conversations` || pathname.startsWith(`${base}/conversations/`),
        }]
      : []),
    {
      key: "products",
      href: `${base}/products`,
      current: pathname.startsWith(`${base}/products`),
    },
    {
      key: "settings",
      href: `${base}/settings`,
      current: pathname.startsWith(`${base}/settings`),
    },
  ];

  return (
    <nav
      className="store-nav"
      aria-label={copy.nav.label}
      style={{ "--nav-count": items.length } as CSSProperties}
    >
      {items.map((item) => (
        <Link
          key={item.key}
          className="store-nav-item"
          href={item.href}
          aria-current={item.current ? "page" : undefined}
        >
          <NavIcon name={item.key} />
          <span>{copy.nav[item.key]}</span>
        </Link>
      ))}
    </nav>
  );
}
