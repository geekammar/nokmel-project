"use client";

import { useEffect, useRef, useState } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";

type Attempt = {
  id: string;
  expiresAt: string;
  managerLink: string | null;
  telegramUserId: string | null;
  telegramUsername: string | null;
  botUsername: string | null;
  expired?: boolean;
  recover?: boolean;
};

const POLL_MS = 4_000;

const labels = {
  ar: {
    storefront: "إنشاء بوت المتجر",
    merchant: "إنشاء بوت التاجر والإشعارات",
    open: "افتح البوت المدير في Telegram",
    waiting: "اضغط «بدء» في Telegram، ثم أنشئ البوت بالاسم المقترح.",
    link: "فتح البوت وتأكيد الربط",
    recover: "استكمال ربط البوت الموجود",
    confirm: "اضغط «بدء» في Telegram بنفس حسابك، ثم ارجع لتأكيد الربط.",
    created: "البوت جاهز للتأكيد",
    expired: "انتهت صلاحية المحاولة ولم يُربط البوت.",
    steps:
      "ابدأ محاولة جديدة ثم اتبع الخطوات: افتح البوت المدير في Telegram، اضغط «بدء»، أنشئ البوت بالاسم المقترح، ثم ارجع إلى هذه الشاشة لإكمال الربط.",
    newAttempt: "ابدأ محاولة جديدة",
  },
  en: {
    storefront: "Create storefront bot",
    merchant: "Create merchant notification bot",
    open: "Open the manager bot in Telegram",
    waiting: "Tap Start in Telegram, then create the bot using the suggested username.",
    link: "Open bot and verify",
    recover: "Resume linking existing bot",
    confirm: "Tap Start in Telegram using the same account, then return to confirm.",
    created: "Bot ready to verify",
    expired: "This attempt expired and the bot was not linked.",
    steps:
      "Start a new attempt, then: open the manager bot in Telegram, tap Start, create the bot with the suggested username, and come back here to finish linking.",
    newAttempt: "Start a new attempt",
  },
};

export function ManagedBotPanel({ storeId, purpose, csrf, locale, errors }: {
  storeId: string;
  purpose: "storefront" | "merchant";
  csrf: string;
  locale: "ar" | "en";
  errors: Record<string, string>;
}) {
  const copy = labels[locale];
  const endpoint = `/api/stores/${storeId}/managed-bots/${purpose}`;
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  // Latest state for the poll loop and resume events without re-running effects.
  const stateRef = useRef({ attempt, expired });
  const runPollRef = useRef<() => void>(() => {});
  useEffect(() => {
    stateRef.current = { attempt, expired };
    runPollRef.current();
  }, [attempt, expired]);

  // One server status read on load, on window focus and on visibilitychange to
  // visible. Polls while an attempt is awaiting Telegram creation, never
  // overlapping, never after unmount, and stops once the attempt expires.
  useEffect(() => {
    let disposed = false;
    let inflight = false;
    let timer: number | undefined;

    const clearTimer = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };

    async function read() {
      if (disposed || inflight) return;
      inflight = true;
      try {
        const result = await postJson<{ attempt: Attempt | null }>(endpoint, { action: "status" }, { csrf });
        if (disposed) return;
        setAttempt(result.attempt);
        setExpired(false);
        setError(null);
      } catch (caught) {
        if (disposed) return;
        if (caught instanceof ApiClientError && caught.code === "forbidden") {
          // The session ended or the owner lost access: never keep stale attempt data.
          setAttempt(null);
          setExpired(false);
        }
        setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      } finally {
        inflight = false;
      }
    }

    function run() {
      if (disposed) return;
      clearTimer();
      const live = stateRef.current.attempt;
      if (!live || live.expired || !live.managerLink || Date.parse(live.expiresAt) <= Date.now()) {
        return;
      }
      timer = window.setTimeout(async () => {
        if (disposed) return;
        const latest = stateRef.current.attempt;
        if (!latest || latest.expired || !latest.managerLink ||
            Date.parse(latest.expiresAt) <= Date.now()) return;
        if (document.visibilityState === "visible") await read();
        run();
      }, POLL_MS);
    }

    runPollRef.current = run;

    const resume = () => {
      if (disposed || document.visibilityState !== "visible") return;
      // Only live attempts are worth restoring; with no attempt there is no
      // state to refresh and reads would be noise.
      const live = stateRef.current.attempt;
      if (!live || live.expired) return;
      void read();
      run();
    };

    // Load / reload / new tab: read status from the server. Never starts an attempt.
    void (async () => {
      await read();
      if (disposed) return;
      setReady(true);
      run();
    })();

    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      runPollRef.current = () => {};
      clearTimer();
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [csrf, endpoint, errors]);

  // Local expiry: clear the attempt and surface the explicit new-attempt action.
  useEffect(() => {
    if (!attempt || attempt.expired || attempt.recover || attempt.botUsername) return;
    const remaining = Date.parse(attempt.expiresAt) - Date.now();
    const timer = window.setTimeout(() => {
      if (stateRef.current.attempt?.id === attempt.id) {
        setAttempt(null);
        setExpired(true);
      }
    }, Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [attempt]);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      if (attempt?.botUsername) {
        const { deepLink } = await postJson<{ deepLink: string | null }>(
          endpoint, { action: "provision", attemptId: attempt.id }, { csrf },
        );
        const link = deepLink ? URL.parse(deepLink) : null;
        if (link?.origin === "https://t.me") window.location.assign(link.href);
        else window.location.reload();
        return;
      }
      const result = await postJson<{ attempt: Attempt }>(endpoint, { action: "start" }, { csrf });
      setExpired(false);
      setAttempt(result.attempt);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  const serverExpired = attempt?.expired === true;
  const showExpired = serverExpired || (expired && !attempt);

  return (
    <div className="channel-state" aria-live="polite">
      {attempt?.managerLink ? (
        <>
          <p className="form-note">{copy.waiting}</p>
          <a className="button" href={attempt.managerLink} target="_blank" rel="noreferrer">
            {copy.open}
          </a>
        </>
      ) : (
        <>
          {attempt?.botUsername ? (
            <>
              <p className="form-success">
                {copy.created} <span dir="ltr">@{attempt.botUsername}</span>
              </p>
              <p className="form-note">{copy.confirm}</p>
              <p className="form-note" dir="ltr">
                {attempt.telegramUsername ? `@${attempt.telegramUsername} · ` : ""}
                {attempt.telegramUserId}
              </p>
            </>
          ) : null}
          {showExpired ? (
            <>
              <p className="form-error">{copy.expired}</p>
              <p className="form-note">{copy.steps}</p>
            </>
          ) : null}
          <button type="button" className="button" disabled={!ready || pending} onClick={submit}>
            {attempt?.botUsername ? (attempt.recover ? copy.recover : copy.link) : showExpired ? copy.newAttempt : copy[purpose]}
          </button>
        </>
      )}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
  );
}
