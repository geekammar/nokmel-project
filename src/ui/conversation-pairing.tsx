"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { RouteReadinessDto } from "./conversation-types";
import { postJson } from "./api";

const labels = {
  ar: {
    title: "استلام محادثات العملاء", notification_bot: "بوت الإشعارات", store_bot: "بوت المتجر",
    scope: "هذه الإعدادات لمحادثات العملاء فقط. احتياطي بوت المتجر لا يُستخدم لتنبيهات الطلبات أو التحويلات؛ تبقى تلك التنبيهات لمساعد متجرك أو لوحة التحكم.",
    optional: "استلام المحادثات في تيليجرام اختياري ومنفصل عن جاهزية إشعارات المتجر.",
    consent: "أوافق على استقبال رسائل العملاء على حساب تيليجرام المرتبط بهذا البوت.",
    storeBotConsent: "أوافق على استقبال رسائل العملاء في محادثتي الخاصة مع بوت المتجر عند عدم توفر بوت الإشعارات.",
    test: "إرسال رسالة اختبار", tested: "قبل تيليجرام رسالة الاختبار.",
    reuse: "استخدام الربط الحالي", start: "ربط عبر تيليجرام", open: "فتح تيليجرام",
    code: "رمز التأكيد من البوت", confirm: "تأكيد الربط والموافقة", revoke: "إلغاء الموافقة",
    enable: "استقبال المحادثات في تيليجرام", fallback: "استخدام بوت المتجر عند تعذّر بوت الإشعارات",
    save: "حفظ إعدادات الاستلام", saved: "تم الحفظ.",
    failed: "تعذّر حفظ التغيير. تحقق من اتصال البوت أو اطلب رابط ربط جديد.",
  },
  en: {
    title: "Customer conversations", notification_bot: "Notification Bot", store_bot: "Store Bot",
    scope: "These settings cover customer conversations only. Store Bot fallback is not used for order or transfer alerts; those stay on the Merchant Assistant or the Dashboard.",
    optional: "Receiving conversations in Telegram is optional and separate from store notification readiness.",
    consent: "I agree to receive customer messages on the Telegram account linked to this bot.",
    storeBotConsent: "I agree to receive customer messages in my private Store Bot chat when the Notification Bot is unavailable.",
    test: "Send test message", tested: "Telegram accepted the test message.",
    reuse: "Use existing link", start: "Pair through Telegram", open: "Open Telegram",
    code: "Confirmation code from the bot", confirm: "Confirm pairing and consent", revoke: "Revoke consent",
    enable: "Receive conversations in Telegram", fallback: "Use the Store Bot when the Notification Bot is unavailable",
    save: "Save delivery settings", saved: "Saved.",
    failed: "Could not save the change. Check the bot connection or request a new pairing link.",
  },
} as const;

type Route = "notification_bot" | "store_bot";
type Challenge = { id: string; url: string };
type Result = { updated: true } | { challenge: Challenge };

