"use client";

import { defaultStorefrontOrder, isStorefrontOrder, storefrontMenuLabels, type CategoryLayout, type StorefrontAction } from "@/shared/storefront-menu";
import type { StorefrontLabelOverridesByLocale } from "@/shared/storefront-labels";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { MediaUploadField } from "./media-upload";
import { moneyInputValue, parseMoneyInput } from "./money";
import { StateMessage } from "./state-message";
import { StorefrontLabelsEditor } from "./storefront-labels-editor";
import type { CatalogCopy } from "@/i18n/catalog";
import { myStoreCopy } from "@/i18n/my-store";

type Settings = {
  id: string;
  nameAr: string;
  nameEn: string;
  greetingAr: string;
  greetingEn: string;
  supportPhone: string;
  inquiryRecipient: "storefront" | "notification";
  hiddenStorefrontEntries: string[];
  storefrontOrder: string[];
  storefrontLabelOverrides: StorefrontLabelOverridesByLocale;
  categoryLayout: CategoryLayout;
  telegramDefaultZoneId: string | null;
  telegramStorefrontMode: "classic" | "smart";
  telegramFlatFeeMinor: number | null;
  defaultLocale: "ar" | "en";
  currency: "EGP";
  coverMediaId: string | null;
  settingsRevision: number;
  status: "draft" | "active" | "suspended";
};

type SaveResponse = {
  settings: {
    settingsRevision: number;
    coverMediaId: string | null;
    storefrontLabelOverrides: StorefrontLabelOverridesByLocale;
  };
};

