"use client";

import { TelegramLink } from "@/ui/telegram-link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import { clearUncertainOperation, isUncertainTransportError, postJson } from "@/ui/api";
import type { EndpointStatus, RouteReadinessDto } from "@/ui/conversation-types";
import { useMerchantOnline } from "@/ui/merchant-online";
import { MerchantBottomSheet, MerchantButton, MerchantIcon, MerchantNotice, MerchantStatusBadge } from "../index";
import styles from "./telegram.module.css";

const labels = {
  ar: {
    title: "إعدادات إضافية للمحادثات",
    notification_bot: "مساعد متجرك",
    store_bot: "بوت المتجر (احتياطي)",
    scope: "تظهر رسائل العملاء دائمًا في لوحة التحكم. أين تريد استقبال نسخة منها؟",
    optional: "هذا الاختيار لا يغيّر تنبيهات الطلبات والتحويلات.",
    dashboard: "لوحة التحكم فقط",
    consent: "أوافق على استقبال رسائل العملاء على حساب تيليجرام المرتبط بالمساعد.",
    storeBotConsent: "أوافق على استقبال رسائل العملاء في محادثتي الخاصة مع بوت المتجر عند تعذّر المساعد.",
    test: "اختبار استقبال الرسائل",
    tested: "قبل تيليجرام رسالة الاختبار.",
    reuse: "تفعيل استقبال الرسائل",
    start: "ربط حساب الاستلام",
    open: "فتح تيليجرام",
    code: "رمز التأكيد من البوت",
    confirm: "تأكيد الربط",
    revoke: "إيقاف استقبال الرسائل هنا",
    enable: "لوحة التحكم ومساعد المتجر",
    fallback: "لوحة التحكم والمساعد، مع بوت المتجر بديلًا عند تعذّر المساعد",
    save: "حفظ التغييرات",
    saved: "تم الحفظ.",
    failed: "تعذّر حفظ التغيير. حاول مجددًا أو اطلب رابط ربط جديد.",
    pairHint: "افتح تيليجرام، اضغط بدء، ثم أدخل الرمز الذي يصلك هنا.",
    cancel: "إلغاء",
    setupAssistant: "إنشاء مساعد متجرك",
    status: {
      ready: "جاهز لاستقبال الرسائل",
      disabled: "متوقف",
      not_configured: "غير مُعدّ",
      inactive: "غير متصل",
      revoked: "متوقف",
      stale: "يحتاج إلى إعادة الربط",
      unpaired: "الاستقبال غير مفعّل",
      untested: "يحتاج إلى اختبار",
      fallback_off: "الاحتياط متوقف",
      unavailable: "غير متاح",
    },
  },
  en: {
    title: "Additional conversation settings",
    notification_bot: "Merchant Assistant",
    store_bot: "Store Bot (fallback)",
    scope: "Customer messages always appear in the dashboard. Where else should they go?",
    optional: "This does not change order or transfer alerts.",
    dashboard: "Dashboard only",
    consent: "I agree to receive customer messages on the Telegram account linked to my assistant.",
    storeBotConsent: "I agree to receive customer messages in my private Store Bot chat if my assistant is unavailable.",
    test: "Test message delivery",
    tested: "Telegram accepted the test message.",
    reuse: "Enable message delivery",
    start: "Link receiving account",
    open: "Open Telegram",
    code: "Confirmation code from the bot",
    confirm: "Confirm pairing",
    revoke: "Stop receiving messages here",
    enable: "Dashboard and assistant",
    fallback: "Dashboard and assistant, with the Store Bot as backup",
    save: "Save changes",
    saved: "Saved.",
    failed: "Could not save the change. Try again or request a new pairing link.",
    pairHint: "Open Telegram, tap Start, then enter the code you receive here.",
    cancel: "Cancel",
    setupAssistant: "Create Merchant Assistant",
    status: {
      ready: "Ready to receive messages",
      disabled: "Off",
      not_configured: "Not set up",
      inactive: "Not connected",
      revoked: "Off",
      stale: "Needs reconnecting",
      unpaired: "Message delivery not enabled",
      untested: "Needs a test",
      fallback_off: "Fallback off",
      unavailable: "Unavailable",
    },
  },
} as const;

