"use client";

import {
  createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type ReactNode,
} from "react";
import styles from "./merchant-platform.module.css";
import { appearanceChanged, appearanceStorageKey } from "./appearance-preference";
import { useMerchantOnline } from "./merchant-online";
import { checkMerchantResume } from "./merchant-resume";
import { redactMerchantTabDrafts } from "./merchant-tab-privacy";
import { hasPendingStoreWrite, readCookie } from "./api";
import { CSRF_COOKIE } from "@/shared/cookies";
import type { Locale } from "@/i18n/locale";

type InstallEvent = Event & { prompt(): Promise<unknown> };
type InstallMode = "unavailable" | "manual" | "ios" | "native" | "installed";
type ResumeState = "ready" | "checking" | "offline" | "unverified";
const Install = createContext<{ mode: InstallMode; prompt(): Promise<void> } | null>(null);
const labels = {
  ar: {
    install: "تثبيت لوحة التاجر", help: "طريقة التثبيت على الهاتف",
    manual: "افتح قائمة المتصفح واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» إذا كان الخيار متاحًا. لو فتحت اللوحة من تيليجرام ولم تجد الخيار، افتح الرابط في متصفح هاتفك. التثبيت اختياري.",
    ios: "افتح الرابط في Safari، ثم اضغط «مشاركة» واختر «إضافة إلى الشاشة الرئيسية» إن كان الخيار متاحًا.",
    offline: "أنت غير متصل. انتظر عودة الاتصال قبل الحفظ أو الإرسال.",
    restored: "عاد الاتصال. راجع حالة أي عملية لم تتأكد نتيجتها قبل تكرارها.",
    update: "يتوفر إصدار آخر من اللوحة. أكمل عملك واحفظه قبل إعادة الفتح.",
    reopen: "إعادة فتح اللوحة", confirmReopen: "إعادة فتح اللوحة الآن؟ ستفقد أي تعديلات لم تحفظها.",
    waiting: "انتظر حتى تعرف نتيجة الحفظ أو الإرسال قبل إعادة فتح اللوحة.",
    dismiss: "إغلاق",
    checking: "جارٍ التأكد من إمكانية الوصول للمتجر.",
    resumeOffline: "اتصل بالإنترنت للعودة إلى اللوحة. لم تُرسل تغييراتك غير المحفوظة تلقائيًا.",
    unverified: "تعذّر التأكد من إمكانية الوصول للمتجر. تعديلاتك ما زالت موجودة في هذا التبويب.",
    retry: "حاول مرة أخرى",
  },
  en: {
    install: "Install merchant dashboard", help: "How to install on your phone",
    manual: "In your browser menu, choose Install app or Add to Home Screen if available. If you opened the dashboard in Telegram and don’t see the option, open the link in your phone’s browser. Installing is optional.",
    ios: "Open the link in Safari, tap Share, then choose Add to Home Screen if available.",
    offline: "You’re offline. Wait for a connection before saving or sending.",
    restored: "Back online. Check the status of any unconfirmed action before trying it again.",
    update: "The dashboard version has changed. Finish and save your work before reopening it.",
    reopen: "Reopen dashboard", confirmReopen: "Reopen now? Changes you haven’t saved will be lost.",
    waiting: "Wait for the current save or send to finish before reopening the dashboard.",
    dismiss: "Dismiss",
    checking: "Checking your access to the store.",
    resumeOffline: "Reconnect to return to the dashboard. Unsaved changes are not sent automatically.",
    unverified: "Couldn’t verify access. Your changes are still in this tab.",
    retry: "Try again",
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
  const retryAccess = useRef<() => void>(() => {});
  const workspace = useRef<HTMLDivElement>(null);
  const prompt = useRef<InstallEvent | null>(null);
  const [mode, setMode] = useState<InstallMode>("unavailable");
  const online = useMerchantOnline();
  // An RSC refresh after a rollout must not discard in-progress work. Offer a
  // fresh document only on explicit user action; the same check covers rollback.
  const [openedRevision] = useState(revision);
  const [serverRevision, setServerRevision] = useState<string | null>(null);
  const updateAvailable = !!openedRevision && (serverRevision ?? revision) !== openedRevision;
  const [reconnected, setReconnected] = useState(false);
  const [resumeState, setResumeState] = useState<ResumeState>("ready");
  const copy = labels[locale];

  // The localized root may replace its html attributes during a client-side
  // language switch without executing the initial document restoration script.
  // Reconcile before paint on merchant entry and on locale changes only.
  useLayoutEffect(() => {
    try {
      const mode = localStorage.getItem(appearanceStorageKey);
      const root = document.documentElement;
      const previous = root.dataset.merchantAppearance;
      if (mode === "light" || mode === "dark") root.dataset.merchantAppearance = mode;
      else delete root.dataset.merchantAppearance;
      if (previous !== root.dataset.merchantAppearance) {
        window.dispatchEvent(new Event(appearanceChanged));
      }
    } catch {
      // Storage may be unavailable. Leave the current page appearance intact.
    }
  }, [locale]);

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
    const isHidden = () => document.visibilityState === "hidden";
    let active = true;
    let reauthorizing = false;
    let current: AbortController | null = null;
    let retryTransportOnReconnect = false;

    const changeState = (next: ResumeState) => {
      // A hidden tab can be suspended before React is able to commit state.
      // Mask the mounted DOM synchronously; keep its draft and pending work.
      const view = workspace.current;
      if (view) {
        view.toggleAttribute("data-merchant-resume-hold", next !== "ready");
        view.inert = next !== "ready";
        // A native modal escapes ancestor inertness and blocks the retry
        // outside it even when visually hidden. Close the presentation, not
        // the mounted form: its draft/operation state remains in memory.
        if (next !== "ready") {
          for (const dialog of view.querySelectorAll<HTMLDialogElement>("dialog[open]")) dialog.close();
        }
      }
      setResumeState(next);
    };
    const stopCheck = () => {
      const previous = current;
      current = null;
      retryTransportOnReconnect = false;
      previous?.abort();
    };
    const reauthorizeDocument = () => {
      if (reauthorizing) return;
      stopCheck();
      redactMerchantTabDrafts();
      if (!navigator.onLine) {
        changeState("offline");
        return;
      }
      reauthorizing = true;
      changeState("checking");
      window.location.reload();
    };
    const resume = async (reconnecting = false) => {
      if (reauthorizing || isHidden()) return;
      if (initialCsrf !== readCookie(CSRF_COOKIE)) {
        reauthorizeDocument();
        return;
      }
      if (!navigator.onLine) {
        stopCheck();
        changeState("offline");
        return;
      }
      if (current) {
        retryTransportOnReconnect ||= reconnecting;
        return;
      }
      retryTransportOnReconnect = reconnecting;
      changeState("checking");
      const request = new AbortController();
      current = request;
      const path = window.location.pathname;
      const timeout = window.setTimeout(() => request.abort(), 5000);
      let retryPath = false;
      try {
        // Neither a visibility recheck nor a revision change replaces private
        // React state. Only verified access can reveal the mounted workspace.
        const result = await checkMerchantResume(fetch, path, openedRevision, request.signal, () =>
          retryTransportOnReconnect && active && current === request && !isHidden() &&
          navigator.onLine && window.location.pathname === path && initialCsrf === readCookie(CSRF_COOKIE),
        );
        if (!active || current !== request || isHidden()) return;
        if (initialCsrf !== readCookie(CSRF_COOKIE)) {
          reauthorizeDocument();
          return;
        }
        if (window.location.pathname !== path) {
          retryPath = true;
          return;
        }
        if (result.revision) setServerRevision(result.revision);
        if (result.access === "denied") {
          reauthorizeDocument();
          return;
        }
        changeState(!navigator.onLine ? "offline" : result.access === "allowed" ? "ready" : "unverified");
      } finally {
        window.clearTimeout(timeout);
        request.abort();
        if (current === request) {
          current = null;
          retryTransportOnReconnect = false;
          if (retryPath) void resume();
        }
      }
    };
    // Ordinary loss of connectivity does not hide currently visible inputs.
    // A suspended or restored document is different and needs reauthorization.
    const suspend = () => {
      if (reauthorizing) return;
      stopCheck();
      changeState(navigator.onLine ? "checking" : "offline");
    };
    retryAccess.current = () => { void resume(); };
    const reconnect = () => { setReconnected(true); void resume(true); };
    const visibility = () => {
      if (isHidden()) suspend();
      else void resume();
    };
    const hideSnapshot = (event: PageTransitionEvent) => {
      if (event.persisted) suspend();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void resume();
    };
    window.addEventListener("online", reconnect);
    window.addEventListener("pagehide", hideSnapshot);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      stopCheck();
      retryAccess.current = () => {};
      window.removeEventListener("online", reconnect);
      window.removeEventListener("pagehide", hideSnapshot);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [openedRevision]);

  async function askToInstall() {
    const event = prompt.current;
    if (!event) return;
    prompt.current = null; // One browser event can only be consumed once.
    setMode(fallbackMode());
    try { await event.prompt(); } catch { /* Browser help remains available. */ }
    // Only appinstalled/standalone are positive installation signals.
  }

  return <Install.Provider value={{ mode, prompt: askToInstall }}>
    {resumeState === "ready" && (!online || reconnected || updateAvailable) ? <aside className={styles.notice} role="status" aria-live="polite">
      {!online ? copy.offline : updateAvailable ? <>{copy.update}{" "}
        <button type="button" className="button button-secondary" onClick={() => {
          if (hasPendingStoreWrite()) { window.alert(copy.waiting); return; }
          if (window.confirm(copy.confirmReopen)) window.location.reload();
        }}>{copy.reopen}</button>
      </> : <>{copy.restored}{" "}
        <button type="button" className="button button-secondary" onClick={() => setReconnected(false)}>{copy.dismiss}</button>
      </>}
    </aside> : null}
    {resumeState !== "ready" ? <section className={styles.access} role="status">
      <p>{resumeState === "checking" ? copy.checking : resumeState === "offline" ? copy.resumeOffline : copy.unverified}</p>
      {resumeState !== "checking" ? <button type="button" className="button button-secondary" disabled={!online}
        onClick={() => retryAccess.current()}>{copy.retry}</button> : null}
    </section> : null}
    <div className={styles.workspace} ref={workspace}>{children}</div>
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
