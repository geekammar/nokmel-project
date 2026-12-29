"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MerchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import {
  resolveStorefrontLabels,
  storefrontLabelKeys,
  storefrontLabelMaxLength,
  storefrontLabelRegistry,
  type ResolvedStorefrontLabels,
  type StorefrontLabelKey,
  type StorefrontLabelLocale,
  type StorefrontLabelOverridesByLocale,
} from "@/shared/storefront-labels";
import type { StorefrontAction } from "@/shared/storefront-menu";
import { MerchantBottomSheet, MerchantButton, MerchantIcon, MerchantNotice, MerchantStatusBadge } from "../index";
import styles from "./settings.module.css";

const editorCopy = {
  ar: {
    sectionTitle: "تخصيص مسميات واجهة المتجر",
    sectionHint: "اكتب المسميات التي يراها العميل. اترك الحقل فارغًا أو استخدم زر الاستعادة ليعود النص الافتراضي لـ نكمل. الحفظ لا يغيّر السلة أو الطلبات.",
    optional: "اختياري",
    customized: "مخصّص",
    arabic: "العربية",
    english: "English",
    defaultLabel: "الافتراضي",
    resetItem: "استعادة الافتراضي",
    resetAll: "استعادة جميع المسميات",
    resetNote: "لا تُطبّق الاستعادة على المتجر قبل الضغط على حفظ الإعدادات.",
    inherits: "الحقل الفارغ يستخدم الافتراضي.",
    previewTitle: "معاينة المسودة قبل الحفظ",
    previewHint: "معاينة محلية فقط. لا تُرسل إلى البوت ولا تغيّر الإعداد المنشور قبل الحفظ.",
    previewLocale: "لغة المعاينة",
    home: "الرئيسية",
    product: "المنتج",
    cart: "السلة",
    sampleProduct: "منتج تجريبي",
    sampleDescription: "وصف قصير للمنتج يظهر في البطاقة قبل فتح الوصف الكامل.",
    sampleGreeting: "أهلًا بك في المتجر",
    price: "١٢٥٫٠٠ ج.م",
    stock: "متوفر",
    continueShopping: "متابعة التسوق",
    editCartAction: "تعديل",
    askCart: "استفسر عن",
    back: "رجوع",
    homeAction: "الرئيسية",
    language: "اللغات",
    contact: "تواصل معنا",
    fixed: "ثابت",
    offersNote: "يظهر زر العروض عند وجود عروض فعلية فقط.",
    menuNote: "المعاينة تتبع ترتيب وإخفاء القائمة المحفوظين في النموذج.",
    fieldError: "راجع هذا الحقل. استخدم نصًا عاديًا بطول مناسب، ولا تصف الدفع أو إتمام الطلب في زر البدء.",
    labelNames: {
      browse: "التصفح وكل المنتجات",
      categories: "التصنيفات",
      search: "البحث عن منتج",
      offers: "العروض",
      productDetails: "مدخل الوصف الكامل",
      cart: "مصطلح السلة",
      addToCart: "الإضافة إلى السلة",
      orders: "طلباتي",
      askSeller: "اسأل البائع",
      checkoutStart: "زر بدء إتمام الطلب",
    },
    labelHints: {
      browse: "يظهر في الرئيسية ونتائج التصفح.",
      categories: "يظهر في الرئيسية وقائمة التصنيفات.",
      search: "يظهر في الرئيسية وعنوان نتائج البحث.",
      offers: "يظهر فقط إذا كان للمتجر عروض فعلية.",
      productDetails: "يفتح النص الكامل لوصف المنتج.",
      cart: "يُستخدم في البطاقة والعداد والعنوان والروابط ومحرر السلة.",
      addToCart: "يظهر في المنتج وأداة الكمية.",
      orders: "يظهر في الرئيسية وقائمة الطلبات وروابط فتحها.",
      askSeller: "يظهر في المنتج وعنوان نافذة الاستفسار.",
      checkoutStart: "يبدأ إتمام الطلب من السلة. التأكيد والمراجعة يبقيان لـ نكمل.",
    },
  },
  en: {
    sectionTitle: "Storefront label customization",
    sectionHint: "Write the labels buyers see. Leave a field empty or use reset to inherit Nokmel's default. Saving never changes carts or orders.",
    optional: "Optional",
    customized: "Customized",
    arabic: "العربية",
    english: "English",
    defaultLabel: "Default",
    resetItem: "Reset to default",
    resetAll: "Reset all labels",
    resetNote: "Reset is not applied until you save the settings.",
    inherits: "An empty field inherits the default.",
    previewTitle: "Preview this draft before saving",
    previewHint: "Local preview only. It is not sent to the bot and does not change published settings before saving.",
    previewLocale: "Preview language",
    home: "Home",
    product: "Product",
    cart: "Cart",
    sampleProduct: "Sample product",
    sampleDescription: "A short product description shown on the card before the full description.",
    sampleGreeting: "Welcome to the store",
    price: "EGP 125.00",
    stock: "In stock",
    continueShopping: "Continue shopping",
    editCartAction: "Edit",
    askCart: "Ask about",
    back: "Back",
    homeAction: "Home",
    language: "Languages",
    contact: "Contact us",
    fixed: "Fixed",
    offersNote: "The Offers button appears only when the store has actual offers.",
    menuNote: "The preview follows the menu order and visibility in this form.",
    fieldError: "Check this field. Use plain text within the limit, and do not describe payment or order completion in the start button.",
    labelNames: {
      browse: "Browse and all products",
      categories: "Categories",
      search: "Search for a product",
      offers: "Offers",
      productDetails: "Full description entry",
      cart: "Cart term",
      addToCart: "Add to cart",
      orders: "My orders",
      askSeller: "Ask seller",
      checkoutStart: "Start checkout button",
    },
    labelHints: {
      browse: "Appears on Home and browse results.",
      categories: "Appears on Home and the categories list.",
      search: "Appears on Home and in search result titles.",
      offers: "Appears only when the store has actual offers.",
      productDetails: "Opens the full product description text.",
      cart: "Used in the card, counter, title, links, view and cart editor.",
      addToCart: "Appears on the product and in the quantity widget.",
      orders: "Appears on Home, the orders list and links that open orders.",
      askSeller: "Appears on the product and as the inquiry window title.",
      checkoutStart: "Starts checkout from the cart. Review and confirmation remain Nokmel's.",
    },
  },
} as const;