type Route = "notification_bot" | "store_bot";
type Challenge = { id: string; url: string };
type Result = { updated: true } | { challenge: Challenge };

/**
 * M81 — Single-path conversation pairing & explicit consent controls.
 * - Offline blocks all pairing mutations via useMerchantOnline().
 * - Uses synchronous busyRef guard to prevent double-click races.
 * - The workspace refreshes both the overview and server-provided route status.
 */
export function ConversationPairingV2({
  csrf,
  locale,
  readiness,
  storeId,
  v2Copy,
  onPairingUpdated,
}: {
  csrf: string;
  locale: Locale;
  readiness: RouteReadinessDto;
  storeId: string;
  v2Copy: MerchantV2TelegramCopy;
  onPairingUpdated?: () => void;
}) {
  const online = useMerchantOnline();
  const copy = labels[locale];
  const router = useRouter();
  const disclosure = useRef<HTMLDetailsElement>(null);
  const busyRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // No policy row means automatic defaults. Never override a saved opt-out,
  // reuse consent or send a write just because a bot became active.
  const savedEnabled = !readiness.merchantRelayDisabled &&
    (readiness.hasDeliveryPreference || readiness.notificationBot.active || readiness.storeBotFallbackEnabled);
  const [draft, setDraft] = useState<"dashboard" | "enable" | "fallback" | null>(null);
  const enabled = draft === null ? savedEnabled : draft !== "dashboard";
  const fallback = draft === null ? readiness.storeBotFallbackEnabled : draft === "fallback";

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
    if (!online || busyRef.current) return null;
    busyRef.current = true;
    setPending(true);
    setNotice(null);
    const holdId = `conversation-pairing:${storeId}:${String(body.action ?? "policy")}`;
    try {
      const result = await postJson<Result>(
        `/api/stores/${storeId}/conversations/telegram-pairing`,
        body,
        {
          csrf,
          uncertainHold: { id: holdId, scope: storeId, domain: "telegram" },
        },
      );
      clearUncertainOperation(holdId);
      if ("updated" in result) {
        if (body.action === "policy" || body.enableStoreBotFallback === true) {
          setDraft(null);
        }
        if (onPairingUpdated) {
          onPairingUpdated();
        } else {
          router.refresh();
        }
        setNotice({ ok: true, text: body.action === "test" ? copy.tested : copy.saved });
      }
      return result;
    } catch (caught) {
      if (!isUncertainTransportError(caught)) clearUncertainOperation(holdId);
      setNotice({ ok: false, text: copy.failed });
      return null;
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  }

  return (
    <details
      ref={disclosure}
      className={`advanced-options conversation-pairing ${styles.disclosure}`}
      id="conversation-pairing"
      data-merchant-v2="m81-conversation-pairing"
    >
      <summary className={styles.disclosureSummary}>{copy.title}</summary>
      <div className={`advanced-options-body ${styles.disclosureBody}`}>
        <p className={`form-note ${styles.mutedText}`}>
          {copy.scope} {copy.optional}
        </p>


        <form
          className={styles.formBlock}
          onSubmit={(event) => {
            event.preventDefault();
            void submit({ action: "policy", enabled, storeBotFallbackEnabled: fallback });
          }}
          data-merchant-v2="m81-policy-form"
        >
          <div role="radiogroup" aria-label={copy.scope}>
            {(["dashboard", "enable", "fallback"] as const).map((mode) => (
              <label key={mode} className={`check-field ${styles.checkRow}`}>
                <input
                  type="radio"
                  name="conversationDelivery"
                  value={mode}
                  checked={mode === (!enabled ? "dashboard" : fallback ? "fallback" : "enable")}
                  disabled={!online || pending}
                  onChange={() => setDraft(mode)}
                />
                <span>{copy[mode]}</span>
              </label>
            ))}
          </div>
          {enabled ? <p className={styles.mutedText}>{v2Copy.pairingFallbackScope}</p> : null}
          {enabled !== savedEnabled || fallback !== readiness.storeBotFallbackEnabled ? (
            <div className={styles.actionRow}>
              <button
                type="submit"
                className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                disabled={!online || pending}
              >
                {copy.save}
              </button>
            </div>
          ) : null}
        </form>

        {(["notification_bot", "store_bot"] as const).map((route) => {
          const endpoint =
            route === "notification_bot" ? readiness.notificationBot : readiness.storeBot;
          const unavailable = readiness.merchantRelayDisabled || !enabled || !savedEnabled ||
            (route === "store_bot" && (!fallback || !readiness.storeBotFallbackEnabled));
          if (unavailable && !endpoint.consented) return null;
          return (
            <PairingRouteV2
              key={route}
              route={route}
              copy={copy}
              v2Copy={v2Copy}
              online={online}
              pending={pending}
              submit={submit}
              active={endpoint.active}
              status={endpoint.status}
              consented={endpoint.consented}
              reuseAvailable={endpoint.reuseAvailable}
              disabled={unavailable}
            />
          );
        })}

        {notice ? (
          <p
            className={`${notice.ok ? "form-success" : "form-error"} ${styles.legacyNoticeOverride}`}
            data-tone={notice.ok ? "success" : "error"}
            role={notice.ok ? "status" : "alert"}
          >
            {notice.text}
          </p>
        ) : null}
      </div>
    </details>
  );
}

