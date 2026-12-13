"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { Locale } from "@/i18n/locale";
import type { IdentityCopy } from "@/i18n/identity";
import { FounderDialog } from "./founder-dialog";
import { FounderLocaleSwitch } from "./founder-locale-switch-link";
import { FounderMfaForm } from "./founder-mfa-form";
import { LogoutButton } from "./logout-button";

export type FounderNavKey = "today" | "merchants" | "stores" | "activity";

export type FounderNavItemConfig = {
  key: "today" | "merchants" | "stores";
  href: string;
  label: string;
  isActive: (pathname: string, locale: Locale) => boolean;
};

/**
 * Primary navigation items for Founder Workspace:
 * Today (/admin), Merchants (/admin/merchants), and Stores (/admin/stores),
 * paired with the More menu (Activity, authenticator refresh, language, sign out).
 */
export function buildFounderPrimaryNavItems(
  locale: Locale,
  labels: { today: string; merchants: string; stores: string },
): FounderNavItemConfig[] {
  return [
    {
      key: "today",
      href: `/${locale}/admin`,
      label: labels.today,
      isActive: (pathname, currentLocale) => pathname === `/${currentLocale}/admin`,
    },
    {
      key: "merchants",
      href: `/${locale}/admin/merchants`,
      label: labels.merchants,
      isActive: (pathname, currentLocale) =>
        pathname === `/${currentLocale}/admin/merchants` ||
        pathname.startsWith(`/${currentLocale}/admin/merchants/`),
    },
    {
      key: "stores",
      href: `/${locale}/admin/stores`,
      label: labels.stores,
      isActive: (pathname, currentLocale) =>
        pathname === `/${currentLocale}/admin/stores` ||
        pathname.startsWith(`/${currentLocale}/admin/stores/`),
    },
  ];
}

