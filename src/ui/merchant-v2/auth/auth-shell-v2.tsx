"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore, type ReactNode } from "react";
import { appearanceChanged, appearanceStorageKey } from "../../appearance-preference";
import { merchantV2AuthCopy } from "@/i18n/merchant-v2-auth";
import { MerchantIcon } from "../components/icons";
import "../tokens.css";
import styles from "./auth.module.css";

const choices = ["system", "light", "dark"] as const;
type Appearance = (typeof choices)[number];

function readAppearance(): Appearance {
  if (typeof document === "undefined") return "system";
  const mode = document.documentElement.dataset.merchantAppearance;
  return mode === "light" || mode === "dark" ? mode : "system";
}

function applyAppearance(mode: Appearance) {
  if (mode === "system") {
    delete document.documentElement.dataset.merchantAppearance;
  } else {
    document.documentElement.dataset.merchantAppearance = mode;
  }
}

function subscribeAppearance(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key !== appearanceStorageKey && event.key !== null) return;
    const mode = event.newValue;
    applyAppearance(mode === "light" || mode === "dark" ? mode : "system");
    onChange();
  }
  window.addEventListener(appearanceChanged, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(appearanceChanged, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function AuthShellV2({
  locale,
  brand,
  languageLabel,
  localeHref,
  preserveHash = false,
  wide = false,
  pageId,
  children,
}: {
  locale: "ar" | "en";
  brand: string;
  languageLabel: string;
  localeHref: string;
  /** Strictly true ONLY on /invite so fragment tokens stay client-side across AR↔EN. */
  preserveHash?: boolean;
  wide?: boolean;
  pageId: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const copy = merchantV2AuthCopy[locale].shell;
  const other = locale === "ar" ? "en" : "ar";
  const mode = useSyncExternalStore(subscribeAppearance, readAppearance, () => "system" as const);

  function selectAppearance(choice: Appearance) {
    applyAppearance(choice);
    try {
      if (choice === "system") localStorage.removeItem(appearanceStorageKey);
      else localStorage.setItem(appearanceStorageKey, choice);
    } catch {
      // Storage may be disabled; keep active choice for this document.
    }
    window.dispatchEvent(new Event(appearanceChanged));
  }

  function focusMain() {
    const main = document.getElementById("auth-main");
    if (!main) return;
    main.focus({ preventScroll: true });
    main.scrollIntoView({ behavior: "auto", block: "start" });
  }

  return (
    <div
      className={styles.shell}
      data-merchant-v2-scope=""
      data-merchant-v2={pageId}
    >
      {/* Activate Calm Dark v2.2 palette on pre-auth routes without editing global CSS. */}
      <span hidden data-merchant-appearance-scope="" />
      {/* Use a button rather than href="#auth-main" so activating Skip Link never overwrites invite fragment tokens. */}
      <button
        type="button"
        className={styles.skipLink}
        onClick={focusMain}
        data-merchant-v2="skip-to-main"
      >
        {copy.skipToMain}
      </button>
      <header className={styles.header} data-merchant-v2="auth-header">
        <Link
          className={styles.brandLink}
          href={`/${locale}`}
          aria-label={brand}
          data-merchant-v2="auth-brand"
        >
          <span className={styles.markTile} aria-hidden="true">
            <img
              data-mv2-mark-light=""
              src="/nokmel-mark-light-surface.svg"
              alt=""
            />
            <img
              data-mv2-mark-dark=""
              src="/nokmel-mark-dark-surface.svg"
              alt=""
            />
          </span>
          <span className={styles.wordmark}>{brand}</span>
        </Link>
        <nav className={styles.controls} aria-label={copy.controlsLabel}>
          <div
            className={styles.themeGroup}
            role="radiogroup"
            aria-label={copy.appearanceLabel}
            data-merchant-v2="auth-appearance-group"
          >
            {choices.map((choice) => {
              const selected = mode === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-appearance-choice={choice}
                  onClick={() => selectAppearance(choice)}
                  className={[
                    styles.themeBtn,
                    selected ? styles.themeBtnActive : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {copy.appearanceChoices[choice]}
                </button>
              );
            })}
          </div>
          <Link
            className={styles.localeLink}
            href={localeHref}
            lang={other}
            data-merchant-v2="auth-locale-switch"
            onClick={(event) => {
              if (!preserveHash) return;
              const fragment = window.location.hash;
              if (!fragment) return;
              event.preventDefault();
              router.replace(`${localeHref}${fragment}`);
            }}
          >
            <MerchantIcon name="language" size={16} />
            <span>{languageLabel}</span>
          </Link>
        </nav>
      </header>
      <main
        id="auth-main"
        tabIndex={-1}
        className={[styles.main, wide ? styles.mainWide : ""].filter(Boolean).join(" ")}
      >
        {children}
      </main>
    </div>
  );
}