type EditorLocale = keyof typeof editorCopy;
type PreviewSurface = "home" | "product" | "cart";

function removeOverride(
  value: StorefrontLabelOverridesByLocale,
  locale: StorefrontLabelLocale,
  key: StorefrontLabelKey,
): StorefrontLabelOverridesByLocale {
  const labels = { ...(value[locale] ?? {}) };
  delete labels[key];
  const next = { ...value, [locale]: labels };
  if (Object.keys(labels).length === 0) delete next[locale];
  return next;
}

function setOverride(
  value: StorefrontLabelOverridesByLocale,
  locale: StorefrontLabelLocale,
  key: StorefrontLabelKey,
  text: string,
): StorefrontLabelOverridesByLocale {
  return { ...value, [locale]: { ...(value[locale] ?? {}), [key]: text } };
}

function hasOverride(
  value: StorefrontLabelOverridesByLocale,
  locale: StorefrontLabelLocale,
  key: StorefrontLabelKey,
): boolean {
  return typeof value[locale]?.[key] === "string";
}

function fieldErrorFor(
  errorField: string | null,
  locale: StorefrontLabelLocale,
  key: StorefrontLabelKey,
): boolean {
  return (
    errorField === `storefrontLabelOverrides.${locale}.${key}` ||
    errorField === `storefrontLabelOverrides.${locale}` ||
    errorField === "storefrontLabelOverrides"
  );
}

function PreviewPill({ children, primary = false }: { children: ReactNode; primary?: boolean }) {
  return <span className={`${styles.previewPill}${primary ? ` ${styles.previewPillPrimary}` : ""}`}>{children}</span>;
}

