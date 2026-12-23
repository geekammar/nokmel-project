"use client";

import { defaultStorefrontOrder, isStorefrontOrder, storefrontMenuLabels, type CategoryLayout } from "@/shared/storefront-menu";
import type { StorefrontLabelOverridesByLocale } from "@/shared/storefront-labels";
import { useMerchantOnline } from "./merchant-online";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError } from "./api";
import { MerchantEditRecovery } from "./merchant-edit-save";
import { useSettingsEditSave } from "./settings-edit-save";
import { errorMessage } from "./error-message";
import { MediaUploadField } from "./media-upload";
import { useSettingsDraft } from "./workspace-drafts";
import { StateMessage } from "./state-message";
import { StorefrontLabelsEditor } from "./storefront-labels-editor";
import type { CatalogCopy } from "@/i18n/catalog";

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
  telegramStorefrontMode: "classic" | "smart";
  defaultLocale: "ar" | "en";
  currency: "EGP";
  coverMediaId: string | null;
  settingsRevision: number;
  status: "draft" | "active" | "suspended";
};

type SavedSettings = Settings & { storeId: string; revision: number };

export function StoreSettingsForm({
  locale,
  storeId,
  settings,
  csrf,
  copy,
  common,
  labels,
  errors,
  disabled,
  mediaAvailable = true,
  openAdvanced,
  conversationsEnabled,
}: {
  storeId: string;
  settings: Settings;
  locale: "ar" | "en";
  csrf: string;
  copy: CatalogCopy["setup"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  mediaAvailable?: boolean;
  openAdvanced: boolean;
  conversationsEnabled: boolean;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const initial = {
    nameAr: settings.nameAr, nameEn: settings.nameEn,
    greetingAr: settings.greetingAr, greetingEn: settings.greetingEn,
    inquiryRecipient: settings.inquiryRecipient, hiddenEntries: settings.hiddenStorefrontEntries,
    order: isStorefrontOrder(settings.storefrontOrder) ? settings.storefrontOrder : [...defaultStorefrontOrder],
    labelOverrides: settings.storefrontLabelOverrides, categoryLayout: settings.categoryLayout,
    telegramStorefrontMode: settings.telegramStorefrontMode, supportPhone: settings.supportPhone,
    defaultLocale: settings.defaultLocale, coverMediaId: settings.coverMediaId,
  };
  const draft = useSettingsDraft("storefront", initial, settings.settingsRevision);
  const { nameAr, nameEn, greetingAr, greetingEn, inquiryRecipient, hiddenEntries, order, labelOverrides,
    categoryLayout, telegramStorefrontMode, supportPhone, defaultLocale, coverMediaId } = draft.values;
  const { revision } = draft;
  const ar = locale === "ar";
  const labelIndex = ar ? 0 : 1;

  function moveAction(index: number, offset: number) {
    const next = [...order];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[target], next[index]] = [next[index], next[target]];
    draft.change("order", next);
  }

  const mutation = useSettingsEditSave<SavedSettings>({ endpoint: `/api/stores/${storeId}/settings`, storeId, csrf });
  const pending = mutation.pending;
  const body = {
    nameAr, nameEn, greetingAr, greetingEn, supportPhone, inquiryRecipient,
    hiddenStorefrontEntries: hiddenEntries, storefrontOrder: order, storefrontLabelOverrides: labelOverrides,
    categoryLayout, telegramStorefrontMode, defaultLocale, currency: "EGP", coverMediaId,
    expectedRevision: revision,
  };
  const blocked = mutation.blocked(body);
  const [coverPending, setCoverPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || coverPending || blocked) return;
    setError(null);
    setFieldError(null);
    setStatus(null);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      const saved = result.row;
      draft.accept({
        nameAr: saved.nameAr, nameEn: saved.nameEn, greetingAr: saved.greetingAr, greetingEn: saved.greetingEn,
        inquiryRecipient: saved.inquiryRecipient, hiddenEntries: saved.hiddenStorefrontEntries,
        order: isStorefrontOrder(saved.storefrontOrder) ? saved.storefrontOrder : [...defaultStorefrontOrder],
        labelOverrides: saved.storefrontLabelOverrides, categoryLayout: saved.categoryLayout,
        telegramStorefrontMode: saved.telegramStorefrontMode, supportPhone: saved.supportPhone,
        defaultLocale: saved.defaultLocale, coverMediaId: saved.coverMediaId,
      }, saved.revision);
      setStatus(copy.saved);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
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
            readOnly={disabled || pending}
            onChange={(event) => draft.change("nameAr", event.target.value)}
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
            readOnly={disabled || pending}
            onChange={(event) => draft.change("nameEn", event.target.value)}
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
            readOnly={disabled || pending}
            onChange={(event) => draft.change("greetingAr", event.target.value)}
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
            readOnly={disabled || pending}
            onChange={(event) => draft.change("greetingEn", event.target.value)}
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
          readOnly={disabled || pending}
          onChange={(event) => draft.change("supportPhone", event.target.value)}
          aria-invalid={fieldError === "supportPhone" || undefined}
        />
      </div>
      <MediaUploadField
        storeId={storeId}
        kind="store_cover"
        currentMediaId={coverMediaId}
        onPendingChange={setCoverPending}
        onUploaded={(value) => draft.change("coverMediaId", value)}
        copy={common}
        errors={errors}
        csrf={csrf}
        label={copy.cover}
        hint={mediaAvailable ? copy.coverHint : errorMessage(errors, "upload_disabled")}
        disabled={!online || disabled || pending || !mediaAvailable}
      />
      {coverMediaId ? (
        <button className="button button-secondary" type="button" onClick={() => draft.change("coverMediaId", null)} disabled={disabled || pending}>
          {common.remove}
        </button>
      ) : null}

      <details className="advanced-options" open={openAdvanced || undefined}>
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
                onChange={(event) => draft.change("defaultLocale", event.target.value as "ar" | "en")}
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
                        draft.change("hiddenEntries", visible ? hiddenEntries.filter((item) => item !== entry) : [...hiddenEntries, entry]);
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
                onChange={(event) => draft.change("categoryLayout", event.target.value === "expanded" ? "expanded" : "grouped")}>
                <option value="grouped">{ar ? "داخل زر الأقسام" : "Group under Categories"}</option>
                <option value="expanded">{ar ? "عرض الأقسام مباشرة" : "List on home"}</option>
              </select>
            </div>
          </fieldset>
          <StorefrontLabelsEditor
            locale={locale}
            value={labelOverrides}
            onChange={(value) => draft.change("labelOverrides", value)}
            order={order}
            hiddenEntries={hiddenEntries}
            disabled={disabled || pending}
            errorField={fieldError}
          />
          <div className="field">
            <label htmlFor="telegram-display">{ar ? "طريقة العرض في Telegram" : "Telegram display mode"}</label>
            <select id="telegram-display" value={telegramStorefrontMode}
              disabled={disabled || pending} aria-describedby="telegram-display-hint"
              onChange={(event) => draft.change("telegramStorefrontMode", event.target.value === "smart" ? "smart" : "classic")}>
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
              onChange={(event) => draft.change("inquiryRecipient", event.target.value === "notification" ? "notification" : "storefront")}>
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

      {draft.dirty ? <p className="form-note">{ar ? "تعديلات غير محفوظة. تظل هنا أثناء تنقلك داخل المتجر." : "Unsaved changes stay here while you browse this store."} · <button className="text-link" type="button" disabled={pending || coverPending || mutation.recovery !== null} onClick={() => { draft.accept(initial, settings.settingsRevision); setError(null); setStatus(null); }}>{ar ? "تجاهل التعديلات" : "Discard changes"}</button></p> : null}
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
      <MerchantEditRecovery recovery={mutation.recovery} blocked={blocked} copy={common.editRecovery} />
      <div className="merchant-form-actions">
      <button className="button" type="submit" disabled={!online || disabled || pending || coverPending || blocked}>
        {mutation.label(common, copy.save)}
      </button>
      </div>
      <p className="form-note">{copy.previewNote}</p>
      {settings.status === "draft" ? <p className="form-notice">{copy.draftNotice}</p> : null}
    </form>
  );
}