export function ConversationPairing({ csrf, locale, readiness, storeId }: {
  csrf: string;
  locale: "ar" | "en";
  readiness: RouteReadinessDto;
  storeId: string;
}) {
  const copy = labels[locale];
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [enabled, setEnabled] = useState(!readiness.merchantRelayDisabled);
  const [fallback, setFallback] = useState(readiness.storeBotFallbackEnabled);

  async function submit(body: Record<string, unknown>) {
    setPending(true);
    setNotice(null);
    try {
      const result = await postJson<Result>(`/api/stores/${storeId}/conversations/telegram-pairing`, body, { csrf });
      if ("updated" in result) {
        if (body.enableStoreBotFallback === true) setFallback(true);
        router.refresh();
        setNotice({ ok: true, text: body.action === "test" ? copy.tested : copy.saved });
      }
      return result;
    } catch {
      setNotice({ ok: false, text: copy.failed });
      return null;
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel workspace-stack" id="conversation-pairing" aria-labelledby="conversation-pairing-title">
      <h2 id="conversation-pairing-title">{copy.title}</h2>
      <p className="form-note">{copy.scope}</p>
      <p className="form-note">{copy.optional}</p>
      <form className="workspace-stack" onSubmit={(event) => {
        event.preventDefault();
        void submit({ action: "policy", enabled, storeBotFallbackEnabled: fallback });
      }}>
        <label><input type="checkbox" checked={enabled} disabled={pending}
          onChange={(event) => setEnabled(event.target.checked)} /> {copy.enable}</label>
        <label><input type="checkbox" checked={fallback} disabled={pending}
          onChange={(event) => setFallback(event.target.checked)} /> {copy.fallback}</label>
        <div><button type="submit" className="button button-secondary" disabled={pending}>{copy.save}</button></div>
      </form>
      {(["notification_bot", "store_bot"] as const).map((route) => (
        <PairingRoute key={route} route={route} copy={copy} pending={pending} submit={submit}
          active={(route === "notification_bot" ? readiness.notificationBot : readiness.storeBot).active}
          consented={(route === "notification_bot" ? readiness.notificationBot : readiness.storeBot).consented}
          reuseAvailable={(route === "notification_bot" ? readiness.notificationBot : readiness.storeBot).reuseAvailable}
          disabled={readiness.merchantRelayDisabled} />
      ))}
      {notice ? <p role={notice.ok ? "status" : "alert"}>{notice.text}</p> : null}
    </section>
  );
}

function PairingRoute({ active, consented, copy, disabled, pending, reuseAvailable, route, submit }: {
  active: boolean;
  consented: boolean;
  copy: (typeof labels)[keyof typeof labels];
  disabled: boolean;
  pending: boolean;
  reuseAvailable: boolean;
  route: Route;
  submit: (body: Record<string, unknown>) => Promise<Result | null>;
}) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [consent, setConsent] = useState(false);
  const enableStoreBotFallback = route === "store_bot";

  return (
    <fieldset className="workspace-stack" disabled={pending}>
      <legend>{copy[route]}</legend>
      {active && !disabled ? (
        <>
          <label><input type="checkbox" checked={consent}
            onChange={(event) => setConsent(event.target.checked)} /> {enableStoreBotFallback ? copy.storeBotConsent : copy.consent}</label>
          <div className="inline-action">
            {reuseAvailable ? (
              <button type="button" className="button button-secondary" disabled={!consent} onClick={async () => {
                const result = await submit({ action: "reuse", route, consent, enableStoreBotFallback });
                if (result && "updated" in result) setConsent(false);
              }}>{copy.reuse}</button>
            ) : null}
            <button type="button" className="button button-secondary" onClick={async () => {
              const result = await submit({ action: "start", route });
              if (result && "challenge" in result) {
                setCode("");
                setChallenge(result.challenge);
              }
            }}>{copy.start}</button>
            {consented ? (
              <button type="button" className="button button-secondary"
                onClick={() => void submit({ action: "test", route })}>{copy.test}</button>
            ) : null}
          </div>
          {challenge ? (
            <form className="workspace-stack" onSubmit={async (event) => {
              event.preventDefault();
              const result = await submit({
                action: "confirm", route, consent, enableStoreBotFallback, challengeId: challenge.id, confirmationCode: code.trim(),
              });
              if (result && "updated" in result) {
                setChallenge(null);
                setCode("");
                setConsent(false);
              }
            }}>
              <a href={challenge.url} target="_blank" rel="noreferrer">{copy.open}</a>
              <label>{copy.code}<input dir="ltr" required maxLength={22} autoComplete="off"
                value={code} onChange={(event) => setCode(event.target.value)} /></label>
              <div><button type="submit" className="button" disabled={!consent}>{copy.confirm}</button></div>
            </form>
          ) : null}
        </>
      ) : null}
      <div><button type="button" className="button button-secondary" onClick={async () => {
        const result = await submit({ action: "revoke", route });
        if (result && "updated" in result) {
          setChallenge(null);
          setCode("");
          setConsent(false);
        }
      }}>{copy.revoke}</button></div>
    </fieldset>
  );
}