function MenuPreview({
  labels,
  copy,
  locale,
  order,
  hiddenEntries,
}: {
  labels: ResolvedStorefrontLabels;
  copy: (typeof editorCopy)[EditorLocale];
  locale: StorefrontLabelLocale;
  order: StorefrontAction[];
  hiddenEntries: string[];
}) {
  const visible = (entry: StorefrontAction) =>
    entry === "products" || entry === "cart" || !hiddenEntries.includes(entry);
  const buttons: Record<StorefrontAction, ReactNode> = {
    products: <PreviewPill primary>{labels.browse}</PreviewPill>,
    cart: <PreviewPill primary>{labels.cart}</PreviewPill>,
    offers: <PreviewPill>{labels.offers}</PreviewPill>,
    categories: <PreviewPill>{labels.categories}</PreviewPill>,
    contact: <PreviewPill>{copy.contact}</PreviewPill>,
    search: <PreviewPill>{labels.search}</PreviewPill>,
    orders: <PreviewPill>{labels.orders}</PreviewPill>,
    locale: <PreviewPill>{copy.language}</PreviewPill>,
  };
  return (
    <div className={`telegram-preview ${styles.previewSurface}`} lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
      <strong className={styles.sectionTitle}>{copy.home}</strong>
      <p className={styles.noteText}>{copy.sampleGreeting}</p>
      <div className={styles.actionRow}>
        {order.filter(visible).map((entry) => (
          <div key={entry}>{buttons[entry]}</div>
        ))}
      </div>
      <p className={styles.noteText}>
        {copy.menuNote} {copy.offersNote}
      </p>
    </div>
  );
}

function ProductPreview({
  labels,
  copy,
  locale,
}: {
  labels: ResolvedStorefrontLabels;
  copy: (typeof editorCopy)[EditorLocale];
  locale: StorefrontLabelLocale;
}) {
  return (
    <div className={`telegram-preview ${styles.previewSurface}`} lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
      <strong className={styles.sectionTitle}>{copy.product}</strong>
      <p className={styles.noteText}>
        <strong>{copy.sampleProduct}</strong> · {copy.price} · {copy.stock}
      </p>
      <p className={styles.noteText}>{copy.sampleDescription}</p>
      <div className={styles.actionRow}>
        <PreviewPill primary>{labels.addToCart}</PreviewPill>
        <PreviewPill primary>{labels.cart} (1)</PreviewPill>
        <PreviewPill>{labels.productDetails}</PreviewPill>
        <PreviewPill>{labels.askSeller}</PreviewPill>
      </div>
    </div>
  );
}

function CartPreview({
  labels,
  copy,
  locale,
}: {
  labels: ResolvedStorefrontLabels;
  copy: (typeof editorCopy)[EditorLocale];
  locale: StorefrontLabelLocale;
}) {
  return (
    <div className={`telegram-preview ${styles.previewSurface}`} lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
      <strong className={styles.sectionTitle}>{labels.cart} (1)</strong>
      <p className={styles.noteText}>
        {copy.sampleProduct} · {copy.price} · {copy.stock}
      </p>
      <div className={styles.actionRow}>
        <PreviewPill primary>{labels.checkoutStart}</PreviewPill>
        <PreviewPill>
          {locale === "ar"
            ? `${copy.editCartAction} ${labels.cart}`
            : `${copy.editCartAction} ${labels.cart.toLocaleLowerCase("en")}`}
        </PreviewPill>
        <PreviewPill>{copy.continueShopping}</PreviewPill>
        <PreviewPill>
          {locale === "ar"
            ? `${copy.askCart} ${labels.cart}`
            : `${copy.askCart} this ${labels.cart.toLocaleLowerCase("en")}`}
        </PreviewPill>
      </div>
      <p className={styles.noteText}>
        {copy.fixed}: {copy.back} · {copy.homeAction} · {copy.language}
      </p>
    </div>
  );
}

/**
 * M53 — Storefront Label Customization rebuilt on Merchant V2 tokens.
 * Uses MerchantBottomSheet instead of window.confirm for Reset All.
 */