function NavIcon({ name }: { name: FounderNavKey | "more" }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 20,
    height: 20,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;

  switch (name) {
    case "today":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="15" rx="2" />
          <path d="M8 3v4M16 3v4M4 10h16" />
        </svg>
      );
    case "merchants":
      return (
        <svg {...common}>
          <circle cx="9" cy="8.5" r="3" />
          <path d="M3.5 19c0-2.8 2.5-4.5 5.5-4.5s5.5 1.7 5.5 4.5" />
          <circle cx="17" cy="9.5" r="2.2" />
          <path d="M16 14.8c2.4.3 4.5 1.7 4.5 4.2" />
        </svg>
      );
    case "stores":
      return (
        <svg {...common}>
          <path d="M4 10h16l-1.5-5H5.5L4 10Z" />
          <path d="M5 10v9h14v-9" />
          <path d="M10 19v-5h4v5" />
        </svg>
      );
    case "activity":
      return (
        <svg {...common}>
          <path d="M4 12h3.5l2.5-6 4 12 2.5-6H20" />
        </svg>
      );
    case "more":
      return (
        <svg {...common}>
          <circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
          <circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export function FounderNav({
  locale,
  csrf,
  errors,
  copy,
}: {
  locale: Locale;
  csrf?: string;
  errors: IdentityCopy["errors"];
  copy: {
    navLabel: string;
    today: string;
    merchants: string;
    stores: string;
    more: string;
    activity: string;
    verifyAuthenticator: string;
    verifyAuthenticatorHint: string;
    language: string;
    signOut: string;
    closeMenu: string;
    closeDialog: string;
  };
}) {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const verifyTriggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const locationKey = `${locale}:${pathname}`;
  const locationKeyRef = useRef(locationKey);
  useEffect(() => {
    locationKeyRef.current = locationKey;
  }, [locationKey]);
  const [openForLocation, setOpenForLocation] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const moreOpen = openForLocation === locationKey;
  const setMoreOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    // Resolve the sheet key from the latest location at call time so a stale
    // event-handler closure can never open or close the sheet for the wrong
    // route after a navigation.
    const key = locationKeyRef.current;
    setOpenForLocation((prev) => {
      const current = prev === key;
      const target = typeof next === "function" ? next(current) : next;
      return target ? key : null;
    });
  };
  const moreMenuId = useId();
  const verifyDialogTitleId = useId();
  const otherLocale: Locale = locale === "ar" ? "en" : "ar";

  const items = buildFounderPrimaryNavItems(locale, {
    today: copy.today,
    merchants: copy.merchants,
    stores: copy.stores,
  });
  const activityHref = `/${locale}/admin/audit?scope=platform`;
  const activityActive = pathname === `/${locale}/admin/audit` || pathname.startsWith(`/${locale}/admin/audit/`);

  // Close transient surfaces when the route or locale changes so a stale
  // dialog or sheet never survives navigation. Reset during render follows
  // React's supported pattern for adjusting state when props change.
  const [lastLocationKey, setLastLocationKey] = useState(locationKey);
  if (lastLocationKey !== locationKey) {
    setLastLocationKey(locationKey);
    setVerifyOpen(false);
    setOpenForLocation(null);
  }

  // Manage bottom clearance (--founder-nav-height) and keyboard focus scroll reveal.
  useEffect(() => {
    const nav = navRef.current;
    const workspace = nav?.closest(".founder-workspace") as HTMLElement | null;
    if (!nav || !workspace) return;

    const updateClearance = () => {
      workspace.style.setProperty("--founder-nav-height", `${nav.offsetHeight}px`);
    };
    updateClearance();
    const observer = new ResizeObserver(updateClearance);
    observer.observe(nav);

    let frame = 0;
    const revealFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.id === "founder-main" || !target.closest("#founder-main") ||
        !target.matches(":focus-visible")) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== target || getComputedStyle(nav).position !== "fixed") return;
        const { top, bottom } = target.getBoundingClientRect();
        const visibleBottom = nav.getBoundingClientRect().top - 8;
        const delta = bottom > visibleBottom
          ? Math.min(bottom - visibleBottom, top - 8)
          : Math.min(0, top - 8);
        if (delta) window.scrollBy({ top: delta, behavior: "instant" });
      });
    };

    workspace.addEventListener("focusin", revealFocus);
    return () => {
      workspace.removeEventListener("focusin", revealFocus);
      workspace.style.removeProperty("--founder-nav-height");
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  // Close More menu on Escape or outside pointerdown while open on mobile.
  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenForLocation(null);
        toggleRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (sheetRef.current?.contains(target) || toggleRef.current?.contains(target)) return;
      setOpenForLocation(null);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [moreOpen]);

  return (
    <nav
      ref={navRef}
      className="founder-nav"
      aria-label={copy.navLabel}
      style={{ "--nav-count": items.length + 1 } as CSSProperties}
    >
      <div key="founder-nav-primary" className="founder-nav-primary">
        {items.map((item) => {
          const current = item.isActive(pathname, locale);
          return (
            <Link
              key={item.key}
              className="founder-nav-item"
              href={item.href}
              aria-current={current ? "page" : undefined}
            >
              <NavIcon name={item.key} />
              <span>{item.label}</span>
            </Link>
          );
        })}
        <button
          ref={toggleRef}
          type="button"
          className="founder-nav-item founder-more-toggle"
          aria-expanded={moreOpen}
          aria-controls={moreMenuId}
          data-active={activityActive ? "true" : undefined}
          onClick={() => setMoreOpen((open) => !open)}
        >
          <NavIcon name="more" />
          <span>{copy.more}</span>
        </button>
      </div>

      {moreOpen ? (
        <div
          key="founder-more-backdrop"
          className="founder-more-backdrop"
          aria-hidden="true"
          onClick={() => setMoreOpen(false)}
        />
      ) : null}

      <div
        key="founder-more-sheet"
        ref={sheetRef}
        id={moreMenuId}
        className={`founder-more-sheet${moreOpen ? " is-open" : ""}`}
      >
        <div className="founder-more-header">
          <p className="founder-more-label">{copy.more}</p>
          <button
            type="button"
            className="founder-more-close"
            onClick={() => {
              setMoreOpen(false);
              toggleRef.current?.focus();
            }}
          >
            {copy.closeMenu}
          </button>
        </div>
        <div className="founder-more-items">
          <Link
            className="founder-nav-item"
            href={activityHref}
            aria-current={activityActive ? "page" : undefined}
            onClick={() => setMoreOpen(false)}
          >
            <NavIcon name="activity" />
            <span>{copy.activity}</span>
          </Link>
          {csrf ? (
            <button
              ref={verifyTriggerRef}
              type="button"
              className="founder-locale-link"
              onClick={() => {
                setMoreOpen(false);
                setVerifyOpen(true);
              }}
            >
              {copy.verifyAuthenticator}
            </button>
          ) : null}
          <Suspense
            fallback={
              <Link className="founder-locale-link" href={`/${otherLocale}/admin`} lang={otherLocale}>
                {copy.language}
              </Link>
            }
          >
            <FounderLocaleSwitch
              lang={otherLocale}
              label={copy.language}
              onNavigate={() => setMoreOpen(false)}
            />
          </Suspense>
          {csrf ? (
            <LogoutButton
              founder
              locale={locale}
              csrf={csrf}
              label={copy.signOut}
              errors={errors}
            />
          ) : null}
        </div>
      </div>

      {csrf ? (
        <FounderDialog
          open={verifyOpen}
          onClose={() => setVerifyOpen(false)}
          titleId={verifyDialogTitleId}
          title={copy.verifyAuthenticator}
          triggerRef={verifyTriggerRef}
          onRestoreFocus={() => {
            // The sheet trigger is hidden while More is closed on mobile; fall
            // back to the always-visible More toggle in that case.
            const toggle = toggleRef.current;
            const trigger = verifyTriggerRef.current;
            if (toggle && toggle.offsetParent !== null) toggle.focus();
            else if (trigger && trigger.isConnected) trigger.focus();
          }}
          closeLabel={copy.closeDialog}
        >
          <p className="muted">{copy.verifyAuthenticatorHint}</p>
          {verifyOpen ? (
            <FounderMfaForm
              locale={locale}
              errors={errors}
              csrf={csrf}
              embedded
              onCancel={() => setVerifyOpen(false)}
            />
          ) : null}
        </FounderDialog>
      ) : null}
    </nav>
  );
}
