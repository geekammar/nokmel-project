"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  MEDIA_CONTENT_TYPES, MEDIA_MAX_BYTES, PRODUCT_IMAGE_LIMIT, PRODUCT_IMAGE_MAX_PIXELS, PRODUCT_IMAGE_MAX_SIDE,
} from "@/shared/media";
import { errorMessage } from "./error-message";
import type { useProductGallery } from "./use-product-gallery";
import styles from "./product-gallery-field.module.css";

const galleryCopy = {
  ar: {
    title: "صور المنتج", image: "صورة المنتج", add: "أضف صورًا", primary: "رئيسية",
    earlier: "انقل للأمام", later: "انقل للخلف", makePrimary: "اجعلها الرئيسية",
    replace: "استبدل الصورة", remove: "احذف الصورة", close: "أغلق المعاينة",
    preparing: "جارٍ التجهيز", uploading: "جارٍ الرفع", failed: "تعذّر الرفع",
    retry: "أعد المحاولة", discard: "تجاهل الاختيار", keep: "احتفظ بالصورة الحالية",
    hint: "الصورة الأولى تظهر في الكتالوج. اختر صورة لمعاينتها أو تغيير ترتيبها.",
    limits: (size: string, pixels: string, side: string) =>
      `PNG أو JPEG أو WebP، حتى ${size} ميغابايت و${pixels} ميغابكسل (${side} بكسل لكل ضلع).`,
    capacity: "الاختيار يتجاوز الأماكن المتاحة. اختر صورًا أقل.",
    wait: "انتظر اكتمال رفع الصور قبل الحفظ.",
    recover: "اختر الصورة التي تعذّر رفعها لإعادة المحاولة أو تجاهل الاختيار قبل الحفظ.",
  },
  en: {
    title: "Product images", image: "Product image", add: "Add images", primary: "Primary",
    earlier: "Move earlier", later: "Move later", makePrimary: "Make primary",
    replace: "Replace image", remove: "Remove image", close: "Close preview",
    preparing: "Preparing", uploading: "Uploading", failed: "Upload failed",
    retry: "Retry upload", discard: "Discard selection", keep: "Keep current image",
    hint: "The first image is used in the catalog. Select an image to preview or reorder it.",
    limits: (size: string, pixels: string, side: string) =>
      `PNG, JPEG or WebP, up to ${size} MB and ${pixels} megapixels (${side} pixels per side).`,
    capacity: "The selection exceeds the available slots. Choose fewer images.",
    wait: "Wait for image uploads before saving.",
    recover: "Select the failed image to retry or discard the selection before saving.",
  },
};

const dragType = "application/x-nokmel-gallery-slot";
const accept = MEDIA_CONTENT_TYPES.join(",");

