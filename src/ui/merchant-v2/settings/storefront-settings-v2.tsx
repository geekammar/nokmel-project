"use client";

import { storefrontPresets, matchStorefrontPreset, presetLabelOverrides } from "./storefront-presets";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import type { StorefrontLabelOverridesByLocale } from "@/shared/storefront-labels";
import {
  defaultStorefrontOrder,
  isStorefrontOrder,
  storefrontMenuLabels,
  type CategoryLayout,
  type StorefrontAction,
} from "@/shared/storefront-menu";
import { ApiClientError, clearUncertainOperation } from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { MerchantEditRecovery } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { useSettingsEditSave } from "@/ui/settings-edit-save";
import { useSettingsDraft, useWorkspaceSlot } from "@/ui/workspace-drafts";
import { MerchantButton, MerchantNotice, MerchantStatusBadge } from "../index";
import { MediaCoverFieldV2 } from "./media-cover-field-v2";
import {
  resolveSmartPresentationState,
  type SmartStorefrontEligibility,
} from "./smart-eligibility";
import { StorefrontLabelsEditorV2 } from "./storefront-labels-editor-v2";
import styles from "./settings.module.css";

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
  automaticDeliveryDefault?: boolean;
  categoryLayout: CategoryLayout;
  telegramStorefrontMode: "classic" | "smart";
  defaultLocale: "ar" | "en";
  currency: "EGP";
  coverMediaId: string | null;
  settingsRevision: number;
  status: "draft" | "active" | "suspended";
};

type SavedSettings = Settings & { storeId: string; revision: number };

/**
 * Unified Storefront Settings V2 covering:
 * - M46: Store Identity (Arabic/English names, status)
 * - M48: Store Welcome Greetings
 * - M44: Store Customer Support (#store-support, mandatory supportPhone)
 * - M47: Store Cover & Media (MediaCoverFieldV2)
 * - Collapsible Advanced Options (.advanced-options):
 *   - M49: Store Content Language (defaultLocale, read-only EGP)
 *   - M52: Storefront Organization (order, visibility, categoryLayout)
 *   - M53: Storefront Label Customization (StorefrontLabelsEditorV2)
 *   - M51: Classic / Smart Storefront (preference vs actual eligibility)
 *   - M44 Legacy: inquiryRecipient (explicitly separate from Conversations)
 *
 * Uses ONE unified useSettingsDraft + useSettingsEditSave so every save sends
 * the full canonical payload with expectedRevision + operationKey.
 */
