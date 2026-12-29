"use client";

import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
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
import "./merchant-v2/tokens.css";
import {
  MerchantInstallPanelV2,
  PlatformStatusBannerV2,
  ResumeShieldV2,
  SafeUpdateSheetV2,
  type InstallMode,
  type ResumeState,
} from "./merchant-v2/platform";

type InstallEvent = Event & {
  prompt(): Promise<unknown>;
  userChoice?: Promise<{ outcome?: "accepted" | "dismissed" }>;
};

const Install = createContext<{
  mode: InstallMode;
  dismissed: boolean;
  prompt(): Promise<void>;
} | null>(null);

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
  const [installDismissed, setInstallDismissed] = useState(false);
  const online = useMerchantOnline();
  // An RSC refresh after a rollout must not discard in-progress work. Offer a
  // fresh document only on explicit user action; the same check covers rollback.
  const [openedRevision] = useState(revision);
  const [serverRevision, setServerRevision] = useState<string | null>(null);
  const [dismissedRevision, setDismissedRevision] = useState<string | null>(null);
  const [updateSheetOpen, setUpdateSheetOpen] = useState(false);
  const activeServerRevision = serverRevision ?? revision;
  const revisionChanged = Boolean(
    openedRevision && activeServerRevision && activeServerRevision !== openedRevision,
  );
  const updateAvailable = revisionChanged && activeServerRevision !== dismissedRevision;
  const [reconnected, setReconnected] = useState(false);
  const [resumeState, setResumeState] = useState<ResumeState>("ready");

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
    const installed = () => {
      prompt.current = null;
      setInstallDismissed(false);
      setMode("installed");
    };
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
          setUpdateSheetOpen(false);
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
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice?.outcome === "dismissed") setInstallDismissed(true);
    } catch {
      /* Browser help remains available. */
    }
    // Only appinstalled/standalone are positive installation signals.
  }

  function handleConfirmReload() {
    if (hasPendingStoreWrite()) return;
    setUpdateSheetOpen(false);
    window.location.reload();
  }

  return (
    <Install.Provider value={{ mode, dismissed: installDismissed, prompt: askToInstall }}>
      {resumeState === "ready" ? (
        <PlatformStatusBannerV2
          locale={locale}
          online={online}
          updateAvailable={updateAvailable}
          reconnected={reconnected}
          onOpenUpdate={() => setUpdateSheetOpen(true)}
          onDeferUpdate={() => setDismissedRevision(activeServerRevision)}
          onDismissReconnected={() => setReconnected(false)}
        />
      ) : null}
      {resumeState === "ready" && updateAvailable ? (
        <SafeUpdateSheetV2
          locale={locale}
          open={updateSheetOpen}
          onClose={() => setUpdateSheetOpen(false)}
          onConfirmReload={handleConfirmReload}
        />
      ) : null}
      {resumeState !== "ready" ? (
        <ResumeShieldV2
          locale={locale}
          state={resumeState}
          online={online}
          onRetry={() => retryAccess.current()}
        />
      ) : null}
      <div className={styles.workspace} ref={workspace}>{children}</div>
    </Install.Provider>
  );
}

/** Account menu / Store chooser only: no nag, first-order interruption or install tracking. */
export function MerchantInstallAction({ locale }: { locale: Locale }) {
  const install = useContext(Install);
  if (!install) return null;
  return (
    <MerchantInstallPanelV2
      locale={locale}
      mode={install.mode}
      dismissed={install.dismissed}
      onPromptNative={install.prompt}
    />
  );
}
