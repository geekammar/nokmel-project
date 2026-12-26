"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RouteReadinessDto, EndpointStatus } from "./conversation-types";
import { postJson } from "./api";
import { openTelegramBot } from "./telegram-bot-link";

const labels = {
  ar: {
    title: "إعدادات إضافية للمحادثات", notification_bot: "مساعد متجرك", store_bot: "بوت المتجر (احتياطي)",
    scope: "هذه الإعدادات لرسائل العملاء فقط. تنبيهات الطلبات والتحويلات تصل إلى مساعد متجرك.",
    optional: "يمكنك دائمًا متابعة الرسائل والطلبات من لوحة التحكم.",
    consent: "أوافق على استقبال رسائل العملاء على حساب تيليجرام المرتبط بالمساعد.",
    storeBotConsent: "أوافق على استقبال رسائل العملاء في محادثتي الخاصة مع بوت المتجر عند تعذّر المساعد.",
    test: "اختبار استقبال الرسائل", tested: "قبل تيليجرام رسالة الاختبار.",
    reuse: "تفعيل استقبال الرسائل", start: "ربط حساب الاستلام", open: "فتح تيليجرام",
    code: "رمز التأكيد من البوت", confirm: "تأكيد الربط", revoke: "إيقاف استقبال الرسائل هنا",
    enable: "استقبال رسائل العملاء في تيليجرام", fallback: "استخدام بوت المتجر عند تعذّر المساعد",
    save: "حفظ التغييرات", saved: "تم الحفظ.",
    failed: "تعذّر حفظ التغيير. حاول مجددًا أو اطلب رابط ربط جديد.",
    pairHint: "افتح تيليجرام، اضغط بدء، ثم أدخل الرمز الذي يصلك هنا.",
    cancel: "إلغاء", setupAssistant: "إنشاء مساعد متجرك",
    status: { ready: "جاهز لاستقبال الرسائل", disabled: "متوقف", not_configured: "غير مُعدّ",
      inactive: "غير متصل", revoked: "متوقف", stale: "يحتاج إلى إعادة الربط", unpaired: "الاستقبال غير مفعّل",
      untested: "يحتاج إلى اختبار", fallback_off: "الاحتياط متوقف", unavailable: "غير متاح" },
  },
  en: {
    title: "Additional conversation settings", notification_bot: "Merchant Assistant", store_bot: "Store Bot (fallback)",
    scope: "These settings are for customer messages only. Order and transfer alerts go to your Merchant Assistant.",
    optional: "You can always manage messages and orders from your dashboard.",
    consent: "I agree to receive customer messages on the Telegram account linked to my assistant.",
    storeBotConsent: "I agree to receive customer messages in my private Store Bot chat if my assistant is unavailable.",
    test: "Test message delivery", tested: "Telegram accepted the test message.",
    reuse: "Enable message delivery", start: "Link receiving account", open: "Open Telegram",
    code: "Confirmation code from the bot", confirm: "Confirm pairing", revoke: "Stop receiving messages here",
    enable: "Receive customer messages in Telegram", fallback: "Use the Store Bot if the assistant is unavailable",
    save: "Save changes", saved: "Saved.",
    failed: "Could not save the change. Try again or request a new pairing link.",
    pairHint: "Open Telegram, tap Start, then enter the code you receive here.",
    cancel: "Cancel", setupAssistant: "Create Merchant Assistant",
    status: { ready: "Ready to receive messages", disabled: "Off", not_configured: "Not set up",
      inactive: "Not connected", revoked: "Off", stale: "Needs reconnecting", unpaired: "Message delivery not enabled",
      untested: "Needs a test", fallback_off: "Fallback off", unavailable: "Unavailable" },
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
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [enabled, setEnabled] = useState(!readiness.merchantRelayDisabled);
  const [fallback, setFallback] = useState(readiness.storeBotFallbackEnabled);

  useEffect(() => {
    const reveal = () => {
      if (window.location.hash === "#conversation-pairing" && disclosure.current) {
        disclosure.current.open = true;
        disclosure.current.scrollIntoView({ block: "start" });
      }
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);

  async function submit(body: Record<string, unknown>) {
    setPending(true);
    setNotice(null);
    try {
      const result = await postJson<Result>(`/api/stores/${storeId}/conversations/telegram-pairing`, body, { csrf });
      if ("updated" in result) {
        if (body.enableStoreBotFallback === true) { setFallback(true); setEnabled(true); }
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
    <details ref={disclosure} className="advanced-options conversation-pairing" id="conversation-pairing">
      <summary>{copy.title}</summary>
      <div className="advanced-options-body">
        <p className="form-note">{copy.scope} {copy.optional}</p>
        <form className="workspace-stack" onSubmit={(event) => {
          event.preventDefault();
          void submit({ action: "policy", enabled, storeBotFallbackEnabled: fallback });
        }}>
          <label className="check-field"><input type="checkbox" checked={enabled} disabled={pending}
            onChange={(event) => setEnabled(event.target.checked)} /> {copy.enable}</label>
          <label className="check-field"><input type="checkbox" checked={fallback} disabled={pending || !enabled}
            onChange={(event) => setFallback(event.target.checked)} /> {copy.fallback}</label>
          {enabled !== !readiness.merchantRelayDisabled || fallback !== readiness.storeBotFallbackEnabled ? (
            <button type="submit" className="button button-secondary" disabled={pending}>{copy.save}</button>
          ) : null}
        </form>
        {(["notification_bot", "store_bot"] as const).map((route) => {
          const endpoint = route === "notification_bot" ? readiness.notificationBot : readiness.storeBot;
          return (
            <PairingRoute key={route} route={route} copy={copy} pending={pending} submit={submit}
              active={endpoint.active} status={endpoint.status} consented={endpoint.consented}
              reuseAvailable={endpoint.reuseAvailable} disabled={readiness.merchantRelayDisabled} />
          );
        })}
        {notice ? <p className={notice.ok ? "form-success" : "form-error"} role={notice.ok ? "status" : "alert"}>{notice.text}</p> : null}
      </div>
    </details>
  );
}

function PairingRoute({ active, status, consented, copy, disabled, pending, reuseAvailable, route, submit }: {
  active: boolean;
  status: EndpointStatus;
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
  const clear = () => { setChallenge(null); setCode(""); setConsent(false); };

  return (
    <section className="conversation-route workspace-stack" role="group" aria-label={copy[route]}>
      <div>
        <h3>{copy[route]}</h3>
        <p className="form-note">{copy.status[status]}</p>
      </div>
      {!active && route === "notification_bot" ? <a className="text-link" href="#notifications-title">{copy.setupAssistant}</a> : null}
      {active && !disabled && !consented ? (
        challenge ? (
          <form className="workspace-stack" onSubmit={async (event) => {
            event.preventDefault();
            const result = await submit({
              action: "confirm", route, consent, enableStoreBotFallback, challengeId: challenge.id, confirmationCode: code.trim(),
            });
            if (result && "updated" in result) clear();
          }}>
            <p className="form-note">{copy.pairHint}</p>
            <a className="button button-secondary" href={challenge.url} rel="noreferrer"
              onClick={(event) => { if (openTelegramBot(challenge.url)) event.preventDefault(); }}>{copy.open}</a>
            <div className="field">
              <label htmlFor={`conversation-code-${route}`}>{copy.code}</label>
              <input id={`conversation-code-${route}`} dir="ltr" required maxLength={22} autoComplete="off"
                disabled={pending} value={code} onChange={(event) => setCode(event.target.value)} />
            </div>
            <label className="check-field"><input type="checkbox" checked={consent} disabled={pending}
              onChange={(event) => setConsent(event.target.checked)} /> {enableStoreBotFallback ? copy.storeBotConsent : copy.consent}</label>
            <button type="submit" className="button" disabled={!consent || !code.trim() || pending}>{copy.confirm}</button>
            <button type="button" className="button button-secondary" disabled={pending} onClick={clear}>{copy.cancel}</button>
          </form>
        ) : reuseAvailable ? (
          <>
            <label className="check-field"><input type="checkbox" checked={consent} disabled={pending}
              onChange={(event) => setConsent(event.target.checked)} /> {enableStoreBotFallback ? copy.storeBotConsent : copy.consent}</label>
            <button type="button" className="button button-secondary" disabled={!consent || pending} onClick={async () => {
              const result = await submit({ action: "reuse", route, consent, enableStoreBotFallback });
              if (result && "updated" in result) clear();
            }}>{copy.reuse}</button>
          </>
        ) : (
          <button type="button" className="button button-secondary" disabled={pending} onClick={async () => {
            const result = await submit({ action: "start", route });
            if (result && "challenge" in result) { setCode(""); setChallenge(result.challenge); }
          }}>{copy.start}</button>
        )
      ) : null}
      {active && !disabled && consented && status === "untested" ? (
        <button type="button" className="button button-secondary" disabled={pending}
          onClick={() => void submit({ action: "test", route })}>{copy.test}</button>
      ) : null}
      {consented ? (
        <button type="button" className="button button-secondary" disabled={pending} onClick={async () => {
          const result = await submit({ action: "revoke", route });
          if (result && "updated" in result) clear();
        }}>{copy.revoke}</button>
      ) : null}
    </section>
  );
}