export function StorefrontSettingsV2({
  guided = false,
  locale,
  storeId,
  settings,
  csrf,
  copy,
  v2Copy,
  common,
  labels,
  errors,
  disabled,
  mediaAvailable = true,
  openAdvanced = false,
  quickCustomize = false,
  conversationsEnabled,
  smartEligibility,
}: {
  storeId: string;
  guided?: boolean;
  settings: Settings;
  locale: "ar" | "en";
  csrf: string;
  copy: CatalogCopy["setup"];
  v2Copy: MerchantV2SettingsCopy;
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  mediaAvailable?: boolean;
  openAdvanced?: boolean;
  quickCustomize?: boolean;
  conversationsEnabled: boolean;
  smartEligibility: SmartStorefrontEligibility;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const initial = {
    nameAr: settings.nameAr,
    nameEn: settings.nameEn,
    greetingAr: settings.greetingAr,
    greetingEn: settings.greetingEn,
    inquiryRecipient: settings.inquiryRecipient,
    hiddenEntries: settings.hiddenStorefrontEntries,
    order: isStorefrontOrder(settings.storefrontOrder)
      ? settings.storefrontOrder
      : [...defaultStorefrontOrder],
    labelOverrides: settings.storefrontLabelOverrides,
    automaticDeliveryDefault: settings.automaticDeliveryDefault ?? false,
    categoryLayout: settings.categoryLayout,
    telegramStorefrontMode: settings.telegramStorefrontMode,
    supportPhone: settings.supportPhone,
    defaultLocale: settings.defaultLocale,
    coverMediaId: settings.coverMediaId,
  };
  const draft = useSettingsDraft(guided ? "launch-profile" : "storefront", initial, settings.settingsRevision);
  const {
    nameAr,
    nameEn,
    greetingAr,
    greetingEn,
    inquiryRecipient,
    hiddenEntries,
    order,
    labelOverrides,
    automaticDeliveryDefault,
    categoryLayout,
    telegramStorefrontMode,
    supportPhone,
    defaultLocale,
    coverMediaId,
  } = draft.values;
  const { revision } = draft;
  const ar = locale === "ar";

  const mutation = useSettingsEditSave<SavedSettings>({
    endpoint: `/api/stores/${storeId}/settings`,
    storeId,
    csrf,
  });
  const pending = mutation.pending;
  const body = {
    nameAr,
    nameEn,
    greetingAr,
    greetingEn,
    supportPhone,
    inquiryRecipient,
    hiddenStorefrontEntries: hiddenEntries,
    storefrontOrder: order,
    storefrontLabelOverrides: labelOverrides,
    automaticDeliveryDefault,
    categoryLayout,
    telegramStorefrontMode,
    defaultLocale,
    currency: "EGP",
    coverMediaId,
    expectedRevision: revision,
  };
  const blocked = mutation.blocked(body);
  const [coverPending, setCoverPending] = useState(false);
  const [savedMode, setSavedMode] = useState<"classic" | "smart">(settings.telegramStorefrontMode);
  const [savedCoverMediaId, setSavedCoverMediaId] = useState<string | null>(settings.coverMediaId);
  const [coverJustDetached, setCoverJustDetached] = useState(false);
  const [coverJustSavedAttached, setCoverJustSavedAttached] = useState(false);
  const [coverResetToken, setCoverResetToken] = useState(0);
  const coverHoldSlot = useWorkspaceSlot<{ operationKey: string }>(`media-cover-hold:${storeId}`);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || coverPending || blocked) return;
    setError(null);
    setFieldError(null);
    setStatus(null);
    setCoverJustDetached(false);
    setCoverJustSavedAttached(false);
    const previousSavedCover = savedCoverMediaId;
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      const saved = result.row;
      draft.accept(
        {
          nameAr: saved.nameAr,
          nameEn: saved.nameEn,
          greetingAr: saved.greetingAr,
          greetingEn: saved.greetingEn,
          inquiryRecipient: saved.inquiryRecipient,
          hiddenEntries: saved.hiddenStorefrontEntries,
          order: isStorefrontOrder(saved.storefrontOrder)
            ? saved.storefrontOrder
            : [...defaultStorefrontOrder],
          labelOverrides: saved.storefrontLabelOverrides,
          automaticDeliveryDefault: saved.automaticDeliveryDefault ?? false,
          categoryLayout: saved.categoryLayout,
          telegramStorefrontMode: saved.telegramStorefrontMode,
          supportPhone: saved.supportPhone,
          defaultLocale: saved.defaultLocale,
          coverMediaId: saved.coverMediaId,
        },
        saved.revision,
      );
      setSavedMode(saved.telegramStorefrontMode);
      setSavedCoverMediaId(saved.coverMediaId);
      if (previousSavedCover !== null && saved.coverMediaId === null) {
        setCoverJustDetached(true);
      } else if (saved.coverMediaId !== null && saved.coverMediaId !== previousSavedCover) {
        setCoverJustSavedAttached(true);
      }
      setStatus(copy.saved);
      if (guided) {
        window.location.assign(`/${locale}/app/stores/${storeId}?setup=guide`);
        return;
      }
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    }
  }

  if (guided) {
    const selected = matchStorefrontPreset(labelOverrides);
    const locked = disabled || pending || coverPending;
    const fields = ["nameAr", "nameEn", "greetingAr", "greetingEn", "supportPhone"] as const;
    return (
      <form className={styles.formRoot} onSubmit={submit} data-launch="profile">
        <section className={styles.sectionCard}>
          <h2 className={styles.sectionTitle}>{ar ? "ماذا تبيع؟" : "What do you sell?"}</h2>
          <p>{ar ? "حفظ اختيار جديد يستبدل تسميات الأزرار بالعربية والإنجليزية ويضبط التسليم التلقائي للمنتجات الجديدة فقط. لن تتغير منتجاتك الحالية." : "Saving a new choice replaces both languages’ button labels and sets the delivery default for new products. Existing products stay unchanged."}</p>
          <div className={styles.fieldGrid}>
            {storefrontPresets.map(({ id, title, example }) => (
              <button type="button" key={id} aria-pressed={selected === id} data-activity={id}
                className={selected === id ? "button" : "button button-secondary"}
                disabled={locked} onClick={() => {
                  draft.change("labelOverrides", presetLabelOverrides(id));
                  draft.change("automaticDeliveryDefault", id === "courses" || id === "digital");
                }}>
                <span>{selected === id ? "✓ " : ""}{title[locale]}<br /><small>{example[locale]}</small></span>
              </button>
            ))}
          </div>
          {automaticDeliveryDefault && <p>{ar ? "التسليم التلقائي يحتاج محتوى وطريقة دفع متوافقة. اختيار النشاط وحده لا يفعّل البيع الرقمي." : "Automatic delivery requires content and compatible payment. This choice alone does not enable digital checkout."}</p>}
          <details open={fields.some(key => !draft.values[key] || fieldError === key)}>
            <summary>{ar ? "اسم المتجر والترحيب والتواصل" : "Store name, welcome and contact"}</summary>
            {fields.map(key => (
              <label className={styles.field} key={key}>
                {copy[key]}
                <input className={styles.input} value={draft.values[key]} dir="auto"
                  type={key === "supportPhone" ? "tel" : "text"} disabled={locked}
                  onChange={event => draft.change(key, event.target.value)} />
              </label>
            ))}
          </details>
          {error && <p role="alert">{error}</p>}
          {(!online || blocked) && <p role="alert">{ar ? "تحقق من الاتصال وأعد تحميل الصفحة لمراجعة آخر حفظ." : "Check your connection and reload to review the last save."}</p>}
          <button type="submit" className="button" disabled={locked || !draft.dirty || !online || blocked}>
            {ar ? "حفظ ومتابعة" : "Save and continue"}
          </button>
        </section>
      </form>
    );
  }

  const smartState = resolveSmartPresentationState(
    savedMode,
    telegramStorefrontMode,
    smartEligibility,
    v2Copy,
  );

  return (
    <form
      className={`form-card ${styles.formRoot}`}
      onSubmit={submit}
      noValidate
      data-merchant-v2="storefront-settings-form"
    >
      {/* Keep field-row direct child before advanced-options for parity */}
      <section
        className={`field-row ${styles.sectionCard}`}
        aria-labelledby="m46-identity-title"
        data-merchant-v2="m46-store-identity"
      >
        <div className={styles.sectionHeader}>
          <h2 id="m46-identity-title" className={styles.sectionTitle}>
            {v2Copy.identitySectionTitle}
          </h2>
          <MerchantStatusBadge
            tone={settings.status === "active" ? "success" : settings.status === "suspended" ? "error" : "warning"}
            className={styles.badgeIsolate}
          >
            {labels.storeStatus[settings.status]}
          </MerchantStatusBadge>
        </div>
        <p className={styles.noteText}>
          {v2Copy.identitySectionHint} {v2Copy.identityAppLocaleNote}
        </p>
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="store-name-ar">
              {copy.nameAr}
            </label>
            <input
              id="store-name-ar"
              className={styles.input}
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
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="store-name-en">
              {copy.nameEn}
            </label>
            <input
              id="store-name-en"
              className={styles.input}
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
      </section>

      {/* M48 — Store Welcome Greetings */}
      <section
        className={styles.sectionCard}
        aria-labelledby="m48-welcome-title"
        data-merchant-v2="m48-welcome-section"
      >
        <h2 id="m48-welcome-title" className={styles.sectionTitle}>
          {v2Copy.welcomeSectionTitle}
        </h2>
        <p className={styles.noteText}>{v2Copy.welcomeSectionHint}</p>
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="store-greeting-ar">
              {copy.greetingAr}
            </label>
            <textarea
              id="store-greeting-ar"
              className={styles.textarea}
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
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="store-greeting-en">
              {copy.greetingEn}
            </label>
            <textarea
              id="store-greeting-en"
              className={styles.textarea}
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
        <p className={styles.noteText}>{v2Copy.welcomePreviewNote}</p>
      </section>

      {/* M44 — Store Customer Support (#store-support target) */}
      <section
        className={styles.sectionCard}
        aria-labelledby="m44-support-title"
        data-merchant-v2="m44-customer-support"
      >
        <h2 id="m44-support-title" className={styles.sectionTitle}>
          {v2Copy.supportSectionTitle}
        </h2>
        <p className={styles.noteText}>{v2Copy.supportSectionHint}</p>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="store-support">
            {copy.supportPhone}
          </label>
          <input
            id="store-support"
            className={styles.input}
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
          <p className={styles.noteText}>{v2Copy.supportRequiredNote}</p>
        </div>
      </section>

      {/* M47 — Store Cover & Media */}
      <section className={styles.sectionCard} aria-labelledby="m47-cover-title">
        <h2 id="m47-cover-title" className={styles.sectionTitle}>
          {v2Copy.coverSectionTitle}
        </h2>
        <MediaCoverFieldV2
          key={coverResetToken}
          storeId={storeId}
          currentMediaId={coverMediaId}
          savedMediaId={savedCoverMediaId}
          justDetached={coverJustDetached}
          justSavedAttached={coverJustSavedAttached}
          onPendingChange={setCoverPending}
          onUploaded={(value) => {
            setCoverJustDetached(false);
            setCoverJustSavedAttached(false);
            draft.change("coverMediaId", value);
          }}
          onRemove={() => {
            setCoverJustDetached(false);
            setCoverJustSavedAttached(false);
            draft.change("coverMediaId", null);
          }}
          copy={common}
          v2Copy={v2Copy}
          errors={errors}
          csrf={csrf}
          label={copy.cover}
          disabled={disabled || pending}
          online={online}
          mediaAvailable={mediaAvailable}
        />
      </section>

      {/* Collapsible Advanced Options (M49, M52, M53, M51, Legacy M44 inquiryRecipient) */}
      <details
        className={`advanced-options ${styles.disclosure}`}
        open={openAdvanced || undefined}
        data-merchant-v2="settings-advanced-options"
      >
        <summary className={styles.disclosureSummary}>{copy.advancedTitle}</summary>
        <div className={styles.disclosureBody}>
          <p className={styles.noteText}>{copy.advancedHint}</p>

          {/* M53 — Storefront Label Customization */}
          <StorefrontLabelsEditorV2
            locale={locale}
            v2Copy={v2Copy}
            value={labelOverrides}
            onChange={(value) => draft.change("labelOverrides", value)}
            onPreset={(id) => draft.change("automaticDeliveryDefault", id === "courses" || id === "digital")}
            order={order}
            hiddenEntries={hiddenEntries}
            disabled={disabled || pending}
            errorField={fieldError}
            quickCustomize={quickCustomize}
            quickSaveDisabled={!draft.dirty || !online || disabled || pending || coverPending || blocked}
          />

          <label className={styles.fieldLabel}>
            <input type="checkbox" checked={automaticDeliveryDefault} disabled={disabled || pending}
              onChange={(event) => draft.change("automaticDeliveryDefault", event.target.checked)} />
            {" "}{ar ? "التسليم التلقائي افتراضيًا للمنتجات الجديدة" : "Automatic delivery by default for new products"}
          </label>

          {/* M49 — Store Content Language & Currency */}
          <div className={styles.fieldGrid} data-merchant-v2="m49-store-language">
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="store-locale">
                {copy.defaultLocale}
              </label>
              <select
                id="store-locale"
                className={styles.select}
                disabled={disabled || pending}
                value={defaultLocale}
                onChange={(event) => draft.change("defaultLocale", event.target.value as "ar" | "en")}
              >
                <option value="ar">{labels.locale.ar}</option>
                <option value="en">{labels.locale.en}</option>
              </select>
              <p className={styles.noteText}>{v2Copy.languageAppSeparateNote}</p>
            </div>
            <div className={styles.field}>
              <span className={styles.fieldLabel}>{copy.currency}</span>
              <p className={styles.readonlyChip}>
                {common.currency} (<bdi dir="ltr">EGP</bdi>)
              </p>
            </div>
          </div>

          {/* M52 — Storefront Organization */}
          <fieldset
            className={`storefront-menu-settings ${styles.fieldsetReset}`}
            disabled={disabled || pending}
            data-merchant-v2="m52-storefront-org"
          >
            <legend className={styles.legendTitle}>
              {ar ? "أزرار الرئيسية في Telegram" : "Telegram home menu"}
            </legend>
            <p className={styles.noteText}>{v2Copy.orgRequiredNote}</p>
            <StorefrontOrderEditor
              order={order}
              hiddenEntries={hiddenEntries}
              locale={locale}
              disabled={disabled || pending}
              onOrderChange={(next) => draft.change("order", next)}
              onVisibilityChange={(entry, visible) => draft.change(
                "hiddenEntries",
                visible ? hiddenEntries.filter((item) => item !== entry) : [...hiddenEntries, entry],
              )}
            />
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="telegram-categories">
                {ar ? "طريقة عرض الأقسام" : "Category layout"}
              </label>
              <select
                id="telegram-categories"
                className={styles.select}
                value={categoryLayout}
                onChange={(event) =>
                  draft.change("categoryLayout", event.target.value === "expanded" ? "expanded" : "grouped")
                }
              >
                <option value="grouped">{ar ? "داخل زر الأقسام" : "Group under Categories"}</option>
                <option value="expanded">{ar ? "عرض الأقسام مباشرة" : "List on home"}</option>
              </select>
              <p className={styles.noteText}>{v2Copy.orgCategoryHint}</p>
            </div>
          </fieldset>

          {/* M51 — Classic / Smart Storefront */}
          <div className={styles.field} data-merchant-v2="m51-smart-mode">
            <label className={styles.fieldLabel} htmlFor="telegram-display">
              {ar ? "طريقة العرض في Telegram" : "Telegram display mode"}
            </label>
            <select
              id="telegram-display"
              className={styles.select}
              value={telegramStorefrontMode}
              disabled={disabled || pending}
              aria-describedby="telegram-display-hint"
              onChange={(event) =>
                draft.change("telegramStorefrontMode", event.target.value === "smart" ? "smart" : "classic")
              }
            >
              <option value="classic">{ar ? "كلاسيكي" : "Classic"}</option>
              <option value="smart">{ar ? "ذكي" : "Smart"}</option>
            </select>
            <dl className={styles.statusGrid}>
              <div className={styles.statusCell} data-merchant-v2="m51-saved-pref">
                <dt className={styles.statusCellLabel}>{v2Copy.smartPrefLabel}</dt>
                <dd className={styles.statusCellValue}>
                  {smartState.savedMode === "smart" ? v2Copy.smartModeSmart : v2Copy.smartModeClassic}
                </dd>
              </div>
              <div className={styles.statusCell} data-merchant-v2="m51-actual-status">
                <dt className={styles.statusCellLabel}>{v2Copy.smartActualLabel}</dt>
                <dd className={styles.statusCellValue}>
                  <span data-merchant-v2="m51-status-badge" style={{ display: "inline-flex" }}>
                    <MerchantStatusBadge
                      tone={smartState.badgeTone}
                      className={`${styles.badgeIsolate} ${styles.smartBadgeCompact}`}
                    >
                      {smartState.badgeLabel}
                    </MerchantStatusBadge>
                  </span>
                </dd>
              </div>
            </dl>
            <div className={styles.smartReasonBlock}>
              <p
                className={styles.noteText}
                id="telegram-display-hint"
                data-merchant-v2="m51-fallback-reason"
              >
                {smartState.reasonText}
              </p>
              {smartState.hasUnsavedChange && smartState.draftEffectText ? (
                <MerchantNotice
                  className={styles.noticeIsolate}
                  tone="info"
                  icon="info"
                  data-merchant-v2="m51-draft-effect"
                >
                  <strong>
                    {v2Copy.smartDraftLabel}:{" "}
                    {smartState.draftMode === "smart" ? v2Copy.smartModeSmart : v2Copy.smartModeClassic}
                  </strong>
                  {" — "}
                  {v2Copy.smartDraftEffectLabel}: {smartState.draftEffectText}
                </MerchantNotice>
              ) : null}
              {smartState.showBuyerClassicNote ? (
                <p className={styles.noteText} data-merchant-v2="m51-buyer-classic-note">
                  {v2Copy.smartBuyerClassicNote}
                </p>
              ) : null}
            </div>
          </div>

          {/* M44 Legacy One-Way Inquiry Recipient */}
          <div className={styles.field} data-merchant-v2="m44-legacy-inquiry">
            <label className={styles.fieldLabel} htmlFor="inquiry-recipient">
              {ar
                ? "مستلم استفسارات المنتجات (إشعار قديم أحادي الاتجاه)"
                : "Product inquiry recipient (legacy one-way alert)"}
            </label>
            <select
              id="inquiry-recipient"
              className={styles.select}
              value={inquiryRecipient}
              disabled={disabled || pending}
              onChange={(event) =>
                draft.change("inquiryRecipient", event.target.value === "notification" ? "notification" : "storefront")
              }
            >
              <option value="storefront">
                {ar ? "الحساب المرتبط ببوت المتجر" : "Account linked to the storefront bot"}
              </option>
              <option value="notification">
                {ar ? "الحساب المرتبط ببوت الإشعارات" : "Account linked to the notification bot"}
              </option>
            </select>
            <p className={styles.noteText} id="inquiry-recipient-hint">
              {conversationsEnabled
                ? v2Copy.supportLegacyNote
                : ar
                  ? "اربط حساب المستلم بالبوت المحدد قبل استقبال الاستفسارات."
                  : "Link the recipient account to the selected bot before receiving inquiries."}
            </p>
          </div>
        </div>
      </details>

      {draft.dirty ? (
        <div className={styles.dirtyBar} role="status" data-merchant-v2="settings-dirty-banner">
          <span>{v2Copy.unsavedBanner}</span>
          <button
            className={styles.textLinkBtn}
            type="button"
            disabled={pending || coverPending || mutation.recovery !== null}
            onClick={() => {
              const priorCoverHold = coverHoldSlot.read();
              if (priorCoverHold) {
                clearUncertainOperation(`media:${storeId}:store_cover:${priorCoverHold.operationKey}`);
                coverHoldSlot.clear();
              }
              draft.accept(initial, settings.settingsRevision);
              setSavedMode(settings.telegramStorefrontMode);
              setSavedCoverMediaId(settings.coverMediaId);
              setCoverJustDetached(false);
              setCoverJustSavedAttached(false);
              setCoverResetToken((token) => token + 1);
              setError(null);
              setStatus(null);
            }}
          >
            {v2Copy.discardAction}
          </button>
        </div>
      ) : null}

      {error ? (
        <MerchantNotice
          className={`form-error ${styles.noticeIsolate}`}
          tone="error"
          icon="error"
          role="alert"
          data-merchant-v2="settings-save-error"
        >
          {error}
        </MerchantNotice>
      ) : null}
      {status ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="success"
          role="status"
          data-merchant-v2="settings-save-success"
        >
          {status}
        </MerchantNotice>
      ) : null}

      <MerchantEditRecovery
        recovery={mutation.recovery}
        blocked={blocked}
        copy={common.editRecovery}
        onDismiss={mutation.acknowledgeReview}
      />

      <div id="storefront-save" className={styles.saveCard}>
        <MerchantButton
          type="submit"
          variant="primary"
          fullWidth
          disabled={!online || disabled || pending || coverPending || blocked}
          data-merchant-v2="settings-save-button"
        >
          {mutation.label(common, copy.save)}
        </MerchantButton>
        <p className={styles.noteText}>{copy.previewNote}</p>
        {settings.status === "draft" ? (
          <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info">
            {copy.draftNotice}
          </MerchantNotice>
        ) : null}
      </div>
    </form>
  );
}