export function StoreSettingsForm({
  locale,
  storeId,
  settings,
  shippingZones,
  csrf,
  copy,
  common,
  labels,
  errors,
  disabled,
  pickup,
  showShipping,
  conversationsEnabled,
}: {
  storeId: string;
  settings: Settings;
  shippingZones: { id: string; name: string; feeMinor: number }[];
  locale: "ar" | "en";
  csrf: string;
  copy: CatalogCopy["setup"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  pickup: boolean;
  showShipping: boolean;
  conversationsEnabled: boolean;
}) {
  const router = useRouter();
  const [nameAr, setNameAr] = useState(settings.nameAr);
  const [nameEn, setNameEn] = useState(settings.nameEn);
  const [greetingAr, setGreetingAr] = useState(settings.greetingAr);
  const [greetingEn, setGreetingEn] = useState(settings.greetingEn);
  const [inquiryRecipient, setInquiryRecipient] = useState(settings.inquiryRecipient);
  const [hiddenEntries, setHiddenEntries] = useState(settings.hiddenStorefrontEntries);
  const [order, setOrder] = useState<StorefrontAction[]>(() =>
    isStorefrontOrder(settings.storefrontOrder) ? settings.storefrontOrder : [...defaultStorefrontOrder]);
  const [labelOverrides, setLabelOverrides] = useState<StorefrontLabelOverridesByLocale>(
    settings.storefrontLabelOverrides,
  );
  const [categoryLayout, setCategoryLayout] = useState(settings.categoryLayout);
  const [telegramStorefrontMode, setTelegramStorefrontMode] = useState(settings.telegramStorefrontMode);
  const [shippingMode, setShippingMode] = useState<"zones" | "flat" | "free" | "legacy">(
    settings.telegramFlatFeeMinor === 0 ? "free" :
      settings.telegramFlatFeeMinor !== null ? "flat" : settings.telegramDefaultZoneId ? "legacy" : "zones",
  );
  const [flatFee, setFlatFee] = useState(settings.telegramFlatFeeMinor
    ? moneyInputValue(settings.telegramFlatFeeMinor) : "");
  const legacyZone = shippingZones.find((zone) => zone.id === settings.telegramDefaultZoneId);
  const ar = locale === "ar";
  const labelIndex = ar ? 0 : 1;

  function moveAction(index: number, offset: number) {
    setOrder((previous) => {
      const next = [...previous];
      const target = index + offset;
      if (target < 0 || target >= next.length) return previous;
      [next[target], next[index]] = [next[index], next[target]];
      return next;
    });
  }

  const [supportPhone, setSupportPhone] = useState(settings.supportPhone);
  const [defaultLocale, setDefaultLocale] = useState<"ar" | "en">(settings.defaultLocale);
  const [coverMediaId, setCoverMediaId] = useState<string | null>(settings.coverMediaId);
  const [revision, setRevision] = useState(settings.settingsRevision);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending) return;
    const fee = !pickup && shippingMode === "flat" ? parseMoneyInput(flatFee) : undefined;
    if (fee === null || fee === 0) {
      setError(ar ? "أدخل رسوم شحن أكبر من صفر، أو اختر الشحن المجاني." : "Enter a shipping fee above zero, or select free shipping.");
      setFieldError("telegramFlatFeeMinor");
      setStatus(null);
      return;
    }
    setPending(true);
    setError(null);
    setFieldError(null);
    setStatus(null);
    try {
      const result = await postJson<SaveResponse>(
        `/api/stores/${storeId}/settings`,
        {
          nameAr,
          nameEn,
          greetingAr,
          greetingEn,
          supportPhone,
          inquiryRecipient,
          hiddenStorefrontEntries: hiddenEntries,
          storefrontOrder: order,
          storefrontLabelOverrides: labelOverrides,
          categoryLayout,
          telegramStorefrontMode,
          telegramDefaultZoneId: !pickup && shippingMode === "zones" ? null : undefined,
          telegramFlatFeeMinor: !pickup && shippingMode === "free" ? 0 : fee,
          defaultLocale,
          currency: "EGP",
          coverMediaId,
          expectedRevision: revision,
          operationKey,
        },
        { csrf },
      );
      setRevision(result.settings.settingsRevision);
      setCoverMediaId(result.settings.coverMediaId);
      setLabelOverrides(result.settings.storefrontLabelOverrides);
      setOperationKey(crypto.randomUUID());
      setStatus(copy.saved);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="form-card" onSubmit={submit} noValidate>
      <h2>{copy.title}</h2>
      <p className="muted">{copy.description}</p>
      <div className="field-row">
        <div className="field">
          <label htmlFor="store-name-ar">{copy.nameAr}</label>
          <input
            id="store-name-ar"
            lang="ar"
            dir="rtl"
            maxLength={80}
            required
            value={nameAr}
            readOnly={disabled}
            onChange={(event) => setNameAr(event.target.value)}
            aria-invalid={fieldError === "nameAr" || undefined}
          />
        </div>
        <div className="field">
          <label htmlFor="store-name-en">{copy.nameEn}</label>
          <input
            id="store-name-en"
            lang="en"
            dir="ltr"
            maxLength={80}
            required
            value={nameEn}
            readOnly={disabled}
            onChange={(event) => setNameEn(event.target.value)}
            aria-invalid={fieldError === "nameEn" || undefined}
          />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="store-greeting-ar">{copy.greetingAr}</label>
          <textarea
            id="store-greeting-ar"
            lang="ar"
            dir="rtl"
            maxLength={280}
            rows={3}
            required
            value={greetingAr}
            readOnly={disabled}
            onChange={(event) => setGreetingAr(event.target.value)}
            aria-invalid={fieldError === "greetingAr" || undefined}
          />
        </div>
        <div className="field">
          <label htmlFor="store-greeting-en">{copy.greetingEn}</label>
          <textarea
            id="store-greeting-en"
            lang="en"
            dir="ltr"
            maxLength={280}
            rows={3}
            required
            value={greetingEn}
            readOnly={disabled}
            onChange={(event) => setGreetingEn(event.target.value)}
            aria-invalid={fieldError === "greetingEn" || undefined}
          />
        </div>
      </div>
      <div className="field">
        <label htmlFor="store-support">{copy.supportPhone}</label>
        <input
          id="store-support"
          type="tel"
          inputMode="tel"
          dir="ltr"
          maxLength={20}
          required
          value={supportPhone}
          readOnly={disabled}
          onChange={(event) => setSupportPhone(event.target.value)}
          aria-invalid={fieldError === "supportPhone" || undefined}
        />
      </div>
      <MediaUploadField
        storeId={storeId}
        kind="store_cover"
        currentMediaId={coverMediaId}
        onUploaded={setCoverMediaId}
        copy={common}
        errors={errors}
        csrf={csrf}
        label={copy.cover}
        hint={copy.coverHint}
        disabled={disabled || pending}
      />
      {coverMediaId ? (
        <button className="button button-secondary" type="button" onClick={() => setCoverMediaId(null)} disabled={disabled || pending}>
          {common.remove}
        </button>
      ) : null}

      <details className="advanced-options" open={showShipping || undefined}>
        <summary>{copy.advancedTitle}</summary>
        <div className="advanced-options-body">
          <p className="form-note">{copy.advancedHint}</p>
          <div className="field-row">
            <div className="field">
              <label htmlFor="store-locale">{copy.defaultLocale}</label>
              <select
                id="store-locale"
                disabled={disabled || pending}
                value={defaultLocale}
                onChange={(event) => setDefaultLocale(event.target.value as "ar" | "en")}
              >
                <option value="ar">{labels.locale.ar}</option>
                <option value="en">{labels.locale.en}</option>
              </select>
            </div>
            <div className="field">
              <span className="field-label">{copy.currency}</span>
              <p className="readonly-value">{common.currency} (EGP)</p>
            </div>
          </div>
          <fieldset className="storefront-menu-settings" disabled={disabled || pending}>
            <legend>{locale === "ar" ? "أزرار الرئيسية في Telegram" : "Telegram home menu"}</legend>
            <p className="form-note">
              {locale === "ar" ? "عرض المنتجات والسلة يظهران دائمًا." : "All products and Cart are always visible."}
            </p>
            {order.map((entry, index) => {
              const required = entry === "products" || entry === "cart";
              const label = entry === "products" ? (ar ? "كل المنتجات" : "All products")
                : entry === "cart" ? (ar ? "السلة" : "Cart")
                  : storefrontMenuLabels[entry][labelIndex];
              return (
                <div key={entry} className="storefront-menu-option storefront-order-row">
                  <label>
                    <input type="checkbox" checked={required || !hiddenEntries.includes(entry)}
                      disabled={required} onChange={(event) => {
                        const visible = event.target.checked;
                        setHiddenEntries((previous) => visible ? previous.filter((item) => item !== entry) : [...previous, entry]);
                      }} />
                    {label}
                  </label>
                  <div className="storefront-reorder">
                    <button className="button button-secondary" type="button" disabled={index === 0}
                      aria-label={ar ? `تقديم ${label}` : `Move ${label} up`}
                      onClick={() => moveAction(index, -1)}>↑</button>
                    <button className="button button-secondary" type="button" disabled={index === order.length - 1}
                      aria-label={ar ? `تأخير ${label}` : `Move ${label} down`}
                      onClick={() => moveAction(index, 1)}>↓</button>
                  </div>
                </div>
              );
            })}
            <div className="field">
              <label htmlFor="telegram-categories">{ar ? "طريقة عرض الأقسام" : "Category layout"}</label>
              <select id="telegram-categories" value={categoryLayout}
                onChange={(event) => setCategoryLayout(event.target.value === "expanded" ? "expanded" : "grouped")}>
                <option value="grouped">{ar ? "داخل زر الأقسام" : "Group under Categories"}</option>
                <option value="expanded">{ar ? "عرض الأقسام مباشرة" : "List on home"}</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="telegram-shipping">{ar ? "طريقة حساب الشحن في Telegram" : "Telegram shipping pricing"}</label>
              <select id="telegram-shipping" value={shippingMode} aria-describedby="telegram-shipping-hint" disabled={pickup}
                onChange={(event) => {
                  const mode = event.target.value;
                  if (mode === "zones" || mode === "flat" || mode === "free" || mode === "legacy") {
                    setShippingMode(mode);
                  }
                }}>
                <option value="zones">{ar ? "عرض نطاقات الشحن للمشتري" : "Show delivery zones to buyers"}</option>
                <option value="flat">{ar ? "سعر موحّد — إخفاء اختيار المنطقة" : "Flat rate — hide zone selection"}</option>
                <option value="free">{ar ? "شحن مجاني — إخفاء اختيار المنطقة" : "Free shipping — hide zone selection"}</option>
                {settings.telegramDefaultZoneId && settings.telegramFlatFeeMinor === null ? (
                  <option value="legacy">{ar ? "المنطقة الافتراضية المحفوظة" : "Saved default zone"}{legacyZone ? ` · ${legacyZone.name}` : ""}</option>
                ) : null}
              </select>
              {shippingMode === "flat" ? (
                <div className="field">
                  <label htmlFor="telegram-shipping-fee">{ar ? "رسوم الشحن بالجنيه" : "Shipping fee in EGP"}</label>
                  <input id="telegram-shipping-fee" inputMode="decimal" dir="ltr" value={flatFee} disabled={pickup}
                    onChange={(event) => setFlatFee(event.target.value)}
                    aria-invalid={fieldError === "telegramFlatFeeMinor" || fieldError === "feeMinor" || undefined} />
                </div>
              ) : null}
              <p id="telegram-shipping-hint" className="form-note">
                {pickup ? myStoreCopy[locale].pickupShipping : shippingMode === "zones"
                  ? ar ? "اضبط التغطية والرسوم من إعدادات الشحن. يمكن للمشتري اختيار نطاق أو البحث باسم الوجهة."
                    : "Set coverage and fees in Shipping settings. Buyers can choose a zone or search by destination."
                  : ar ? "استخدم الإخفاء عندما تنطبق نفس الرسوم على كل العناوين التي تقبلها. يظل عنوان التوصيل مطلوبًا."
                    : "Hide selection when the same fee applies to every address you accept. The delivery address is still required."}
              </p>
            </div>
          </fieldset>
          <StorefrontLabelsEditor
            locale={locale}
            value={labelOverrides}
            onChange={setLabelOverrides}
            order={order}
            hiddenEntries={hiddenEntries}
            disabled={disabled || pending}
            errorField={fieldError}
          />
          <div className="field">
            <label htmlFor="telegram-display">{ar ? "طريقة العرض في Telegram" : "Telegram display mode"}</label>
            <select id="telegram-display" value={telegramStorefrontMode}
              disabled={disabled || pending} aria-describedby="telegram-display-hint"
              onChange={(event) => setTelegramStorefrontMode(event.target.value === "smart" ? "smart" : "classic")}>
              <option value="classic">{ar ? "كلاسيكي" : "Classic"}</option>
              <option value="smart">{ar ? "ذكي" : "Smart"}</option>
            </select>
            <p className="form-note" id="telegram-display-hint">
              {telegramStorefrontMode === "smart"
                ? ar ? "قد تظهر بطاقات منتجات محسّنة إذا كان البوت مشاركًا في التجربة. عند عدم إتاحة التحسين، يظهر العرض الكلاسيكي. تظل السلة وإتمام الطلب كلاسيكيين."
                  : "Enhanced product cards may appear for bots in the pilot. When enhancements are unavailable, buyers see Classic. Cart and checkout use Classic."
                : ar ? "يستخدم المتجر رسائل وأزرار تيليجرام العادية في صفحات المنتجات والسلة وإتمام الطلب."
                  : "The store uses standard Telegram messages and buttons for products, cart, and checkout."}
            </p>
          </div>
          <div className="field">
            <label htmlFor="inquiry-recipient">{locale === "ar" ? "مستلم استفسارات المنتجات (إشعار قديم أحادي الاتجاه)" : "Product inquiry recipient (legacy one-way alert)"}</label>
            <select id="inquiry-recipient" value={inquiryRecipient} disabled={disabled || pending}
              onChange={(event) => setInquiryRecipient(event.target.value === "notification" ? "notification" : "storefront")}>
              <option value="storefront">{locale === "ar" ? "الحساب المرتبط ببوت المتجر" : "Account linked to the storefront bot"}</option>
              <option value="notification">{locale === "ar" ? "الحساب المرتبط ببوت الإشعارات" : "Account linked to the notification bot"}</option>
            </select>
            <p className="form-note" id="inquiry-recipient-hint">
              {conversationsEnabled
                ? locale === "ar"
                  ? "مسار قديم لتنبيه «اسأل البائع» وجهة الاتصال فقط. لا يتحكم في محادثات العملاء ثنائية الاتجاه؛ تُدار محادثات العملاء من إعدادات تيليجرام."
                  : "Legacy one-way Ask Seller and contact destination only. It does not control two-way customer conversations; those are managed in Telegram settings."
                : locale === "ar"
                  ? "اربط حساب المستلم بالبوت المحدد قبل استقبال الاستفسارات."
                  : "Link the recipient account to the selected bot before receiving inquiries."}
            </p>
          </div>
        </div>
      </details>

      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
      <button className="button" type="submit" disabled={disabled || pending}>
        {pending ? common.saving : copy.save}
      </button>
      <p className="form-note">{copy.previewNote}</p>
      {settings.status === "draft" ? <p className="form-notice">{copy.draftNotice}</p> : null}
    </form>
  );
}
