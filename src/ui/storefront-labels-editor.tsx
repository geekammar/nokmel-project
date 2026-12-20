"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
    sampleCategory: "تصنيف تجريبي",
    sampleDescription: "وصف قصير للمنتج يظهر في البطاقة قبل فتح الوصف الكامل.",
    sampleGreeting: "أهلًا بك في المتجر",
    price: "١٢٥٫٠٠ ج.م",
    stock: "متوفر",
    cartEmpty: "سلتك فارغة.",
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
    resetAllConfirm: "استعادة جميع المسميات إلى النص الافتراضي؟ لن تُطبق قبل الحفظ.",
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
    sampleCategory: "Sample category",
    sampleDescription: "A short product description shown on the card before the full description.",
    sampleGreeting: "Welcome to the store",
    price: "EGP 125.00",
    stock: "In stock",
    cartEmpty: "Your cart is empty.",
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
    resetAllConfirm: "Reset all labels to Nokmel defaults? Nothing changes before saving.",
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
  return errorField === `storefrontLabelOverrides.${locale}.${key}` ||
    errorField === `storefrontLabelOverrides.${locale}` ||
    errorField === "storefrontLabelOverrides";
}

function PreviewButton({
  children,
  tone = "secondary",
}: {
  children: ReactNode;
  tone?: "primary" | "secondary" | "success" | "fixed";
}) {
  return <span className={`telegram-preview-button telegram-preview-button-${tone}`}>{children}</span>;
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
    products: <PreviewButton tone="primary">🛍️ {labels.browse}</PreviewButton>,
    cart: <PreviewButton tone="primary">🛒 {labels.cart}</PreviewButton>,
    offers: <PreviewButton>🏷️ {labels.offers}</PreviewButton>,
    categories: <PreviewButton>🗂️ {labels.categories}</PreviewButton>,
    contact: <PreviewButton tone="fixed">💬 {copy.contact}</PreviewButton>,
    search: <PreviewButton>🔍 {labels.search}</PreviewButton>,
    orders: <PreviewButton>📦 {labels.orders}</PreviewButton>,
    locale: <PreviewButton tone="fixed">🌐 {copy.language}</PreviewButton>,
  };
  return (
    <div className="telegram-preview" lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
      <div className="telegram-preview-heading">🏠 {copy.home}</div>
      <div className="telegram-preview-store">{locale === "ar" ? "متجر نكمل" : "Nokmel store"}</div>
      <div className="telegram-preview-message">{copy.sampleGreeting}</div>
      <div className="telegram-preview-actions">
        {order.filter(visible).map((entry) => <div key={entry}>{buttons[entry]}</div>)}
      </div>
      <p className="telegram-preview-note">{copy.menuNote} {copy.offersNote}</p>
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
    <div className="telegram-preview" lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
      <div className="telegram-preview-heading">🛍️ {copy.product}</div>
      <div className="telegram-preview-card">
        <strong>{copy.sampleProduct}</strong>
        <span>🏷️ {copy.price}</span>
        <span>{copy.stock}</span>
        <p>{copy.sampleDescription}</p>
        <small>📦 {labels.cart}: 1</small>
      </div>
      <div className="telegram-preview-actions">
        <div><PreviewButton tone="success">🛒 {labels.addToCart}</PreviewButton></div>
        <div><PreviewButton tone="primary">{labels.cart} (1)</PreviewButton></div>
        <div><PreviewButton>{labels.productDetails}</PreviewButton></div>
        <div><PreviewButton>💬 {labels.askSeller}</PreviewButton></div>
        <div>
          <PreviewButton tone="fixed">↩ {copy.back}</PreviewButton>
          <PreviewButton tone="fixed">🏠 {copy.homeAction}</PreviewButton>
        </div>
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
    <div className="telegram-preview" lang={locale} dir={locale === "ar" ? "rtl" : "ltr"}>
      <div className="telegram-preview-heading">🛒 {labels.cart} (1)</div>
      <div className="telegram-preview-card">
        <strong>{copy.sampleProduct}</strong>
        <span>{copy.price}</span>
        <small>{copy.stock}</small>
      </div>
      <div className="telegram-preview-actions">
        <div><PreviewButton tone="success">✅ {labels.checkoutStart}</PreviewButton></div>
        <div>
          <PreviewButton>✏️ {locale === "ar" ? `${copy.editCartAction} ${labels.cart}` : `${copy.editCartAction} ${labels.cart.toLocaleLowerCase("en")}`}</PreviewButton>
          <PreviewButton>{copy.continueShopping}</PreviewButton>
        </div>
        <div><PreviewButton>💬 {locale === "ar" ? `${copy.askCart} ${labels.cart}` : `${copy.askCart} this ${labels.cart.toLocaleLowerCase("en")}`}</PreviewButton></div>
      </div>
      <p className="telegram-preview-note">{copy.fixed}: ↩ {copy.back} · 🏠 {copy.homeAction} · 🌐 {copy.language}</p>
    </div>
  );
}