export function StorefrontLabelsEditorV2({
  locale,
  v2Copy,
  value,
  onChange,
  order,
  hiddenEntries,
  disabled,
  errorField,
}: {
  locale: EditorLocale;
  v2Copy: MerchantV2SettingsCopy;
  value: StorefrontLabelOverridesByLocale;
  onChange: (next: StorefrontLabelOverridesByLocale) => void;
  order: StorefrontAction[];
  hiddenEntries: string[];
  disabled: boolean;
  errorField: string | null;
}) {
  const copy = editorCopy[locale];
  const [previewLocale, setPreviewLocale] = useState<StorefrontLabelLocale>(locale);
  const [surface, setSurface] = useState<PreviewSurface>("home");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [resetSheetOpen, setResetSheetOpen] = useState(false);
  const container = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!errorField?.startsWith("storefrontLabelOverrides")) return;
    const invalid = container.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    if (!invalid) return;
    for (let node = invalid.parentElement; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    invalid.focus();
  }, [errorField]);

  const labels = useMemo(() => resolveStorefrontLabels(value, previewLocale), [value, previewLocale]);
  const hasAnyOverride = Object.values(value).some(
    (labelsByLocale) => labelsByLocale && Object.keys(labelsByLocale).length > 0,
  );

  return (
    <section
      ref={container}
      className={`storefront-label-editor ${styles.labelsRoot}`}
      aria-labelledby="storefront-labels-title"
      data-merchant-v2="m53-labels-editor"
    >
      <div className={styles.sectionHeader}>
        <div>
          <h3 id="storefront-labels-title" className={styles.sectionTitle}>
            {copy.sectionTitle}
          </h3>
          <p className={styles.noteText}>{copy.sectionHint}</p>
        </div>
        <MerchantStatusBadge tone="neutral" className={styles.badgeIsolate}>
          {copy.optional}
        </MerchantStatusBadge>
      </div>

      <p className={styles.noteText}>{v2Copy.textCustomizationBoundaryNote}</p>

      <div className={styles.labelsList}>
        {storefrontLabelKeys.map((key) => {
          const defaultAr = storefrontLabelRegistry[key].ar;
          const defaultEn = storefrontLabelRegistry[key].en;
          const arValue = value.ar?.[key] ?? "";
          const enValue = value.en?.[key] ?? "";
          return (
            <details className={`storefront-label-row ${styles.labelRow}`} key={key}>
              <summary className={styles.labelRowSummary}>
                <span>
                  {copy.labelNames[key]}
                  {arValue || enValue ? ` · ${copy.customized}` : ""}
                </span>
                <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
              </summary>
              <div className={styles.labelRowBody}>
                <div className={styles.sectionHeader}>
                  <p className={styles.noteText}>{copy.labelHints[key]}</p>
                  <MerchantButton
                    variant="secondary"
                    compact
                    disabled={disabled || (!hasOverride(value, "ar", key) && !hasOverride(value, "en", key))}
                    onClick={() => onChange(removeOverride(removeOverride(value, "ar", key), "en", key))}
                  >
                    {copy.resetItem}
                  </MerchantButton>
                </div>
                <div className={styles.fieldGrid}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>{copy.arabic}</span>
                    <input
                      className={styles.input}
                      lang="ar"
                      dir="rtl"
                      maxLength={storefrontLabelMaxLength}
                      value={arValue}
                      placeholder={defaultAr}
                      disabled={disabled}
                      aria-invalid={fieldErrorFor(errorField, "ar", key) || undefined}
                      aria-describedby={`storefront-label-default-ar-${key}`}
                      onChange={(event) => onChange(setOverride(value, "ar", key, event.target.value))}
                    />
                    <small id={`storefront-label-default-ar-${key}`} className={styles.noteText}>
                      {copy.defaultLabel}: {defaultAr}
                    </small>
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>{copy.english}</span>
                    <input
                      className={styles.input}
                      lang="en"
                      dir="ltr"
                      maxLength={storefrontLabelMaxLength}
                      value={enValue}
                      placeholder={defaultEn}
                      disabled={disabled}
                      aria-invalid={fieldErrorFor(errorField, "en", key) || undefined}
                      aria-describedby={`storefront-label-default-en-${key}`}
                      onChange={(event) => onChange(setOverride(value, "en", key, event.target.value))}
                    />
                    <small id={`storefront-label-default-en-${key}`} className={styles.noteText}>
                      {copy.defaultLabel}: {defaultEn}
                    </small>
                  </label>
                </div>
                {fieldErrorFor(errorField, "ar", key) || fieldErrorFor(errorField, "en", key) ? (
                  <MerchantNotice className={`form-error ${styles.noticeIsolate}`} tone="error" icon="error" role="alert">
                    {copy.fieldError}
                  </MerchantNotice>
                ) : null}
              </div>
            </details>
          );
        })}
      </div>

      <div className={styles.sectionHeader}>
        <p className={styles.noteText}>
          {copy.inherits} {copy.resetNote}
        </p>
        <MerchantButton
          variant="secondary"
          compact
          disabled={disabled || !hasAnyOverride}
          onClick={() => setResetSheetOpen(true)}
          data-merchant-v2="m53-reset-all-btn"
        >
          {copy.resetAll}
        </MerchantButton>
      </div>

      <section className={`storefront-label-preview ${styles.disclosure}`}>
        <button
          type="button"
          className={styles.disclosureSummary}
          style={{ inlineSize: "100%", border: 0, background: "transparent", fontFamily: "inherit" }}
          aria-expanded={previewOpen}
          onClick={() => setPreviewOpen((open) => !open)}
        >
          <span>{copy.previewTitle}</span>
          <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
        </button>
        {previewOpen ? (
          <div className={styles.disclosureBody}>
            <div className={styles.actionRow}>
              <div className={styles.actionRow} role="group" aria-label={copy.previewLocale}>
                <MerchantButton
                  variant={previewLocale === "ar" ? "primary" : "secondary"}
                  compact
                  aria-pressed={previewLocale === "ar"}
                  onClick={() => setPreviewLocale("ar")}
                >
                  {copy.arabic}
                </MerchantButton>
                <MerchantButton
                  variant={previewLocale === "en" ? "primary" : "secondary"}
                  compact
                  aria-pressed={previewLocale === "en"}
                  onClick={() => setPreviewLocale("en")}
                >
                  {copy.english}
                </MerchantButton>
              </div>
              <div className={styles.actionRow} role="group">
                {(["home", "product", "cart"] as const).map((entry) => (
                  <MerchantButton
                    key={entry}
                    variant={surface === entry ? "primary" : "secondary"}
                    compact
                    aria-pressed={surface === entry}
                    onClick={() => setSurface(entry)}
                  >
                    {copy[entry]}
                  </MerchantButton>
                ))}
              </div>
            </div>
            <p className={styles.noteText}>{copy.previewHint}</p>
            {surface === "home" ? (
              <MenuPreview labels={labels} copy={copy} locale={previewLocale} order={order} hiddenEntries={hiddenEntries} />
            ) : surface === "product" ? (
              <ProductPreview labels={labels} copy={copy} locale={previewLocale} />
            ) : (
              <CartPreview labels={labels} copy={copy} locale={previewLocale} />
            )}
          </div>
        ) : null}
      </section>

      <MerchantBottomSheet
        open={resetSheetOpen}
        onClose={() => setResetSheetOpen(false)}
        title={v2Copy.resetAllSheetTitle}
        closeLabel={v2Copy.resetAllCancelAction}
        footer={
          <div className={styles.actionRow}>
            <MerchantButton
              variant="destructive"
              compact
              onClick={() => {
                onChange({});
                setResetSheetOpen(false);
              }}
              data-merchant-v2="m53-reset-all-confirm"
            >
              {v2Copy.resetAllConfirmAction}
            </MerchantButton>
            <MerchantButton
              variant="secondary"
              compact
              onClick={() => setResetSheetOpen(false)}
              data-merchant-v2="m53-reset-all-cancel"
            >
              {v2Copy.resetAllCancelAction}
            </MerchantButton>
          </div>
        }
      >
        <p className={styles.noteText}>{v2Copy.resetAllSheetBody}</p>
      </MerchantBottomSheet>
    </section>
  );
}
