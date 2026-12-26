"use client";

import { useEffect, useRef, useState } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { openNewManagedBotAttempt, openTelegramBot, telegramBotHref } from "./telegram-bot-link";

type Attempt = {
  id: string;
  expiresAt: string;
  managerLink: string | null;
  telegramUserId: string | null;
  telegramUsername: string | null;
  botUsername: string | null;
  expired?: boolean;
  recover?: boolean;
  canRecover?: boolean;
  recoveryPending?: boolean;
  recoveryUsername?: string;
};

const POLL_MS = 4_000;
const STATUS_TIMEOUT_MS = 15_000;

const labels = {
  ar: {
    storefront: "إنشاء بوت المتجر",
    merchant: "ربط مساعد متجرك",
    open: "متابعة في Telegram",
    waiting: "اضغط «بدء» في Telegram، ثم أنشئ البوت بالاسم المقترح. احتفظ باسم المستخدم المقترح دون تعديله.",
    link: "فتح البوت وتأكيد الربط",
    recover: "استكمال ربط البوت الموجود",
    recoverMerchant: "استكمال ربط المساعد الموجود",
    recoverHint: "تستأنف هذه الخطوة البوت نفسه المسجّل لهذا المتجر. لن يُنشأ بوت ثانٍ.",
    recoverHintMerchant: "تستأنف هذه الخطوة المساعد نفسه المسجّل لهذا المتجر. لن يُنشأ بوت ثانٍ.",
    returnHint: "ارجع هنا بعد الإنشاء. إذا لم يفتح التطبيق، اضغط متابعة في Telegram.",
    androidReturnHint: "ارجع هنا بعد الإنشاء، وسنتحقق من الربط تلقائيًا.",
    retryOpen: "لم يفتح Telegram؟",
    accountHint: "أكد الحساب المعروض أدناه. اسم المستخدم وحده ليس إثباتًا للربط.",
    confirm: "اضغط «بدء» في Telegram بنفس حسابك، ثم ارجع لتأكيد الربط.",
    created: "البوت جاهز للتأكيد",
    createdMerchant: "المساعد جاهز للتأكيد",
    expired: "انتهت صلاحية المحاولة ولم يُربط البوت.",
    steps:
      "ابدأ محاولة جديدة ثم اتبع الخطوات: افتح البوت المدير في Telegram، اضغط «بدء»، أنشئ البوت بالاسم المقترح دون تعديله، ثم ارجع إلى هذه الشاشة لإكمال الربط.",
    newAttempt: "ابدأ محاولة جديدة",
    checking: "جارٍ التحقق من حالة الربط…",
    checkingReason: "يتاح الزر بعد انتهاء التحقق من حالة الربط.",
    checkFailed: "تعذّر التحقق من حالة الربط، لذلك لم نبدأ محاولة جديدة.",
    retryCheck: "أعد التحقق",
    officialApp: "استخدم تطبيق Telegram الرسمي، وليس Telegram X.",
  },
  en: {
    storefront: "Create storefront bot",
    merchant: "Connect Merchant Assistant",
    open: "Continue in Telegram",
    waiting: "Tap Start in Telegram, then create the bot using the suggested username. Keep the suggested username unchanged.",
    link: "Open bot and verify",
    recover: "Resume linking the existing bot",
    recoverMerchant: "Resume linking the existing assistant",
    recoverHint: "This resumes the same bot already recorded for this store. It will not create a second bot.",
    recoverHintMerchant: "This resumes the same assistant already recorded for this store. It will not create a second bot.",
    returnHint: "Return here after creation. If the app did not open, tap Continue in Telegram.",
    androidReturnHint: "Return here after creation; we will check the connection automatically.",
    retryOpen: "Telegram did not open?",
    accountHint: "Confirm the account shown below. A username alone is not proof of the connection.",
    confirm: "Tap Start in Telegram using the same account, then return to confirm.",
    created: "Bot ready to verify",
    createdMerchant: "Assistant ready to verify",
    expired: "This attempt expired and the bot was not linked.",
    steps:
      "Start a new attempt, then: open the manager bot in Telegram, tap Start, create the bot with the suggested username unchanged, and come back here to finish linking.",
    newAttempt: "Start a new attempt",
    checking: "Checking the link status…",
    checkingReason: "The button becomes available once the link status check finishes.",
    checkFailed: "We couldn't check the link status, so no new attempt was started.",
    retryCheck: "Check again",
    officialApp: "Use the official Telegram app, not Telegram X.",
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
  const createdLabel = purpose === "merchant" ? copy.createdMerchant : copy.created;
  const recoverLabel = purpose === "merchant" ? copy.recoverMerchant : copy.recover;
  const recoverHint = purpose === "merchant" ? copy.recoverHintMerchant : copy.recoverHint;
  const endpoint = `/api/stores/${storeId}/managed-bots/${purpose}`;
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [recoveryUsername, setRecoveryUsername] = useState("");
  const mutationRef = useRef(0);
  const busyRef = useRef(false);
  const mountedRef = useRef(false);
  const readRef = useRef<() => Promise<boolean>>(async () => false);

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
    mountedRef.current = true;
    let inflight = false;
    let timer: number | undefined;

    const clearTimer = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };

    async function read(): Promise<boolean> {
      if (disposed || inflight || busyRef.current) return false;
      const fence = mutationRef.current;
      inflight = true;
      try {
        const result = await postJson<{ attempt: Attempt | null }>(
          endpoint, { action: "status" }, { csrf, timeoutMs: STATUS_TIMEOUT_MS },
        );
        if (disposed || fence !== mutationRef.current) return false;
        setAttempt(result.attempt);
        setExpired(false);
        setError(null);
        setCheckFailed(false);
        return true;
      } catch (caught) {
        if (disposed || fence !== mutationRef.current) return false;
        if (caught instanceof ApiClientError && caught.code === "forbidden") {
          // The session ended or the owner lost access: never keep stale attempt data.
          setAttempt(null);
          setExpired(false);
        }
        setCheckFailed(true);
        setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
        return false;
      } finally {
        inflight = false;
      }
    }
    readRef.current = read;

    function run() {
      if (disposed) return;
      clearTimer();
      const live = stateRef.current.attempt;
      if (!live || live.expired || (!live.managerLink && !live.recoveryPending) || Date.parse(live.expiresAt) <= Date.now()) {
        return;
      }
      timer = window.setTimeout(async () => {
        if (disposed) return;
        const latest = stateRef.current.attempt;
        if (!latest || latest.expired || (!latest.managerLink && !latest.recoveryPending) ||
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
      if (!live || live.expired) { void read(); return; }
      void read();
      run();
    };

    // Load / reload / new tab: read status from the server. Never starts an attempt.
    void (async () => {
      const ok = await read();
      if (disposed) return;
      setCheckFailed(!ok);
      setReady(true);
      run();
    })();

    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      mountedRef.current = false;
      mutationRef.current += 1;
      runPollRef.current = () => {};
      readRef.current = async () => false;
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
        void readRef.current();
        setExpired(true);
      }
    }, Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [attempt]);

  async function retryCheck() {
    setPending(true);
    try {
      await readRef.current();
    } finally {
      setPending(false);
    }
  }

  async function submit() {
    if (!ready || checkFailed || busyRef.current) return;
    busyRef.current = true;
    const fence = ++mutationRef.current;
    setPending(true);
    setError(null);
    try {
      if (attempt?.botUsername) {
        const { deepLink } = await postJson<{ deepLink: string | null }>(
          endpoint, { action: "provision", attemptId: attempt.id }, { csrf },
        );
        if (!mountedRef.current || fence !== mutationRef.current) return;
        if (!deepLink || !openTelegramBot(deepLink)) window.location.reload();
        return;
      }
      const result = await postJson<{ attempt: Attempt }>(endpoint, { action: "start" }, { csrf });
      if (!mountedRef.current || fence !== mutationRef.current) return;
      setExpired(false);
      setAttempt(result.attempt);
      // Both roles use the same official-app handoff on the initial Android tap.
      // The existing attempt remains resumable if Android blocks the launch.
      openNewManagedBotAttempt(result.attempt.managerLink);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  }

  async function recoverExisting() {
    if (!attempt || !ready || checkFailed || busyRef.current || !recoveryUsername.trim()) return;
    busyRef.current = true;
    const fence = ++mutationRef.current;
    setPending(true);
    setError(null);
    try {
      const result = await postJson<{ attempt: Attempt }>(endpoint, {
        action: "recover-existing", attemptId: attempt.id, username: recoveryUsername,
      }, { csrf });
      if (!mountedRef.current || fence !== mutationRef.current) return;
      setExpired(false);
      setAttempt(result.attempt);
      setRecoveryUsername("");
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  }

  const managerHref = attempt?.managerLink ? telegramBotHref(attempt.managerLink) : null;
  const serverExpired = attempt?.expired === true;
  const showExpired = serverExpired || (expired && !attempt);

  return (
    <div className="channel-state" aria-live="polite">
      {attempt?.recoveryPending && !attempt.expired && !checkFailed ? (
        <>
          <p className="form-note" dir="ltr">@{attempt.recoveryUsername}</p>
          <p className="form-note">{locale === "ar" ? "لا تنشئ بوتًا جديدًا. افتح BotFather من الحساب الذي أنشأ المساعد غير المرتبط، وجدّد التوكن لهذا البوت فقط لإرسال تحديث الملكية. لا ترسل التوكن إلى أحد. ثم ارجع هنا." : "Do not create another bot. From the original account, open BotFather and regenerate the token only for this unlinked bot to trigger a manager update. Do not share the token. Then return here."}</p>
          <button className="button button-secondary" type="button" disabled={pending} onClick={retryCheck}>{copy.retryCheck}</button>
        </>
      ) : attempt?.managerLink && !checkFailed && !attempt.expired ? (
        <>
          <p className="form-note">{purpose === "merchant" ? (locale === "ar" ? "اضغط بدء في Telegram ثم إنشاء البوت." : "Tap Start in Telegram, then Create Bot.") : copy.waiting}</p>
          <p className="form-note">{managerHref?.startsWith("intent:") ? copy.androidReturnHint : copy.returnHint}</p>
          {purpose === "merchant" ? <>
            {attempt.telegramUsername ? <p className="form-note" dir="ltr">@{attempt.telegramUsername}</p> : null}
            <p className="form-note">{locale === "ar" ? "يمكنك تعديل الاسم واسم المستخدم. بعد الإنشاء عد إلى نكمل لتأكيد الحساب والبوت." : "You may edit the name and username. Return to Nokmel to confirm the account and bot."}</p>
            {!managerHref?.startsWith("intent:") ? <button type="button" className="button button-secondary" disabled={pending} onClick={retryCheck}>{locale === "ar" ? "أنشأت البوت — تحقق الآن" : "I've created the bot — check now"}</button> : null}
          </> : null}
          <p className="form-note">{copy.officialApp}</p>
          {managerHref?.startsWith("intent:") ? (
            <details key={attempt.id}>
              <summary>{copy.retryOpen}</summary>
              <a className="button button-secondary" href={managerHref} rel="noreferrer">{copy.open}</a>
            </details>
          ) : managerHref ? (
            <a className="button" href={managerHref} target={purpose === "storefront" ? "_blank" : undefined} rel="noreferrer">
              {copy.open}
            </a>
          ) : <p className="form-error" role="alert">{copy.checkFailed}</p>}
        </>
      ) : (
        <>
          {attempt?.botUsername ? (
            <>
              <p className="form-success">
                {createdLabel} <span dir="ltr">@{attempt.botUsername}</span>
              </p>
              {attempt.recover ? <p className="form-note">{recoverHint}</p> : null}
              <p className="form-note">{copy.confirm}</p>
              <p className="form-note" dir="ltr">
                {attempt.telegramUsername ? `@${attempt.telegramUsername} · ` : ""}
                {attempt.telegramUserId}
              </p>
              <p className="form-note">{copy.accountHint}</p>
            </>
          ) : null}
          {showExpired ? (
            <>
              <p className="form-error">{copy.expired}</p>
              <p className="form-note">{purpose === "merchant" ? (locale === "ar" ? "إذا كنت أنشأت مساعدًا بالفعل، استعده من الخيار أدناه. أو ابدأ محاولة جديدة إن لم تنشئ بوتًا." : "If you already created an assistant, recover it below. Otherwise start a new attempt.") : copy.steps}</p>
            </>
          ) : null}
          {!ready ? (
            <p className="form-note" id={`managed-${purpose}-checking`} role="status" aria-busy="true">
              {copy.checking} {copy.checkingReason}
            </p>
          ) : null}
          {ready && checkFailed ? (
            <>
              <p className="form-note">{copy.checkFailed}</p>
              <button
                type="button"
                className="button button-secondary"
                disabled={pending}
                aria-busy={pending ? true : undefined}
                onClick={retryCheck}
              >
                {copy.retryCheck}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button"
              disabled={!ready || pending}
              aria-busy={!ready || pending ? true : undefined}
              aria-describedby={!ready ? `managed-${purpose}-checking` : undefined}
              onClick={submit}
            >
              {attempt?.botUsername ? (attempt.recover ? recoverLabel : copy.link) : showExpired ? copy.newAttempt : copy[purpose]}
            </button>
          )}
        </>
      )}
      {purpose === "merchant" && attempt?.canRecover && !attempt.recoveryPending && !checkFailed ? (
        <details>
          <summary>{locale === "ar" ? "أنشأت مساعدًا بالفعل ولم يظهر؟" : "Already created an assistant that is missing?"}</summary>
          <label className="form-note" htmlFor="merchant-recovery-username">{locale === "ar" ? "اسم المستخدم الحالي للبوت" : "Current bot username"}</label>
          <input id="merchant-recovery-username" dir="ltr" value={recoveryUsername} onChange={(event) => setRecoveryUsername(event.target.value)} placeholder="@my_assistant_bot" />
          <button className="button button-secondary" type="button" disabled={pending || !recoveryUsername.trim()} onClick={recoverExisting}>{locale === "ar" ? "استعادة المساعد الموجود" : "Recover existing assistant"}</button>
        </details>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
  );
}
