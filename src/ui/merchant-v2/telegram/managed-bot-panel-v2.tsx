"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import {
  ApiClientError,
  canReloadSafely,
  clearUncertainOperation,
  getUncertainEpoch,
  hasUncertainHoldId,
  isUncertainTransportError,
  postJson,
  postReadOnlyManagedBotStatus,
  subscribeUncertainOperations,
} from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { useMerchantOnline } from "@/ui/merchant-online";
import { managedCreationHref, openNewManagedBotAttempt, openTelegramBot, telegramBotHref } from "@/ui/telegram-bot-link";
import { MerchantIcon, MerchantNotice } from "../index";
import type { ManagedBotAttemptDto } from "./types";
import styles from "./telegram.module.css";

const POLL_MS = 4_000;
const STATUS_TIMEOUT_MS = 15_000;

const labels = {
  ar: {
    storefront: "إنشاء بوت المتجر",
    merchant: "إنشاء بوت مساعد التاجر",
    open: "متابعة في Telegram",
    waiting: "افتح Telegram واضغط «بدء». يمكنك تعديل الاسم والمعرّف المقترحين قبل الإنشاء.",
    link: "فتح البوت وتأكيد الربط",
    recover: "استكمال ربط البوت الموجود",
    recoverMerchant: "استكمال ربط المساعد الموجود",
    accountHint: "أكد حساب Telegram:",
    confirm: "افتح البوت واضغط بدء لإكمال الربط.",
    created: "البوت جاهز للتأكيد",
    createdMerchant: "المساعد جاهز للتأكيد",
    expired: "لم يكتمل الربط.",
    newAttempt: "إعادة المحاولة",
    checking: "جارٍ التحقق من حالة الربط…",
    checkFailed: "تعذّر التحقق من الربط.",
    retryCheck: "أعد التحقق",
  },
  en: {
    storefront: "Create storefront bot",
    merchant: "Create Merchant Assistant",
    open: "Continue in Telegram",
    waiting: "Open Telegram and tap Start. You can edit the suggested name and username before creating the bot.",
    link: "Open bot and verify",
    recover: "Resume linking the existing bot",
    recoverMerchant: "Resume linking the existing assistant",
    accountHint: "Confirm Telegram account:",
    confirm: "Open the bot and tap Start to finish linking.",
    created: "Bot ready to verify",
    createdMerchant: "Assistant ready to verify",
    expired: "Linking was not completed.",
    newAttempt: "Try again",
    checking: "Checking the link status…",
    checkFailed: "Could not check the connection.",
    retryCheck: "Check again",
  },
} as const;

/**
 * M74 / M75 / M76 / M79 — Rebuilt Managed Bot lifecycle panel.
 * Reuses POST /api/stores/:storeId/managed-bots/:purpose verbatim.
 * - Explicit start only (never auto-starts or auto-provisions on mount/reload/return/reconnect).
 * - Semantic status read on mount, window focus, visibilitychange, reconnect, and bounded polling.
 * - Offline blocks all mutations via useMerchantOnline().
 * - Emits onAttemptChange so M73 Hub stays synchronized without page reloads.
 */
