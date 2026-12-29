"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { merchantV2AuthCopy } from "@/i18n/merchant-v2-auth";
import { postJson } from "../../api";
import { appearanceChanged, appearanceStorageKey } from "../../appearance-preference";
import { errorMessage } from "../../error-message";
import { useMerchantOnline } from "../../merchant-online";
import { MerchantInstallAction } from "../../merchant-platform";
import { redactMerchantTabDrafts } from "../../merchant-tab-privacy";
import { MerchantButton } from "../components/button";
import { MerchantIcon } from "../components/icons";
import styles from "./merchant-shell.module.css";

const choices = ["system", "light", "dark"] as const;
type Appearance = (typeof choices)[number];

const panelCopy = {
  ar: {
    sessionTitle: "الحساب الحالي",
    preferences: "التفضيلات",
    language: "اللغة",
    appearance: "المظهر",
    appearanceChoices: {
      system: "النظام",
      light: "فاتح",
      dark: "داكن",
    },
    appearanceHint: "يُحفظ اختيارك على هذا الجهاز.",
    switchStore: "تغيير المتجر",
    currentStore: "الحالي",
    adminConsole: "لوحة الإدارة",
    signOut: "تسجيل الخروج",
    signingOut: "جارٍ الخروج...",
  },
  en: {
    sessionTitle: "Current account",
    preferences: "Preferences",
    language: "Language",
    appearance: "Appearance",
    appearanceChoices: {
      system: "System",
      light: "Light",
      dark: "Dark",
    },
    appearanceHint: "Saved on this device.",
    switchStore: "Switch store",
    currentStore: "Current",
    adminConsole: "Admin console",
    signOut: "Sign out",
    signingOut: "Signing out...",
  },
} as const;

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

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function AccountPreferencesPanel({
  locale,
  userEmail,
  storeName,
  canSwitchStore,
  isAdmin,
  csrf,
  errors,
  onNavigate,
}: {
  locale: "ar" | "en";
  userEmail: string | null;
  storeName: string | null;
  canSwitchStore: boolean;
  isAdmin: boolean;
  csrf: string | null;
  errors: Record<string, string>;
  onNavigate?: () => void;
}) {
  const copy = panelCopy[locale];
  const online = useMerchantOnline();
  const offlineNotice = merchantV2AuthCopy[locale].chooser.offlineNotice;
  const mode = useSyncExternalStore(subscribeAppearance, readAppearance, () => "system" as const);
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const pathname = usePathname();
  const search = useSearchParams();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  function localeHref(target: "ar" | "en") {
    const segments = pathname.split("/");
    segments[1] = target;
    const query = search.toString();
    return segments.join("/") + (query ? `?${query}` : "") + hash;
  }

  function selectAppearance(choice: Appearance) {
    applyAppearance(choice);
    try {
      if (choice === "system") localStorage.removeItem(appearanceStorageKey);
      else localStorage.setItem(appearanceStorageKey, choice);
    } catch {
      // Preference still applies for the current document when storage is blocked.
    }
    window.dispatchEvent(new Event(appearanceChanged));
  }

  async function handleSignOut() {
    if (!csrf || signingOut) return;
    if (!online) {
      setSignOutError(offlineNotice);
      return;
    }
    setSigningOut(true);
    setSignOutError(null);
    try {
      await postJson("/api/auth/logout", {}, { csrf });
      redactMerchantTabDrafts();
      window.location.replace(`/${locale}/login`);
    } catch (caught) {
      setSignOutError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setSigningOut(false);
    }
  }

  return (
    <>
      {userEmail ? (
        <section aria-label={copy.sessionTitle} className={styles.accountSummary}>
          <span className={styles.accountAvatar} aria-hidden="true">
            <MerchantIcon name="user" size={22} />
          </span>
          <div className={styles.accountMeta}>
            <p className={styles.accountTitle}>{copy.sessionTitle}</p>
            <p className={styles.accountEmail} dir="ltr">
              {userEmail}
            </p>
          </div>
        </section>
      ) : null}

      <section aria-label={copy.preferences} className={styles.prefGroup}>
        <h3 className={styles.prefGroupTitle}>{copy.preferences}</h3>
        <div className={styles.prefList}>
          {/* Language */}
          <div className={styles.prefRow}>
            <span className={styles.prefLabel}>
              <MerchantIcon name="language" size={18} />
              <span>{copy.language}</span>
            </span>
            <div className={styles.segmented} role="group" aria-label={copy.language}>
              <Link
                href={localeHref("ar")}
                lang="ar"
                replace={Boolean(hash)}
                aria-current={locale === "ar" ? "true" : undefined}
                onClick={onNavigate}
                className={[styles.segmentBtn, locale === "ar" ? styles.segmentActive : ""]
                  .filter(Boolean)
                  .join(" ")}
              >
                العربية
              </Link>
              <Link
                href={localeHref("en")}
                lang="en"
                dir="ltr"
                replace={Boolean(hash)}
                aria-current={locale === "en" ? "true" : undefined}
                onClick={onNavigate}
                className={[styles.segmentBtn, locale === "en" ? styles.segmentActive : ""]
                  .filter(Boolean)
                  .join(" ")}
              >
                English
              </Link>
            </div>
          </div>

          {/* Appearance (System / Light / Dark) */}
          {csrf ? (
            <div className={styles.prefRow}>
              <span className={styles.prefLabel}>
                <MerchantIcon name="contrast" size={18} />
                <span>{copy.appearance}</span>
              </span>
              <div className={styles.segmented} role="radiogroup" aria-label={copy.appearance}>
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
                      className={[styles.segmentBtn, selected ? styles.segmentActive : ""]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      {copy.appearanceChoices[choice]}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Install app (browser/platform gated inside MerchantInstallAction) */}
          {csrf ? (
            <div className={styles.installWrap}>
              <MerchantInstallAction locale={locale} />
            </div>
          ) : null}

          {/* Switch store — ONLY for multi-store memberships */}
          {canSwitchStore ? (
            <Link href={`/${locale}/app`} className={styles.prefLink} onClick={onNavigate}>
              <span className={styles.prefLabel}>
                <MerchantIcon name="switchStore" size={18} />
                <span>
                  <span>{copy.switchStore}</span>
                  {storeName ? (
                    <span className={styles.prefSub}>
                      {copy.currentStore}: {storeName}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className={styles.chevronFlip} aria-hidden="true">
                <MerchantIcon name="chevronEnd" size={18} />
              </span>
            </Link>
          ) : null}

          {/* Admin console — ONLY for platform admins */}
          {csrf && isAdmin ? (
            <Link href={`/${locale}/admin`} className={styles.prefLink} onClick={onNavigate}>
              <span className={styles.prefLabel}>
                <MerchantIcon name="admin" size={18} />
                <span>{copy.adminConsole}</span>
              </span>
              <span className={styles.chevronFlip} aria-hidden="true">
                <MerchantIcon name="chevronEnd" size={18} />
              </span>
            </Link>
          ) : null}
        </div>
      </section>

      {csrf ? (
        <div className={styles.prefGroup}>
          <MerchantButton
            variant="destructive"
            fullWidth
            loading={signingOut}
            disabled={signingOut || !online}
            onClick={() => void handleSignOut()}
            data-merchant-v2="sign-out"
          >
            <MerchantIcon name="signOut" size={18} />
            <span>{signingOut ? copy.signingOut : copy.signOut}</span>
          </MerchantButton>
          {!online ? (
            <p role="status" className={styles.signOutError}>
              {offlineNotice}
            </p>
          ) : null}
          {signOutError && (online || signOutError !== offlineNotice) ? (
            <p role="alert" className={styles.signOutError}>
              {signOutError}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
