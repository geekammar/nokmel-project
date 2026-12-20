"use client";

import {
  createContext, useContext, useEffect, useId, useRef, useState,
  type ReactNode, useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import { readCookie } from "./api";
import { CSRF_COOKIE } from "@/shared/cookies";
import type { Locale } from "@/i18n/locale";

type InstallEvent = Event & { prompt(): Promise<unknown> };
type InstallMode = "unavailable" | "manual" | "ios" | "native" | "installed";
const Install = createContext<{ mode: InstallMode; prompt(): Promise<void> } | null>(null);
const labels = {
  ar: {
    install: "تثبيت لوحة التاجر", help: "إضافة إلى الشاشة الرئيسية",
    manual: "افتح قائمة المتصفح واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» إذا كان الخيار متاحًا. يمكنك الاستمرار في المتصفح.",
    ios: "في Safari، اضغط «مشاركة»، ثم «إضافة إلى الشاشة الرئيسية».",
    offline: "أنت غير متصل. انتظر عودة الاتصال قبل الحفظ أو الإرسال.",
    restored: "عاد الاتصال. راجع حالة أي عملية لم تتأكد نتيجتها قبل تكرارها.",
    dismiss: "إغلاق",
  },
  en: {
    install: "Install merchant dashboard", help: "Add to Home Screen",
    manual: "In your browser menu, choose Install app or Add to Home Screen if available. You can keep using the browser.",
    ios: "In Safari, tap Share, then Add to Home Screen.",
    offline: "You’re offline. Wait for a connection before saving or sending.",
    restored: "Back online. Check the status of any unconfirmed action before trying it again.",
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

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function MerchantPlatform({ locale, children }: { locale: Locale; children: ReactNode }) {
  const router = useRouter();
  const prompt = useRef<InstallEvent | null>(null);
  const [mode, setMode] = useState<InstallMode>("unavailable");
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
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
    const resume = () => {
      // Mutation outcomes are reconciled by the existing server writers. Never
      // queue/replay a form here or reload its inputs for a normal reconnect.
      if (initialCsrf !== readCookie(CSRF_COOKIE)) window.location.reload();
      else if (navigator.onLine) router.refresh();
    };
    const reconnect = () => { setReconnected(true); resume(); };
    const visible = () => { if (document.visibilityState === "visible") resume(); };
    const hideSnapshot = (event: PageTransitionEvent) => {
      if (event.persisted) document.documentElement.style.visibility = "hidden";
    };
    const restore = (event: PageTransitionEvent) => {
      // History restored a whole private document, not React state; require a
      // new authorized request before displaying that snapshot again.
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("online", reconnect);
    window.addEventListener("pagehide", hideSnapshot);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("online", reconnect);
      window.removeEventListener("pagehide", hideSnapshot);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [router]);

  async function askToInstall() {
    const event = prompt.current;
    if (!event) return;
    prompt.current = null; // One browser event can only be consumed once.
    setMode(fallbackMode());
    try { await event.prompt(); } catch { /* Browser help remains available. */ }
    // Only appinstalled/standalone are positive installation signals.
  }

  return <Install.Provider value={{ mode, prompt: askToInstall }}>
    {!online || reconnected ? <aside className="panel" role="status">
      {!online ? copy.offline : <>{copy.restored}{" "}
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