export function StorefrontLabelsEditor({
  locale,
  value,
  onChange,
  order,
  hiddenEntries,
  disabled,
  errorField,
}: {
  locale: EditorLocale;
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
  const container = useRef<HTMLElement>(null);
  // A validation response may concern a row the merchant has since collapsed.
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
  const hasAnyOverride = Object.values(value).some((labelsByLocale) =>
    labelsByLocale && Object.keys(labelsByLocale).length > 0);

  function resetAll() {
    if (!hasAnyOverride || disabled) return;
    if (typeof window !== "undefined" && !window.confirm(copy.resetAllConfirm)) return;
    onChange({});
  }

  return (
    <section ref={container} className="storefront-label-editor" aria-labelledby="storefront-labels-title">
      <div className="storefront-label-heading">
        <div>
          <h3 id="storefront-labels-title">{copy.sectionTitle}</h3>
          <p className="form-note">{copy.sectionHint}</p>
        </div>
        <span className="badge badge-neutral">{copy.optional}</span>
      </div>
      <div className="storefront-label-list">
        {storefrontLabelKeys.map((key) => {
          const defaultAr = storefrontLabelRegistry[key].ar;
          const defaultEn = storefrontLabelRegistry[key].en;
          const arValue = value.ar?.[key] ?? "";
          const enValue = value.en?.[key] ?? "";
          return (
            <details className="storefront-label-row" key={key}>
              <summary>
                {copy.labelNames[key]}{arValue || enValue ? <small> · {copy.customized}</small> : null}
              </summary>
              <div className="storefront-label-row-heading">
                <p className="form-note">{copy.labelHints[key]}</p>
                <button
                  className="button button-secondary button-compact"
                  type="button"
                  disabled={disabled || (!hasOverride(value, "ar", key) && !hasOverride(value, "en", key))}
                  onClick={() => onChange(removeOverride(removeOverride(value, "ar", key), "en", key))}
                >
                  {copy.resetItem}
                </button>
              </div>
              <div className="storefront-label-fields">
                <label className="field">
                  <span>{copy.arabic}</span>
                  <input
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
                  <small id={`storefront-label-default-ar-${key}`} className="storefront-label-default">
                    {copy.defaultLabel}: {defaultAr}
                  </small>
                </label>
                <label className="field">
                  <span>{copy.english}</span>
                  <input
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
                  <small id={`storefront-label-default-en-${key}`} className="storefront-label-default">
                    {copy.defaultLabel}: {defaultEn}
                  </small>
                </label>
              </div>
              {fieldErrorFor(errorField, "ar", key) || fieldErrorFor(errorField, "en", key) ? (
                <p className="form-error" role="alert">{copy.fieldError}</p>
              ) : null}
            </details>
          );
        })}
      </div>
      <div className="storefront-label-footer">
        <p className="form-note">{copy.inherits} {copy.resetNote}</p>
        <button
          className="button button-secondary"
          type="button"
          disabled={disabled || !hasAnyOverride}
          onClick={resetAll}
        >
          {copy.resetAll}
        </button>
      </div>

      <section className="storefront-label-preview">
        <button
          className="storefront-label-preview-toggle"
          type="button"
          aria-expanded={previewOpen}
          onClick={() => setPreviewOpen((open) => !open)}
        >
          {copy.previewTitle}
        </button>
        {previewOpen ? (
          <div className="storefront-label-preview-body">
            <div className="storefront-preview-controls">
              <div className="storefront-preview-control-group" role="group" aria-label={copy.previewLocale}>
                <button
                  className={`button button-secondary button-compact${previewLocale === "ar" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={previewLocale === "ar"}
                  onClick={() => setPreviewLocale("ar")}
                >
                  {copy.arabic}
                </button>
                <button
                  className={`button button-secondary button-compact${previewLocale === "en" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={previewLocale === "en"}
                  onClick={() => setPreviewLocale("en")}
                >
                  {copy.english}
                </button>
              </div>
              <div className="storefront-preview-control-group" role="group">
                {(["home", "product", "cart"] as const).map((entry) => (
                  <button
                    key={entry}
                    className={`button button-secondary button-compact${surface === entry ? " is-active" : ""}`}
                    type="button"
                    aria-pressed={surface === entry}
                    onClick={() => setSurface(entry)}
                  >
                    {copy[entry]}
                  </button>
                ))}
              </div>
            </div>
            <p className="form-note">{copy.previewHint}</p>
            {surface === "home" ? (
              <MenuPreview
                labels={labels}
                copy={copy}
                locale={previewLocale}
                order={order}
                hiddenEntries={hiddenEntries}
              />
            ) : surface === "product" ? (
              <ProductPreview labels={labels} copy={copy} locale={previewLocale} />
            ) : (
              <CartPreview labels={labels} copy={copy} locale={previewLocale} />
            )}
          </div>
        ) : null}
      </section>
    </section>
  );
}