type DragAttempt = {
  entry: StorefrontAction;
  pointerId: number;
  startY: number;
  y: number;
  moved: boolean;
  target: number;
};

function StorefrontOrderEditor({
  order,
  hiddenEntries,
  locale,
  disabled,
  onOrderChange,
  onVisibilityChange,
}: {
  order: StorefrontAction[];
  hiddenEntries: string[];
  locale: "ar" | "en";
  disabled: boolean;
  onOrderChange: (order: StorefrontAction[]) => void;
  onVisibilityChange: (entry: StorefrontAction, visible: boolean) => void;
}) {
  const ar = locale === "ar";
  const listRef = useRef<HTMLDivElement>(null);
  const attempt = useRef<DragAttempt | null>(null);
  const frame = useRef<number | null>(null);
  const suppressDragClick = useRef(false);
  const [drag, setDrag] = useState<{ entry: StorefrontAction; target: number } | null>(null);
  const [positionMenu, setPositionMenu] = useState<StorefrontAction | null>(null);
  const [announcement, setAnnouncement] = useState("");

  function labelOf(entry: StorefrontAction) {
    if (entry === "products") return ar ? "كل المنتجات" : "All products";
    if (entry === "cart") return ar ? "السلة" : "Cart";
    return storefrontMenuLabels[entry][ar ? 0 : 1];
  }

  function move(entry: StorefrontAction, target: number) {
    if (disabled) return;
    const from = order.indexOf(entry);
    if (from < 0 || target < 0 || target >= order.length || from === target) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(target, 0, entry);
    onOrderChange(next);
    setAnnouncement(ar ? `تم نقل ${labelOf(entry)} إلى الموضع ${target + 1}` : `Moved ${labelOf(entry)} to position ${target + 1}`);
  }

  function updateTarget(current: DragAttempt) {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-storefront-entry]") ?? []);
    if (!rows.length) return;
    const target = rows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return current.y < rect.top + rect.height / 2;
    });
    // Position is the row nearest the pointer, including above/below the list.
    const index = target < 0 ? rows.length - 1 : Math.max(0, target - 1);
    const nearest = rows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return current.y >= rect.top && current.y <= rect.bottom;
    });
    const next = nearest < 0 ? index : nearest;
    if (current.target !== next || !current.moved) current.target = next;
    setDrag((previous) => previous?.entry === current.entry && previous.target === next ? previous : { entry: current.entry, target: next });
  }

  function animateDrag() {
    const current = attempt.current;
    if (!current?.moved || disabled || listRef.current?.closest("fieldset")?.disabled) {
      if (current) stopDrag(false);
      frame.current = null;
      return;
    }
    const nav = document.querySelector<HTMLElement>('[data-merchant-v2="nav"]');
    const bottom = Math.min(window.innerHeight, nav?.getBoundingClientRect().top ?? window.innerHeight);
    if (current.y > bottom - 48) window.scrollBy(0, 10);
    else if (current.y < 100) window.scrollBy(0, -10);
    updateTarget(current);
    frame.current = requestAnimationFrame(animateDrag);
  }

  function stopDrag(commit: boolean) {
    const current = attempt.current;
    attempt.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    if (current?.moved) {
      suppressDragClick.current = true;
      if (commit) move(current.entry, current.target);
    }
    setDrag(null);
  }

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    attempt.current = null;
  }, []);

  function startDrag(event: PointerEvent<HTMLButtonElement>, entry: StorefrontAction, index: number) {
    if (disabled || !event.isPrimary || event.button !== 0 || attempt.current) return;
    suppressDragClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    attempt.current = { entry, pointerId: event.pointerId, startY: event.clientY, y: event.clientY, moved: false, target: index };
  }

  function trackDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = attempt.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (disabled) { stopDrag(false); return; }
    current.y = event.clientY;
    if (!current.moved && Math.abs(current.y - current.startY) < 8) return;
    current.moved = true;
    setPositionMenu(null);
    updateTarget(current);
    if (frame.current === null) frame.current = requestAnimationFrame(animateDrag);
  }

  return (
    <div className={styles.orderList} ref={listRef} data-merchant-v2="storefront-reorder-list">
      {order.map((entry, index) => {
        const required = entry === "products" || entry === "cart";
        const label = labelOf(entry);
        const visible = required || !hiddenEntries.includes(entry);
        return (
          <div
            key={entry}
            data-storefront-entry={entry}
            className={`storefront-menu-option storefront-order-row ${styles.orderRow} ${styles.dragOrderRow}${drag?.entry === entry ? ` ${styles.dragSource}` : ""}${drag && drag.entry !== entry && drag.target === index ? ` ${styles.dragTarget}` : ""}`}
          >
            <button
              type="button"
              className={styles.dragHandle}
              disabled={disabled}
              aria-label={ar ? `ترتيب ${label}` : `Reorder ${label}`}
              aria-expanded={positionMenu === entry}
              data-merchant-v2="storefront-drag-handle"
              onPointerDown={(event) => startDrag(event, entry, index)}
              onPointerMove={trackDrag}
              onPointerUp={(event) => {
                if (attempt.current?.pointerId === event.pointerId) stopDrag(true);
              }}
              onPointerCancel={() => stopDrag(false)}
              onLostPointerCapture={() => { if (attempt.current?.entry === entry) stopDrag(false); }}
              onClick={(event) => {
                if (disabled) return;
                if (event.detail > 0 && suppressDragClick.current) {
                  suppressDragClick.current = false;
                  return;
                }
                setPositionMenu((current) => current === entry ? null : entry);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  stopDrag(false);
                  setPositionMenu(null);
                } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                  event.preventDefault();
                  move(entry, index + (event.key === "ArrowUp" ? -1 : 1));
                }
              }}
            >
              <span className={styles.gripDots} aria-hidden="true" />
            </button>
            <span className={styles.orderPosition} aria-hidden="true">{index + 1}</span>
            <label className={styles.switchLabel}>
              <span>{label}{required ? <small className={styles.requiredHint}>{ar ? "دائمًا ظاهر" : "Always visible"}</small> : null}</span>
              <span className={styles.switchControl}>
                <input
                  type="checkbox"
                  className={styles.switchInput}
                  aria-label={label}
                  checked={visible}
                  disabled={required || disabled}
                  onChange={(event) => onVisibilityChange(entry, event.target.checked)}
                />
                <span className={styles.switchTrack} aria-hidden="true" />
              </span>
            </label>
            {positionMenu === entry ? (
              <label className={styles.positionMenu}>
                <span>{ar ? "انقل إلى الموضع" : "Move to position"}</span>
                <select
                  className={styles.select}
                  value={index + 1}
                  disabled={disabled}
                  onChange={(event) => {
                    move(entry, Number(event.target.value) - 1);
                    setPositionMenu(null);
                  }}
                >
                  {order.map((_, target) => <option key={target} value={target + 1}>{target + 1}</option>)}
                </select>
              </label>
            ) : null}
          </div>
        );
      })}
      <span className="visually-hidden" role="status">{announcement}</span>
    </div>
  );
}
