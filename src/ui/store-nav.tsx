"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type CSSProperties } from "react";
import { merchantReadCopy } from "@/i18n/merchant-read";
import type { DashboardCopy } from "@/i18n/dashboard";

type NavKey = "home" | "orders" | "conversations" | "products" | "myStore";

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
    case "myStore":
      return (
        <svg {...common}>
          <path d="M4 10h16l-2-5H6l-2 5ZM5 10v9h14v-9M10 19v-5h4v5" />
        </svg>
      );
  }
}

// Keep pending feedback inside the already-rendered link. A route-wide
// streaming fallback could commit HTTP 200 before access checks return 404.
function NavigationLabel({ label, loading }: { label: string; loading: string }) {
  const { pending } = useLinkStatus();
  return pending ? <span role="status">{loading}</span> : <span>{label}</span>;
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
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = navRef.current;
    const workspace = nav?.parentElement;
    if (!nav || !workspace) return;
    const updateClearance = () => {
      workspace.style.setProperty("--store-nav-height", `${nav.offsetHeight}px`);
    };
    updateClearance();
    const observer = new ResizeObserver(updateClearance);
    observer.observe(nav);

    let frame = 0;
    const revealFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.id === "store-main" || !target.closest("#store-main") ||
          !target.matches(":focus-visible")) return;
      cancelAnimationFrame(frame);
      // Measure after the browser has scrolled the focused element into view.
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== target || !target.matches(":focus-visible")) return;
        const { top, bottom } = target.getBoundingClientRect();
        // Desktop has a sticky sidebar, not a bottom bar. A browser can leave
        // a newly focused multiline control only partly in the viewport there
        // too, so apply the same clearance against the actual viewport edge.
        const visibleBottom = (getComputedStyle(nav).position === "fixed"
          ? nav.getBoundingClientRect().top : window.innerHeight) - 8;
        const delta = bottom > visibleBottom ? Math.min(bottom - visibleBottom, top - 8)
          : Math.min(0, top - 8);
        if (delta) window.scrollBy({ top: delta, behavior: "instant" });
      });
    };

    workspace.addEventListener("focusin", revealFocus);
    return () => {
      workspace.removeEventListener("focusin", revealFocus);
      workspace.style.removeProperty("--store-nav-height");
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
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
      current: pathname === `${base}/products` || pathname.startsWith(`${base}/products/`),
    },
    {
      key: "myStore",
      href: `${base}/settings`,
      current: pathname === `${base}/settings` || pathname.startsWith(`${base}/settings/`),
    },
  ];

  return (
    <nav
      ref={navRef}
      className="store-nav"
      aria-label={copy.nav.label}
      style={{ "--nav-count": items.length } as CSSProperties}
    >
      {items.map((item) => (
        <Link
          key={item.key}
          className="store-nav-item"
          href={item.href}
          aria-label={copy.nav[item.key]}
          aria-current={item.current ? "page" : undefined}
        >
          <NavIcon name={item.key} />
          <NavigationLabel label={copy.nav[item.key]} loading={merchantReadCopy[locale].loading} />
        </Link>
      ))}
    </nav>
  );
}