function PairingRouteV2({
  active,
  status,
  consented,
  copy,
  v2Copy,
  online,
  disabled,
  pending,
  reuseAvailable,
  route,
  submit,
}: {
  active: boolean;
  status: EndpointStatus;
  consented: boolean;
  copy: (typeof labels)[keyof typeof labels];
  v2Copy: MerchantV2TelegramCopy;
  online: boolean;
  disabled: boolean;
  pending: boolean;
  reuseAvailable: boolean;
  route: Route;
  submit: (body: Record<string, unknown>) => Promise<Result | null>;
}) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [consent, setConsent] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const enableStoreBotFallback = route === "store_bot";
  const clear = () => {
    setChallenge(null);
    setCode("");
    setConsent(false);
  };

  const badgeTone =
    status === "ready"
      ? "info"
      : status === "stale" || status === "untested"
        ? "warning"
        : "neutral";

  async function confirmRevoke() {
    if (!online) return;
    setRevokeError(null);
    const result = await submit({ action: "revoke", route });
    if (result && "updated" in result) {
      clear();
      setRevokeOpen(false);
    } else {
      setRevokeError(copy.failed);
    }
  }

  return (
    <section
      className={`conversation-route ${styles.conversationRoute}`}
      role="group"
      aria-label={copy[route]}
      data-merchant-v2={`m81-route-${route}`}
    >
      <div className={styles.hubCardTop}>
        <h3 className={styles.panelSubTitle}>{copy[route]}</h3>
        <MerchantStatusBadge tone={badgeTone} className={styles.badgeIsolate}>
          {copy.status[status]}
        </MerchantStatusBadge>
      </div>

      {!active && route === "notification_bot" ? (
        <div>
          <a className={`text-link ${styles.inlineLink}`} href="#notifications-title">
            {copy.setupAssistant}
          </a>
        </div>
      ) : null}

      {active && !disabled && !consented ? (
        challenge ? (
          <form
            className={styles.formBlock}
            onSubmit={async (event) => {
              event.preventDefault();
              const result = await submit({
                action: "confirm",
                route,
                consent,
                enableStoreBotFallback,
                challengeId: challenge.id,
                confirmationCode: code.trim(),
              });
              if (result && "updated" in result) clear();
            }}
          >
            <p className={`form-note ${styles.mutedText}`}>{copy.pairHint}</p>
            <div className={styles.actionRow}>
              <TelegramLink
                className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                href={challenge.url}
                rel="noreferrer"
              >
                <MerchantIcon name="externalLink" size={16} />
                <span>{copy.open}</span>
              </TelegramLink>
            </div>
            <div className={`field ${styles.field}`}>
              <label className={styles.fieldLabel} htmlFor={`conversation-code-${route}`}>
                {copy.code}
              </label>
              <input
                id={`conversation-code-${route}`}
                className={styles.input}
                dir="ltr"
                required
                maxLength={22}
                autoComplete="off"
                spellCheck={false}
                disabled={!online || pending}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </div>
            <label className={`check-field ${styles.checkRow}`}>
              <input
                type="checkbox"
                checked={consent}
                disabled={!online || pending}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>{enableStoreBotFallback ? copy.storeBotConsent : copy.consent}</span>
            </label>
            <div className={styles.actionRow}>
              <button
                type="submit"
                className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                disabled={!online || !consent || !code.trim() || pending}
              >
                {copy.confirm}
              </button>
              <button
                type="button"
                className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                disabled={pending}
                onClick={clear}
              >
                {copy.cancel}
              </button>
            </div>
          </form>
        ) : reuseAvailable ? (
          <div className={styles.stateStack}>
            <label className={`check-field ${styles.checkRow}`}>
              <input
                type="checkbox"
                checked={consent}
                disabled={!online || pending}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>{enableStoreBotFallback ? copy.storeBotConsent : copy.consent}</span>
            </label>
            <div className={styles.actionRow}>
              <button
                type="button"
                className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                disabled={!online || !consent || pending}
                onClick={async () => {
                  const result = await submit({
                    action: "reuse",
                    route,
                    consent,
                    enableStoreBotFallback,
                  });
                  if (result && "updated" in result) clear();
                }}
              >
                {copy.reuse}
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.actionRow}>
            <button
              type="button"
              className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
              disabled={!online || pending}
              onClick={async () => {
                const result = await submit({ action: "start", route });
                if (result && "challenge" in result) {
                  setCode("");
                  setChallenge(result.challenge);
                }
              }}
            >
              {copy.start}
            </button>
          </div>
        )
      ) : null}

      {active && !disabled && consented && status === "untested" ? (
        <div className={styles.actionRow}>
          <button
            type="button"
            className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
            disabled={!online || pending}
            onClick={() => void submit({ action: "test", route })}
          >
            {copy.test}
          </button>
        </div>
      ) : null}

      {consented ? (
        <div className={styles.actionRow}>
          <button
            type="button"
            className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
            disabled={!online || pending}
            onClick={() => {
              setRevokeError(null);
              setRevokeOpen(true);
            }}
            data-merchant-v2={`m81-revoke-${route}`}
          >
            {copy.revoke}
          </button>
        </div>
      ) : null}

      <MerchantBottomSheet
        open={revokeOpen}
        onClose={() => {
          if (pending) return;
          setRevokeOpen(false);
        }}
        title={v2Copy.pairingRevokeConfirmTitle}
        closeLabel={v2Copy.closeLabel}
        footer={
          <div className={styles.sheetFooterRow}>
            <MerchantButton
              variant="secondary"
              disabled={pending}
              onClick={() => setRevokeOpen(false)}
            >
              {copy.cancel}
            </MerchantButton>
            <MerchantButton
              variant="destructive"
              loading={pending}
              disabled={!online}
              onClick={() => void confirmRevoke()}
            >
              {v2Copy.pairingRevokeConfirmAction}
            </MerchantButton>
          </div>
        }
      >
        <div className={styles.sheetStack}>
          {!online ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
              {v2Copy.offlineNotice}
            </MerchantNotice>
          ) : null}
          <p className={styles.bodyText}>{v2Copy.pairingRevokeConfirmBody}</p>
          {revokeError ? (
            <MerchantNotice className={styles.noticeIsolate} tone="error" icon="error">
              {revokeError}
            </MerchantNotice>
          ) : null}
        </div>
      </MerchantBottomSheet>
    </section>
  );
}
