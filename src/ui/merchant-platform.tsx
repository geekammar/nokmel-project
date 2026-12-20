"use client";

import {
  createContext, useContext, useEffect, useId, useRef, useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import styles from "./merchant-platform.module.css";
import { useMerchantOnline } from "./merchant-online";
import { redactMerchantTabDrafts } from "./merchant-tab-privacy";
import { hasPendingStoreWrite, readCookie } from "./api";
import { CSRF_COOKIE } from "@/shared/cookies";
import type { Locale } from "@/i18n/locale";

type InstallEvent = Event & { prompt(): Promise<unknown> };
type InstallMode = "unavailable" | "manual" | "ios" | "native" | "installed";
const Install = createContext<{ mode: InstallMode; prompt(): Promise<void> } | null>(null);
const labels = {
  ar: {
    install: "تثبيت لوحة التاجر", help: "طريقة التثبيت على الهاتف",
    manual: "افتح قائمة المتصفح واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» إذا كان الخيار متاحًا. يمكنك الاستمرار في المتصفح.",
    ios: "في Safari، اضغط «مشاركة»، ثم «إضافة إلى الشاشة الرئيسية».",
    offline: "أنت غير متصل. انتظر عودة الاتصال قبل الحفظ أو الإرسال.",
    restored: "عاد الاتصال. راجع حالة أي عملية لم تتأكد نتيجتها قبل تكرارها.",
    update: "يتوفر إصدار آخر من اللوحة. أكمل عملك واحفظه قبل إعادة الفتح.",
    reopen: "إعادة فتح اللوحة", confirmReopen: "إعادة فتح اللوحة الآن؟ ستفقد أي تعديلات لم تحفظها.",
    waiting: "انتظر حتى تعرف نتيجة الحفظ أو الإرسال قبل إعادة فتح اللوحة.",
    dismiss: "إغلاق",
  },
  en: {
    install: "Install merchant dashboard", help: "How to install on your phone",
    manual: "In your browser menu, choose Install app or Add to Home Screen if available. You can keep using the browser.",
    ios: "In Safari, tap Share, then Add to Home Screen.",
    offline: "You’re offline. Wait for a connection before saving or sending.",
    restored: "Back online. Check the status of any unconfirmed action before trying it again.",
    update: "The dashboard version has changed. Finish and save your work before reopening it.",
    reopen: "Reopen dashboard", confirmReopen: "Reopen now? Changes you haven’t saved will be lost.",
    waiting: "Wait for the current save or send to finish before reopening the dashboard.",
    dismiss: "Dismiss",
  },
} as const;

function isAppleMobile() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function fallbackMode(): InstallMode {
  if (!window.isSecureContext) return "unavailable";
  if (window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone) return "installed";
  return isAppleMobile() ? "ios" : "manual";
}

export function MerchantPlatform({ locale, revision, children }: { locale: Locale; revision: string | null; children: ReactNode }) {
  const router = useRouter();
  const prompt = useRef<InstallEvent | null>(null);
  const [mode, setMode] = useState<InstallMode>("unavailable");
  const online = useMerchantOnline();
  // An RSC refresh after a rollout must not discard in-progress work. Offer a
  // fresh document only on explicit user action; the same check covers rollback.
  const [openedRevision] = useState(revision);
  const [serverRevision, setServerRevision] = useState<string | null>(null);
  const updateAvailable = !!openedRevision && (serverRevision ?? revision) !== openedRevision;
  const [reconnected, setReconnected] = useState(false);
  const copy = labels[locale];

  useEffect(() => {
    const display = window.matchMedia("(display-mode: standalone)");
    const update = () => setMode(fallbackMode());
    const capture = (event: Event) => {
      const install = event as InstallEvent;
      if (typeof install.prompt !== "function" || fallbackMode() === "installed") return;
      event.preventDefault();
      prompt.current = install;
      setMode("native");
    };
    const installed = () => { prompt.current = null; setMode("installed"); };
    update();
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", installed);
    display.addEventListener("change", update);
    return () => {
      prompt.current = null;
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", installed);
      display.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    const initialCsrf = readCookie(CSRF_COOKIE);
    let healthRequest: AbortController | null = null;
    const checkVersion = async () => {
      if (!openedRevision || healthRequest) return;
      const request = new AbortController();
      healthRequest = request;
      const timeout = window.setTimeout(() => request.abort(), 5000);
      try {
        // Public no-store health exists on the previous release too. A manifest
        // reinstall or a persistent worker is never required to roll back.
        const response = await fetch("/api/healthz", { cache: "no-store", credentials: "omit",
          signal: request.signal });
        if (response.ok) {
          const health: { sha?: unknown } = await response.json();
          if (typeof health.sha === "string" && /^[0-9a-f]{40}$/i.test(health.sha) && !request.signal.aborted) {
            setServerRevision(health.sha.toLowerCase());
          }
        }
      } catch { /* A missing health signal is never confirmation of a write. */ }
      finally { window.clearTimeout(timeout); healthRequest = null; }
    };
    const resume = () => {
      // Mutation outcomes are reconciled by the existing server writers. Never
      // queue/replay a form here or reload its inputs for a normal reconnect.
      if (initialCsrf !== readCookie(CSRF_COOKIE)) {
        redactMerchantTabDrafts();
        document.documentElement.style.visibility = "hidden";
        window.location.reload();
      } else if (navigator.onLine) {
        // Preserve authoritative membership/session checks even across versions.
        void checkVersion();
        router.refresh();
      }
    };
    const reconnect = () => { setReconnected(true); resume(); };
    const visible = () => { if (document.visibilityState === "visible") resume(); };
    const hideSnapshot = (event: PageTransitionEvent) => {
      if (event.persisted) document.documentElement.style.visibility = "hidden";
    };
    const restore = (event: PageTransitionEvent) => {
      // History restored a whole private document, not React state; require a
      // new authorized request before displaying that snapshot again.
      if (event.persisted) {
        if (initialCsrf !== readCookie(CSRF_COOKIE)) redactMerchantTabDrafts();
        window.location.reload();
      }
    };
    window.addEventListener("online", reconnect);
    window.addEventListener("pagehide", hideSnapshot);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visible);
    return () => {
      healthRequest?.abort();
      window.removeEventListener("online", reconnect);
      window.removeEventListener("pagehide", hideSnapshot);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [router, openedRevision]);

  async function askToInstall() {
    const event = prompt.current;
    if (!event) return;
    prompt.current = null; // One browser event can only be consumed once.
    setMode(fallbackMode());
    try { await event.prompt(); } catch { /* Browser help remains available. */ }
    // Only appinstalled/standalone are positive installation signals.
  }

  return <Install.Provider value={{ mode, prompt: askToInstall }}>
    {!online || reconnected || updateAvailable ? <aside className={styles.notice} role="status" aria-live="polite">
      {!online ? copy.offline : updateAvailable ? <>{copy.update}{" "}
        <button type="button" className="button button-secondary" onClick={() => {
          if (hasPendingStoreWrite()) { window.alert(copy.waiting); return; }
          if (window.confirm(copy.confirmReopen)) window.location.reload();
        }}>{copy.reopen}</button>
      </> : <>{copy.restored}{" "}
        <button type="button" className="button button-secondary" onClick={() => setReconnected(false)}>{copy.dismiss}</button>
      </>}
    </aside> : null}
    {children}
  </Install.Provider>;
}

/** Account menu only: no nag, first-order interruption or install tracking. */
export function MerchantInstallAction({ locale }: { locale: Locale }) {
  const install = useContext(Install);
  const [open, setOpen] = useState(false);
  const helpId = useId();
  if (!install || install.mode === "installed" || install.mode === "unavailable") return null;
  const copy = labels[locale];
  if (install.mode === "native") return <button type="button" className="button button-secondary" onClick={install.prompt}>{copy.install}</button>;
  return <div>
    <button type="button" className="button button-secondary" aria-expanded={open} aria-controls={helpId} onClick={() => setOpen(!open)}>{copy.help}</button>
    <p hidden={!open} id={helpId}>{install.mode === "ios" ? copy.ios : copy.manual}</p>
  </div>;
}