export function ManagedBotPanelV2({
  storeId,
  purpose,
  csrf,
  locale,
  errors,
  v2Copy,
  onAttemptChange,
}: {
  storeId: string;
  purpose: "storefront" | "merchant";
  csrf: string;
  locale: Locale;
  errors: Record<string, string>;
  v2Copy: MerchantV2TelegramCopy;
  onAttemptChange?: (attempt: ManagedBotAttemptDto | null) => void;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const copy = labels[locale];
  const createdLabel = purpose === "merchant" ? copy.createdMerchant : copy.created;
  const recoverLabel = purpose === "merchant" ? copy.recoverMerchant : copy.recover;
  const endpoint = `/api/stores/${storeId}/managed-bots/${purpose}`;
  const [attempt, setAttempt] = useState<ManagedBotAttemptDto | null>(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [switchId, setSwitchId] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [recoveryUsername, setRecoveryUsername] = useState("");
  const mutationRef = useRef(0);
  const busyRef = useRef(false);
  const mountedRef = useRef(false);
  const readRef = useRef<() => Promise<boolean>>(async () => false);
  const onAttemptChangeRef = useRef(onAttemptChange);
  const prevOnlineRef = useRef(online);

  useEffect(() => {
    onAttemptChangeRef.current = onAttemptChange;
  }, [onAttemptChange]);

  const applyAttempt = (next: ManagedBotAttemptDto | null) => {
    setAttempt(next);
    onAttemptChangeRef.current?.(next);
  };

  const stateRef = useRef({ attempt, expired });
  const runPollRef = useRef<() => void>(() => {});
  useEffect(() => {
    stateRef.current = { attempt, expired };
    runPollRef.current();
  }, [attempt, expired]);

  // On reconnect: perform a read-only status check, never an auto-mutation.
  useEffect(() => {
    if (!prevOnlineRef.current && online && ready) {
      void readRef.current();
    }
    prevOnlineRef.current = online;
  }, [online, ready]);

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
        // F-004: Verified strictly read-only (`start === false` performs zero DB writes
        // and zero Telegram calls). Narrow helper prevents false pending warnings in M89.
        const result = await postReadOnlyManagedBotStatus<{ attempt: ManagedBotAttemptDto | null }>(
          storeId,
          purpose,
          { csrf, timeoutMs: STATUS_TIMEOUT_MS },
        );
        if (disposed || fence !== mutationRef.current) return false;
        applyAttempt(result.attempt);
        setExpired(false);
        setError(null);
        setCheckFailed(false);
        return true;
      } catch (caught) {
        if (disposed || fence !== mutationRef.current) return false;
        if (caught instanceof ApiClientError && caught.code === "forbidden") {
          applyAttempt(null);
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
      if (
        !live ||
        live.expired ||
        (!live.managerLink && !live.recoveryPending) ||
        Date.parse(live.expiresAt) <= Date.now()
      ) {
        return;
      }
      timer = window.setTimeout(async () => {
        if (disposed) return;
        const latest = stateRef.current.attempt;
        if (
          !latest ||
          latest.expired ||
          (!latest.managerLink && !latest.recoveryPending) ||
          Date.parse(latest.expiresAt) <= Date.now()
        ) {
          return;
        }
        if (document.visibilityState === "visible" && navigator.onLine) await read();
        run();
      }, POLL_MS);
    }

    runPollRef.current = run;

    const resume = () => {
      if (disposed || document.visibilityState !== "visible" || !navigator.onLine) return;
      const live = stateRef.current.attempt;
      if (!live || live.expired) {
        void read();
        return;
      }
      void read();
      run();
    };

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
  }, [csrf, endpoint, errors, purpose, storeId]);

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
    if (!online || busyRef.current) return;
    setPending(true);
    try {
      await readRef.current();
    } finally {
      if (mountedRef.current) setPending(false);
    }
  }

  const holdId = `managed-bot:${storeId}:${purpose}`;
  const recoverHoldId = `managed-bot:${storeId}:${purpose}:recover`;
  const [hasManagedHold, setHasManagedHold] = useState(
    () => hasUncertainHoldId(holdId) || hasUncertainHoldId(recoverHoldId),
  );

  useEffect(() => {
    const sync = () =>
      setHasManagedHold(hasUncertainHoldId(holdId) || hasUncertainHoldId(recoverHoldId));
    sync();
    return subscribeUncertainOperations(sync);
  }, [holdId, recoverHoldId]);

  async function dismissManagedHold() {
    if (!online || busyRef.current) return;
    setPending(true);
    const epoch = getUncertainEpoch();
    try {
      if (await readRef.current()) {
        clearUncertainOperation(holdId, epoch);
        clearUncertainOperation(recoverHoldId, epoch);
      }
    } finally {
      if (mountedRef.current) setPending(false);
    }
  }

  async function submit() {
    if (!online || !ready || checkFailed || busyRef.current) return;
    busyRef.current = true;
    const fence = ++mutationRef.current;
    const startEpoch = getUncertainEpoch();
    setPending(true);
    setError(null);
    try {
      if (attempt?.botUsername || attempt?.candidateUsername) {
        const { deepLink } = await postJson<{ deepLink: string | null }>(
          endpoint,
          { action: "provision", attemptId: attempt.id, ...(attempt.candidateUsername ? { candidateUsername: attempt.candidateUsername } : {}) },
          {
            csrf,
            uncertainHold: { id: holdId, scope: storeId, domain: "telegram" },
          },
        );
        if (startEpoch !== getUncertainEpoch()) return;
        clearUncertainOperation(holdId, startEpoch);
        if (!mountedRef.current || fence !== mutationRef.current) return;
        if (!deepLink || !openTelegramBot(deepLink)) {
          // Never force a full-document reload over any pending write or unresolved
          // hold (this store or another store). Read current status, and refresh
          // server props via router.refresh() only when no other work is active.
          if (canReloadSafely(storeId)) router.refresh();
          void readRef.current();
        }
        return;
      }
      const result = await postJson<{ attempt: ManagedBotAttemptDto }>(
        endpoint,
        { action: "start" },
        {
          csrf,
          uncertainHold: { id: holdId, scope: storeId, domain: "telegram" },
        },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      clearUncertainOperation(holdId, startEpoch);
      if (!mountedRef.current || fence !== mutationRef.current) return;
      setExpired(false);
      applyAttempt(result.attempt);
      if (!result.attempt.canSwitch && !result.attempt.switching) openNewManagedBotAttempt(result.attempt.managerLink);
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      if (!isUncertainTransportError(caught)) clearUncertainOperation(holdId, startEpoch);
      if (mountedRef.current && fence === mutationRef.current) {
        setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  }

  async function recoverExisting(known = false) {
    if (!online || !attempt || !ready || checkFailed || busyRef.current ||
        (known ? !attempt.knownRecoveryUsername : !recoveryUsername.trim())) return;
    busyRef.current = true;
    const fence = ++mutationRef.current;
    const startEpoch = getUncertainEpoch();
    setPending(true);
    setError(null);
    let verifyAfter = false;
    try {
      const result = await postJson<{ attempt: ManagedBotAttemptDto | null }>(
        endpoint,
        known ? { action: "recover-known", attemptId: attempt.id } : {
          action: "recover-existing",
          attemptId: attempt.id,
          username: recoveryUsername,
        },
        {
          csrf,
          uncertainHold: { id: recoverHoldId, scope: storeId, domain: "telegram" },
        },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      clearUncertainOperation(recoverHoldId, startEpoch);
      if (!mountedRef.current || fence !== mutationRef.current) return;
      setExpired(false);
      applyAttempt(result.attempt);
      setRecoveryUsername("");
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      verifyAfter = isUncertainTransportError(caught);
      if (!verifyAfter) clearUncertainOperation(recoverHoldId, startEpoch);
      if (mountedRef.current && fence === mutationRef.current) {
        setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setPending(false);
        if (verifyAfter) void readRef.current();
      }
    }
  }

  async function changeAttempt(switchAccount = false) {
    if (!online || !ready || !attempt || checkFailed || busyRef.current) return;
    busyRef.current = true;
    const fence = ++mutationRef.current;
    const startEpoch = getUncertainEpoch();
    setPending(true);
    setError(null);
    let verifyAfter = false;
    try {
      const result = await postJson<{ attempt: ManagedBotAttemptDto | null }>(
        endpoint, switchAccount ? { action: "switch-account", attemptId: attempt.id, confirm: true }
          : { action: "cancel", attemptId: attempt.id },
        { csrf, uncertainHold: { id: holdId, scope: storeId, domain: "telegram" } },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      clearUncertainOperation(holdId, startEpoch);
      clearUncertainOperation(recoverHoldId, startEpoch);
      if (!mountedRef.current || fence !== mutationRef.current) return;
      setExpired(false);
      setRecoveryUsername("");
      applyAttempt(result.attempt);
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      verifyAfter = isUncertainTransportError(caught);
      if (mountedRef.current && fence === mutationRef.current) {
        setError(switchAccount && caught instanceof ApiClientError && caught.code === "conflict"
          ? (locale === "ar" ? "تعذّر التبديل. راجع البوتات المرتبطة والمحاولات الأخرى أو ابدأ محاولة جديدة إذا انتهت المهلة." : "Cannot switch. Check connected bots and other attempts, or restart if expired.")
          : errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setPending(false);
        if (verifyAfter) void readRef.current();
      }
    }
  }

  const managerHref = attempt?.managerLink ? telegramBotHref(attempt.managerLink) : null;
  const creationHref = attempt?.managerLink && attempt.creationUsername && !expired && online && !pending
    ? managedCreationHref(attempt.managerLink, attempt.creationUsername) : null;
  const serverExpired = attempt?.expired === true;
  const showExpired = serverExpired || (expired && !attempt);
  const knownRecovery = !attempt?.botUsername && attempt?.knownRecoveryUsername;

  return (
    <div
      className={`channel-state ${styles.stateStack}`}
      aria-live="polite"
      data-merchant-v2={`managed-bot-${purpose}`}
    >
      {knownRecovery && attempt && !checkFailed ? (
        <div className={styles.stateStack} data-merchant-v2="m76-known-recovery">
          <p className={styles.assistantIdentity} dir="ltr">@{knownRecovery}</p>
          <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info">
            {attempt.knownRecoveryRequested
              ? locale === "ar" ? "ننتظر تأكيد Telegram. سنحدّث حالة الربط تلقائيًا." : "Waiting for Telegram confirmation. Status updates automatically."
              : locale === "ar" ? "وجدنا البوت السابق. استكمل ربطه دون إنشاء بوت آخر. قد يجدّد نكمل رمز الوصول آليًا للتحقق." : "We found the existing bot. Resume linking without creating another bot. Nokmel may refresh its access token to verify it."}
          </MerchantNotice>
          <div className={styles.actionRow}>
            {!attempt.knownRecoveryRequested || attempt.expired ? (
              <button className={`button ${styles.actionBtn} ${styles.actionPrimary}`} type="button"
                disabled={!online || pending || !ready} onClick={() => void recoverExisting(true)}
                data-merchant-v2="m76-resume-known">
                {attempt.knownRecoveryRequested ? copy.retryCheck : recoverLabel}
              </button>
            ) : (
              <button className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`} type="button"
                disabled={!online || pending} onClick={retryCheck}>
                <MerchantIcon name="refresh" size={16} />
                <span>{copy.retryCheck}</span>
              </button>
            )}
          </div>
          {attempt.knownRecoveryRequested && !attempt.expired ? (
            <details className={styles.disclosure}>
              <summary className={styles.disclosureSummary}>
                {locale === "ar" ? "لم يصل التأكيد؟ خيارات الاستعادة" : "No confirmation? Recovery options"}
              </summary>
              <div className={styles.disclosureBody}>
                <p className={styles.mutedText}>{v2Copy.recoveryPendingNote}</p>
              </div>
            </details>
          ) : null}
        </div>
      ) : attempt?.recoveryPending && !attempt.expired && !checkFailed ? (
        <div className={styles.stateStack} data-merchant-v2="m76-recovery-pending">
          <p className={styles.assistantIdentity} dir="ltr">
            @{attempt.recoveryUsername}
          </p>
          <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info">
            {v2Copy.recoveryPendingNote}
          </MerchantNotice>
          <div className={styles.actionRow}>
            <button
              className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
              type="button"
              disabled={!online || pending}
              onClick={retryCheck}
            >
              <MerchantIcon name="refresh" size={16} />
              <span>{copy.retryCheck}</span>
            </button>
          </div>
        </div>
      ) : attempt?.managerLink && !attempt.candidateUsername && !checkFailed && !attempt.expired ? (
        <div className={styles.stateStack} data-merchant-v2={`m75-waiting-${purpose}`}>
          <ol className={styles.stepsList}>
            <li className={styles.stepItem}>
              <span className={styles.stepNum} dir="ltr">1</span>
              <span>{v2Copy.stepCreate}</span>
            </li>
            <li className={styles.stepItem}>
              <span className={styles.stepNum} dir="ltr">2</span>
              <span>{v2Copy.stepStart}</span>
            </li>
            <li className={styles.stepItem}>
              <span className={styles.stepNum} dir="ltr">3</span>
              <span>{v2Copy.stepConfirm}</span>
            </li>
          </ol>
          <p className={`form-note ${styles.bodyText}`} role="status">
            {attempt.switching ? (locale === "ar" ? "اختر الحساب الجديد في Telegram ثم اضغط متابعة هنا وابدأ. الرابط السابق لم يعد صالحًا." : "Select your new account in Telegram, then continue here and tap Start. The old link is invalid.") : creationHref
              ? (locale === "ar" ? "تم التحقق من حسابك. إذا أنشأت البوت بالفعل، أعد التحقق هنا قبل إنشاء بوت آخر." : "Account verified. If you already created a bot, check again before creating another.")
              : copy.waiting}
          </p>
          <div className={styles.managedActions}>
            {creationHref ? (
              <a className={`button ${styles.actionBtn} ${styles.actionPrimary}`} href={creationHref} rel="noreferrer">
                {locale === "ar" ? "فتح شاشة إنشاء البوت" : "Open bot creation"}
              </a>
            ) : managerHref ? (
              <a
                className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                href={managerHref}
                target={!managerHref.startsWith("intent:") && purpose === "storefront" ? "_blank" : undefined}
                rel="noreferrer"
              >
                <MerchantIcon name="externalLink" size={16} />
                <span>{copy.open}</span>
              </a>
            ) : (
              <p className={`form-error ${styles.fieldError}`} role="alert">
                {copy.checkFailed}
              </p>
            )}
            <button
              type="button"
              className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
              disabled={!online || pending}
              onClick={retryCheck}
            >
              <MerchantIcon name="refresh" size={16} />
              <span>{copy.retryCheck}</span>
            </button>
          </div>
          {attempt.canSwitch && !attempt.switching && !attempt.telegramUserId && !expired ? (
            <div className={styles.managedActions}>
              {switchId === attempt.id ? (
                <>
                  <p className={`form-note ${styles.bodyText}`} role="status">
                    {locale === "ar"
                      ? "تغيير حساب Telegram للمتجر؟ بعد الضغط على بدء من الحساب الجديد سيُعتمد للربط. لن تنتقل البوتات القديمة. لا تشارك الرابط الجديد."
                      : "Switch the store’s Telegram account? Starting from the new account will authorize it. Existing bots will not transfer. Keep the new link private."}
                  </p>
                  <button type="button" className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                    disabled={!online || pending || !ready} onClick={() => { setSwitchId(null); void changeAttempt(true); }}>
                    {locale === "ar" ? "تأكيد تغيير الحساب" : "Confirm account switch"}
                  </button>
                  <button type="button" className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                    disabled={pending} onClick={() => setSwitchId(null)}>
                    {locale === "ar" ? "الاحتفاظ بالحساب الحالي" : "Keep current account"}
                  </button>
                </>
              ) : (
                <button type="button" className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                  disabled={!online || pending || !ready} onClick={() => setSwitchId(attempt.id)}>
                  {locale === "ar" ? "استخدام حساب Telegram آخر" : "Use another Telegram account"}
                </button>
              )}
            </div>
          ) : null}
          {managerHref && !expired ? (
            <ManagerHelp key={attempt.id + String(!!attempt.switching)} link={attempt.managerLink} locale={locale}
              disabled={!online || pending} expiresAt={attempt.expiresAt} />
          ) : null}
        </div>
      ) : (
        <div className={styles.stateStack}>
          {attempt?.candidateUsername && !attempt.botUsername ? (
            <div className={styles.stateStack} data-merchant-v2="managed-creation-candidate">
              <p className={styles.mutedText}>{locale === "ar" ? "رصدنا هذا البوت من Telegram. هل هو البوت الذي اخترته؟" : "Telegram reported this bot. Is it the bot you chose?"} <bdi>@{attempt.candidateUsername}</bdi></p>
              <p className={styles.mutedText}>{locale === "ar" ? "إذا كان صحيحًا، أكمل الربط. لا تحتاج إلى تغيير رمز الوصول." : "If correct, continue linking. No token change is needed."}</p>
            </div>
          ) : null}
          {attempt?.botUsername ? (
            <div className={styles.stateStack} data-merchant-v2={`m75-ready-confirm-${purpose}`}>
              <p
                className={`form-success ${styles.legacyNoticeOverride}`}
                data-tone="success"
              >
                {createdLabel} <span dir="ltr">@{attempt.botUsername}</span>
              </p>
              <p className={`form-note ${styles.mutedText}`}>{copy.confirm}</p>
              <p className={`form-note ${styles.mutedText}`}>
                {copy.accountHint}{" "}
                <bdi>{attempt.telegramUsername ? `@${attempt.telegramUsername}` : attempt.telegramUserId}</bdi>
              </p>
            </div>
          ) : null}
          {showExpired ? (
            <div className={styles.stateStack}>
              <p
                className={`form-error ${styles.legacyNoticeOverride}`}
                data-tone="error"
              >
                {copy.expired}
              </p>
              {attempt?.canRecover ? (
                <p className={`form-note ${styles.mutedText}`}>{v2Copy.recoveryExpiredHint}</p>
              ) : null}
            </div>
          ) : null}
          {!ready ? (
            <p
              className={`form-note ${styles.mutedText}`}
              id={`managed-${purpose}-checking`}
              role="status"
              aria-busy="true"
            >
              {copy.checking}
            </p>
          ) : null}
          {ready && checkFailed ? (
            <div className={styles.stateStack}>
              <p className={`form-note ${styles.mutedText}`}>{copy.checkFailed}</p>
              <div className={styles.actionRow}>
                <button
                  type="button"
                  className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                  disabled={!online || pending}
                  aria-busy={pending ? true : undefined}
                  onClick={retryCheck}
                >
                  <MerchantIcon name="refresh" size={16} />
                  <span>{copy.retryCheck}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.stateStack}>
              {!attempt?.botUsername && !attempt?.candidateUsername && !showExpired ? (
                <p className={styles.mutedText}>{v2Copy.managedFlowNote}</p>
              ) : null}
              <div className={styles.actionRow}>
                <button
                  type="button"
                  className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                  disabled={!online || !ready || pending}
                  aria-busy={!ready || pending ? true : undefined}
                  aria-describedby={!ready ? `managed-${purpose}-checking` : undefined}
                  onClick={submit}
                >
                  {attempt?.candidateUsername && !attempt.botUsername
                    ? locale === "ar" ? "ربط هذا البوت" : "Link this bot"
                    : attempt?.botUsername
                    ? attempt.recover
                      ? recoverLabel
                      : copy.link
                    : showExpired
                      ? copy.newAttempt
                      : copy[purpose]}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {attempt?.canRecover && !knownRecovery && !attempt.recoveryPending && !checkFailed ? (
        <details className={`${styles.disclosure} ${styles.managedRecoveryDisclosure}`} data-merchant-v2="m76-recover-existing">
          <summary className={styles.disclosureSummary}>{v2Copy.recoveryTitle}</summary>
          <div className={styles.disclosureBody}>
            <p className={styles.mutedText}>{v2Copy.recoveryIntro}</p>
            <div className={styles.field}>
              <label className={`form-note ${styles.fieldLabel}`} htmlFor={`${purpose}-recovery-username`}>
                {locale === "ar" ? "اسم المستخدم الحالي للبوت" : "Current bot username"}
              </label>
              <input
                id={`${purpose}-recovery-username`}
                className={styles.input}
                dir="ltr"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                disabled={!online || pending}
                value={recoveryUsername}
                onChange={(event) => setRecoveryUsername(event.target.value)}
                placeholder={v2Copy.recoveryUsernamePlaceholder}
              />
            </div>
            <div className={styles.actionRow}>
              <button
                className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                type="button"
                disabled={!online || pending || !recoveryUsername.trim()}
                onClick={() => void recoverExisting()}
              >
                {v2Copy.recoveryAction}
              </button>
            </div>
          </div>
        </details>
      ) : null}

      {attempt && ready && !checkFailed ? (
        <div className={styles.actionRow}>
          <button
            className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
            type="button"
            disabled={!online || pending}
            onClick={() => void changeAttempt()}
            data-merchant-v2="managed-bot-cancel"
          >
            {locale === "ar" ? "إلغاء محاولة الربط والبدء من جديد" : "Cancel linking and start over"}
          </button>
        </div>
      ) : null}

      {hasManagedHold ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          data-merchant-v2="managed-bot-recovery"
        >
          <div className={styles.actionRow}>
            <span>
              {locale === "ar"
                ? "لم يتأكد طلب البوت السابق. تحقّق من الحالة قبل إعادة المحاولة."
                : "The previous bot request was not confirmed. Check its status before retrying."}
            </span>
            <button
              type="button"
              className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
              disabled={!online || pending}
              onClick={() => void dismissManagedHold()}
              data-merchant-v2="managed-bot-recovery-dismiss"
            >
              {locale === "ar" ? "تحقّق من حالة الربط" : "Check link status"}
            </button>
          </div>
        </MerchantNotice>
      ) : null}

      {error ? (
        <p className={`form-error ${styles.legacyNoticeOverride}`} data-tone="error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}


function ManagerHelp({ link, locale, disabled, expiresAt }: {
  link: string; locale: Locale; disabled: boolean; expiresAt: string;
}) {
  const [result, setResult] = useState<"idle" | "copied" | "manual">("idle");
  // The caller validated the complete URL with telegramBotHref. Only the
  // current private manager command can be copied, never the Android intent.
  const url = URL.parse(link);
  const challenge = url?.searchParams.get("start");
  if (!url || !challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return null;
  const command = "/start " + challenge;
  const ar = locale === "ar";
  const label = ar ? "نسخ أمر الربط" : "Copy linking command";
  async function copy() {
    if (disabled || !(Date.parse(expiresAt) > Date.now())) return;
    try {
      await navigator.clipboard.writeText(command);
      setResult("copied");
    } catch {
      setResult("manual");
    }
  }
  return (
    <details className={styles.disclosure}>
      <summary className={styles.disclosureSummary}>
        {ar ? "تعذّر فتح الإنشاء؟" : "Can’t open creation?"}
      </summary>
      <div className={styles.disclosureBody}>
        <p className={styles.mutedText}>
          {ar ? "افتح تطبيق Telegram بنفسك بالحساب الأصلي، وابحث عن " : "Open Telegram yourself with the original account and find "}
          <bdi dir="ltr">@{url.pathname.slice(1)}</bdi>
          {ar ? ". أرسل أمر الربط في هذه المحادثة الخاصة فقط. لا تشاركه مع أي شخص." : ". Send the command only in this private chat. Never share it with anyone."}
        </p>
        <button type="button" className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
          disabled={disabled} onClick={copy}>{label}</button>
        {result === "copied" ? <p role="status">{ar ? "تم النسخ. الصق الأمر في المحادثة وأرسله." : "Copied. Paste and send it in the chat."}</p> : null}
        {result === "manual" ? (
          <label>{ar ? "حدد الأمر وانسخه يدويًا" : "Select and copy manually"}
            <input dir="ltr" style={{ width: "100%", minWidth: 0, boxSizing: "border-box" }}
              readOnly value={command} onFocus={event => event.currentTarget.select()} />
          </label>
        ) : null}
      </div>
    </details>
  );
}
