"use client";

import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import styles from "./merchant-platform.module.css";
import { appearanceChanged, appearanceStorageKey } from "./appearance-preference";
import { useMerchantOnline } from "./merchant-online";
import { checkMerchantResume, merchantScopeFromPath } from "./merchant-resume";
import { redactMerchantTabDrafts } from "./merchant-tab-privacy";
import {
  clearAllUncertainOperations,
  getOtherScopeHoldSignature,
  hasOtherScopeUncertainOperation,
  hasPendingStoreWrite,
  hasUncertainOperation,
  readCookie,
} from "./api";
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

type RevisionState =
  | { status: "unchecked" }
  | { status: "known"; sha: string }
  | { status: "unknown" };

export function MerchantPlatform({ locale, revision, children }: { locale: Locale; revision: string | null; children: ReactNode }) {
  const pathname = usePathname();
  const currentScope = merchantScopeFromPath(pathname ?? "")?.storeId ?? null;
  const currentScopeRef = useRef<string | null>(currentScope);
  const retryAccess = useRef<() => void>(() => {});
  const workspace = useRef<HTMLDivElement>(null);
  const prompt = useRef<InstallEvent | null>(null);
  const updateTriggerRef = useRef<HTMLElement | null>(null);
  const [mode, setMode] = useState<InstallMode>("unavailable");
  const [installDismissed, setInstallDismissed] = useState(false);
  const online = useMerchantOnline();
  // An RSC refresh after a rollout must not discard in-progress work. Offer a
  // fresh document only on explicit user action; the same check covers rollback.
  // Explicitly separate "unchecked", "known", and "unknown" so a failed /healthz
  // check never keeps presenting a stale revision as current server truth.
  const [openedRevision] = useState(revision);
  const [revisionState, setRevisionState] = useState<RevisionState>({ status: "unchecked" });
  const [dismissedRevision, setDismissedRevision] = useState<string | null>(null);
  const [updateSheetOpen, setUpdateSheetOpen] = useState(false);
  const [sheetRevision, setSheetRevision] = useState<string | null>(null);
  const sheetRevisionRef = useRef<string | null>(null);
  const activeServerRevision =
    revisionState.status === "known"
      ? revisionState.sha
      : revisionState.status === "unchecked"
        ? revision
        : null;
  const revisionChanged = Boolean(
    openedRevision && activeServerRevision && activeServerRevision !== openedRevision,
  );
  const updateAvailable = revisionChanged && activeServerRevision !== dismissedRevision;
  const [reconnected, setReconnected] = useState(false);
  const [resumeState, setResumeState] = useState<ResumeState>("ready");
  const resumeStateRef = useRef<ResumeState>("ready");
  const isSheetVisible =
    updateSheetOpen &&
    resumeState === "ready" &&
    updateAvailable &&
    sheetRevision !== null &&
    sheetRevision === activeServerRevision;

  useEffect(() => {
    currentScopeRef.current = currentScope;
  }, [currentScope]);
  useEffect(() => {
    sheetRevisionRef.current = sheetRevision;
  }, [sheetRevision]);
  useEffect(() => {
    resumeStateRef.current = resumeState;
  }, [resumeState]);

  // The localized root may replace its html attributes during a client-side
  // language switch without executing the initial document restoration script.
  // Reconcile before paint on merchant entry and on locale changes only.
  useLayoutEffect(() => {
    try {
      const mode = localStorage.getItem(appearanceStorageKey);
      const root = document.documentElement;
      const previous = root.dataset.merchantAppearance;
      if (mode === "system") delete root.dataset.merchantAppearance;
      else root.dataset.merchantAppearance = mode === "dark" ? "dark" : "light";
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
          setSheetRevision(null);
        }
      }
      resumeStateRef.current = next;
      setResumeState(next);
    };
    const stopCheck = () => {
      const previous = current;
      current = null;
      previous?.abort();
    };
    const reauthorizeDocument = () => {
      if (reauthorizing) return;
      stopCheck();
      redactMerchantTabDrafts();
      // Security-driven reauthorization takes precedence over voluntary
      // recovery holds; clear memory-only holds before reloading document.
      clearAllUncertainOperations();
      setUpdateSheetOpen(false);
      setSheetRevision(null);
      if (!navigator.onLine) {
        changeState("offline");
        return;
      }
      reauthorizing = true;
      changeState("checking");
      window.location.reload();
    };
    const resume = async () => {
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
      if (current) return;
      changeState("checking");
      const request = new AbortController();
      current = request;
      const path = window.location.pathname;
      const timeout = window.setTimeout(() => request.abort(), 15_000);
      let retryPath = false;
      try {
        // Neither a visibility recheck nor a revision change replaces private
        // React state. Only verified access can reveal the mounted workspace.
        const result = await checkMerchantResume(fetch, path, openedRevision, request.signal, () =>
          active && current === request && !isHidden() &&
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
        if (result.revision) {
          setRevisionState({ status: "known", sha: result.revision });
          if (sheetRevisionRef.current && sheetRevisionRef.current !== result.revision) {
            setUpdateSheetOpen(false);
            setSheetRevision(null);
          }
          if (openedRevision && result.revision === openedRevision) {
            setUpdateSheetOpen(false);
            setSheetRevision(null);
          }
        } else {
          setRevisionState({ status: "unknown" });
          setUpdateSheetOpen(false);
          setSheetRevision(null);
        }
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
    const reconnect = () => { setReconnected(true); void resume(); };
    // Android may restore window focus after a failed visibility/online check
    // without emitting another connectivity event. Recover only a shielded
    // workspace, never recheck/mask a currently interactive ready document.
    const recoverOnFocus = () => {
      if (resumeStateRef.current === "unverified" || resumeStateRef.current === "offline") void resume();
    };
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
    window.addEventListener("focus", recoverOnFocus);
    window.addEventListener("pagehide", hideSnapshot);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      stopCheck();
      retryAccess.current = () => {};
      window.removeEventListener("online", reconnect);
      window.removeEventListener("focus", recoverOnFocus);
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

  function openUpdateSheet() {
    if (!online || resumeStateRef.current !== "ready" || !updateAvailable || !activeServerRevision) return;
    if (document.activeElement instanceof HTMLElement) {
      updateTriggerRef.current = document.activeElement;
    }
    setSheetRevision(activeServerRevision);
    setUpdateSheetOpen(true);
  }

  function closeUpdateSheet() {
    setUpdateSheetOpen(false);
    setSheetRevision(null);
    const trigger = updateTriggerRef.current;
    if (trigger && trigger.isConnected) {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }

  function handleConfirmReload(ackedOtherScopeSignature?: string) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (resumeStateRef.current !== "ready") return;
    if (hasPendingStoreWrite()) return;
    if (hasUncertainOperation(currentScopeRef.current)) return;
    if (
      hasOtherScopeUncertainOperation(currentScopeRef.current) &&
      ackedOtherScopeSignature !== getOtherScopeHoldSignature(currentScopeRef.current)
    ) {
      return;
    }
    setUpdateSheetOpen(false);
    setSheetRevision(null);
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
          onOpenUpdate={openUpdateSheet}
          onDeferUpdate={() => {
            setDismissedRevision(activeServerRevision);
            setUpdateSheetOpen(false);
            setSheetRevision(null);
          }}
          onDismissReconnected={() => setReconnected(false)}
        />
      ) : null}
      <SafeUpdateSheetV2
        locale={locale}
        open={isSheetVisible}
        online={online}
        resumeReady={resumeState === "ready"}
        scope={currentScope}
        onClose={closeUpdateSheet}
        onConfirmReload={handleConfirmReload}
      />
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
