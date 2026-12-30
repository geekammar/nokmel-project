"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type CSSProperties } from "react";
import { MerchantIcon, type MerchantIconName } from "../components/icons";
import styles from "./merchant-shell.module.css";

type NavKey = "home" | "orders" | "conversations" | "products" | "myStore";

const iconByKey: Record<NavKey, MerchantIconName> = {
  home: "home",
  orders: "orders",
  conversations: "conversations",
  products: "products",
  myStore: "myStore",
};

function NavLabel({ label, loading }: { label: string; loading: string }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <span role="status" className={styles.navLabel}>
      {loading}
    </span>
  ) : (
    <span className={styles.navLabel}>{label}</span>
  );
}

export function MerchantBottomNav({
  locale,
  storeId,
  labels,
  loadingLabel,
  showConversations,
}: {
  locale: "ar" | "en";
  storeId: string;
  labels: {
    label: string;
    home: string;
    orders: string;
    conversations: string;
    products: string;
    myStore: string;
  };
  loadingLabel: string;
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
      if (
        !(target instanceof HTMLElement) ||
        target.id === "store-main" ||
        !target.closest("#store-main") ||
        !target.matches(":focus-visible")
      ) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== target || !target.matches(":focus-visible")) return;
        const { top, bottom } = target.getBoundingClientRect();
        const visibleBottom =
          (getComputedStyle(nav).position === "fixed"
            ? nav.getBoundingClientRect().top
            : window.innerHeight) - 8;
        const delta =
          bottom > visibleBottom
            ? Math.min(bottom - visibleBottom, top - 8)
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
    // Conversations tab is strictly gated by store eligibility.
    ...(showConversations
      ? [
          {
            key: "conversations" as const,
            href: `${base}/conversations`,
            current:
              pathname === `${base}/conversations` ||
              pathname.startsWith(`${base}/conversations/`),
          },
        ]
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
      className={styles.nav}
      aria-label={labels.label}
      data-merchant-v2="nav"
      style={{ "--nav-count": items.length } as CSSProperties}
    >
      <ul className={styles.navList}>
        {items.map((item) => (
          <li key={item.key}>
            <Link
              href={item.href}
              className={styles.navItem}
              aria-label={labels[item.key]}
              aria-current={item.current ? "page" : undefined}
              data-merchant-v2-nav={item.key}
            >
              <span className={styles.navIconWrap} aria-hidden="true">
                <MerchantIcon name={iconByKey[item.key]} size={21} />
              </span>
              <NavLabel label={labels[item.key]} loading={loadingLabel} />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
