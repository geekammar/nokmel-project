"use client";

import { useEffect, useState } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";

type Attempt = {
  id: string;
  expiresAt: string;
  managerLink: string | null;
  telegramUserId: string | null;
  telegramUsername: string | null;
  botUsername: string | null;
};

const labels = {
  ar: {
    storefront: "إنشاء بوت المتجر",
    merchant: "إنشاء بوت التاجر والإشعارات",
    open: "افتح البوت المدير في Telegram",
    waiting: "اضغط «بدء» في Telegram، ثم أنشئ البوت بالاسم المقترح.",
    link: "متابعة ربط البوت",
    confirm: "تأكد أن حساب Telegram الظاهر يخصك. بعد المتابعة افتح البوت الجديد بنفس الحساب.",
    expired: "انتهت صلاحية المحاولة. ابدأ محاولة جديدة.",
  },
  en: {
    storefront: "Create storefront bot",
    merchant: "Create merchant notification bot",
    open: "Open the manager bot in Telegram",
    waiting: "Tap Start in Telegram, then create the bot using the suggested username.",
    link: "Continue linking bot",
    confirm: "Check that this is your Telegram account. Then open the new bot using the same account.",
    expired: "This attempt expired. Start a new attempt.",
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
  const awaitingCreation = Boolean(attempt?.managerLink);

  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const result = await postJson<{ attempt: Attempt | null }>(endpoint, { action: "status" }, { csrf });
        if (!cancelled) {
          setAttempt(result.attempt);
          setError(null);
        }
      } catch (caught) {
        if (!cancelled) setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      } finally {
        if (!cancelled) setReady(true);
      }
    }
    void refresh();
    const timer = awaitingCreation ? window.setInterval(refresh, 4_000) : undefined;
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [awaitingCreation, csrf, endpoint, errors]);

  useEffect(() => {
    if (!attempt) return;
    const timer = window.setTimeout(() => {
      setAttempt((current) => current?.id === attempt.id ? null : current);
      setExpired(true);
    }, Math.max(0, Date.parse(attempt.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [attempt]);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      if (attempt?.botUsername) {
        await postJson(endpoint, { action: "provision", attemptId: attempt.id }, { csrf });
        window.location.reload();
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
              <p className="form-note">{copy.confirm}</p>
              <p dir="ltr">
                @{attempt.botUsername} · {attempt.telegramUsername && `@${attempt.telegramUsername} · `}
                {attempt.telegramUserId}
              </p>
            </>
          ) : null}
          {expired && !attempt ? <p className="form-note">{copy.expired}</p> : null}
          <button type="button" className="button" disabled={!ready || pending} onClick={submit}>
            {attempt?.botUsername ? copy.link : copy[purpose]}
          </button>
        </>
      )}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
  );
}