export function ProductGalleryField({
  gallery, locale, errors, disabled,
}: {
  gallery: ReturnType<typeof useProductGallery>;
  locale: "ar" | "en";
  errors: Record<string, string>;
  disabled: boolean;
}) {
  const { slots, canUpload, blocked } = gallery;
  const copy = galleryCopy[locale];
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en");
  const id = useId();
  const addInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [overLimit, setOverLimit] = useState(false);
  const index = slots.findIndex(({ key }) => key === activeKey);
  const selected = slots[index];
  const primary = slots.find((slot) => slot.mediaId)?.key;
  const count = gallery.imageIds.length;
  const pending = slots.some(({ transfer }) => transfer && transfer.status !== "failed");
  const failed = slots.some(({ transfer }) => transfer?.status === "failed");
  const canReorder = !disabled && !blocked && slots.length > 1;
  const imageLabel = (position: number) => `${copy.image} ${number.format(position + 1)}`;
  const tileId = (key: string) => `${id}-${key}`;
  const saveNote = [pending ? copy.wait : "", failed ? copy.recover : ""].filter(Boolean).join(" ");

  useEffect(() => {
    if (activeKey) previewTitle.current?.focus();
  }, [activeKey]);

  function closePreview(key: string) {
    setActiveKey(null);
    document.getElementById(tileId(key))?.focus();
  }

  function removeSelection() {
    gallery.remove(selected.key);
    setOverLimit(false);
    // A discarded replacement leaves its existing slot and preview in place.
    if (selected.mediaId && selected.transfer) {
      previewTitle.current?.focus();
      return;
    }
    setActiveKey(null);
    const neighbor = slots[index + 1] ?? slots[index - 1];
    if (neighbor) document.getElementById(tileId(neighbor.key))?.focus();
    else title.current?.focus();
  }

  function moveSelection(to: number) {
    gallery.move(selected.key, to);
    previewTitle.current?.focus();
  }

  return (
    <section className={`field ${styles.gallery}`} aria-labelledby={`${id}-title`}>
      <div className={styles.header}>
        <h3 id={`${id}-title`} ref={title} tabIndex={-1} className="field-label">{copy.title}</h3>
        <span className={styles.count}>{number.format(count)} / {number.format(PRODUCT_IMAGE_LIMIT)}</span>
      </div>
      <p className="form-note">{copy.hint}</p>
      <ul className={styles.grid}>
        {slots.map((slot, position) => {
          const isPrimary = slot.key === primary;
          const status = slot.transfer ? copy[slot.transfer.status] : null;
          return (
            <li key={slot.key}>
              <button
                type="button"
                id={tileId(slot.key)}
                className={styles.tile}
                aria-label={[imageLabel(position), isPrimary ? copy.primary : null, status].filter(Boolean).join(", ")}
                aria-expanded={slot.key === activeKey}
                aria-controls={slot.key === activeKey ? `${id}-preview` : undefined}
                onClick={() => slot.key === activeKey ? closePreview(slot.key) : setActiveKey(slot.key)}
                draggable={canReorder}
                onDragStart={(event) => {
                  if (!canReorder) return;
                  event.dataTransfer.setData(dragType, slot.key);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (!canReorder || !event.dataTransfer.types.includes(dragType)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  if (!canReorder || !event.dataTransfer.types.includes(dragType)) return;
                  event.preventDefault();
                  gallery.move(event.dataTransfer.getData(dragType), position);
                }}
              >
                {slot.mediaId ? (
                  // The current media route authorizes private draft assets with the session cookie.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={`media-preview ${styles.thumb}`} src={`/api/media/${slot.mediaId}`} alt=""
                    width={96} height={96} loading="lazy" decoding="async" draggable={false} />
                ) : null}
                {isPrimary ? <span className={styles.primary}>{copy.primary}</span> : null}
                {status ? <span className={slot.transfer?.status === "failed" ? styles.failed : styles.status}>{status}</span> : null}
              </button>
            </li>
          );
        })}
        {canUpload && slots.length < PRODUCT_IMAGE_LIMIT ? (
          <li>
            <button className={`${styles.tile} ${styles.add}`} type="button" disabled={disabled}
              onClick={() => addInput.current?.click()}>
              <span aria-hidden="true">+</span>{copy.add}
            </button>
          </li>
        ) : null}
      </ul>
      <input ref={addInput} type="file" accept={accept} multiple hidden disabled={disabled || !canUpload}
        aria-label={copy.add}
        onChange={({ currentTarget }) => {
          const files = Array.from(currentTarget.files ?? []);
          currentTarget.value = "";
          if (files.length) setOverLimit(gallery.add(files) === "limit");
        }} />
      {canUpload ? (
        <p className="form-note">{copy.limits(
          number.format(MEDIA_MAX_BYTES / 1_000_000),
          number.format(PRODUCT_IMAGE_MAX_PIXELS / 1_000_000),
          number.format(PRODUCT_IMAGE_MAX_SIDE),
        )}</p>
      ) : (
        <p className="form-note" role="status">{errorMessage(errors, "upload_disabled")}</p>
      )}
      {overLimit ? <p className="form-error" role="alert">{copy.capacity}</p> : null}
      {selected ? (
        <section id={`${id}-preview`} aria-labelledby={`${id}-preview-title`} className={styles.preview}>
          <div className={styles.header}>
            <h4 id={`${id}-preview-title`} ref={previewTitle} tabIndex={-1}>
              {imageLabel(index)}{selected.key === primary ? ` · ${copy.primary}` : ""}
            </h4>
            <button className="button button-secondary button-small" type="button" onClick={() => closePreview(selected.key)}>
              {copy.close}
            </button>
          </div>
          {selected.mediaId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.largeImage} src={`/api/media/${selected.mediaId}`} alt={imageLabel(index)} decoding="async" />
          ) : null}
          {selected.transfer ? (
            <>
              <bdi className={styles.filename}>{selected.transfer.file.name}</bdi>
              {selected.transfer.status === "failed" ? (
                <>
                  <p className="form-error" role="alert">{errorMessage(errors, selected.transfer.error)}</p>
                  <div className="inline-action">
                    <button type="button" className="button button-secondary button-small" disabled={disabled || !canUpload}
                      onClick={() => {
                        gallery.retry(selected.key);
                        previewTitle.current?.focus();
                      }}>{copy.retry}</button>
                    <button type="button" className="button button-secondary button-small" disabled={disabled}
                      onClick={removeSelection}>{selected.mediaId ? copy.keep : copy.discard}</button>
                  </div>
                </>
              ) : (
                <progress aria-label={copy[selected.transfer.status]} />
              )}
            </>
          ) : (
            <div className="inline-action">
              {selected.key !== primary ? (
                <button type="button" className="button button-secondary button-small" disabled={!canReorder}
                  onClick={() => moveSelection(0)}>{copy.makePrimary}</button>
              ) : null}
              <button type="button" className="button button-secondary button-small" disabled={!canReorder || index === 0}
                onClick={() => moveSelection(index - 1)}>{copy.earlier}</button>
              <button type="button" className="button button-secondary button-small" disabled={!canReorder || index === slots.length - 1}
                onClick={() => moveSelection(index + 1)}>{copy.later}</button>
              <button type="button" className="button button-secondary button-small" disabled={disabled || !canUpload}
                onClick={() => replaceInput.current?.click()}>{copy.replace}</button>
              <button type="button" className="button button-secondary button-small" disabled={disabled}
                onClick={removeSelection}>{copy.remove}</button>
              <input ref={replaceInput} type="file" accept={accept} hidden disabled={disabled || !canUpload}
                aria-label={copy.replace}
                onChange={({ currentTarget }) => {
                  const file = currentTarget.files?.[0];
                  currentTarget.value = "";
                  if (file) {
                    gallery.replace(selected.key, file);
                    previewTitle.current?.focus();
                  }
                }} />
            </div>
          )}
        </section>
      ) : null}
      <p className={`form-note ${styles.saveNote}`} role="status">{saveNote}</p>
    </section>
  );
}
