"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  MEDIA_CONTENT_TYPES,
  MEDIA_MAX_BYTES,
  PRODUCT_IMAGE_LIMIT,
  PRODUCT_IMAGE_MAX_PIXELS,
  PRODUCT_IMAGE_MAX_SIDE,
} from "@/shared/media";
import { errorMessage } from "@/ui/error-message";
import type { useProductGallery } from "@/ui/use-product-gallery";
import { MerchantButton, MerchantIcon, MerchantNotice } from "../index";
import styles from "./catalog.module.css";

const galleryCopy = {
  ar: {
    title: "صور المنتج",
    image: "صورة المنتج",
    add: "أضف صورًا",
    primary: "رئيسية",
    earlier: "انقل للأمام",
    later: "انقل للخلف",
    makePrimary: "اجعلها الرئيسية",
    replace: "استبدل الصورة",
    remove: "احذف الصورة",
    close: "أغلق المعاينة",
    preparing: "جارٍ التجهيز",
    uploading: "جارٍ الرفع",
    failed: "تعذّر الرفع",
    retry: "أعد المحاولة",
    discard: "تجاهل الاختيار",
    keep: "احتفظ بالصورة الحالية",
    hint: "الصورة اختيارية. عند إضافة أكثر من صورة تظهر الأولى في الكتالوج.",
    limitsToggle: "حدود الملفات والأبعاد",
    limits: (size: string, pixels: string, side: string) =>
      `PNG أو JPEG أو WebP، حتى ${size} ميغابايت و${pixels} ميغابكسل (${side} بكسل لكل ضلع).`,
    capacity: "الاختيار يتجاوز الأماكن المتاحة. اختر صورًا أقل.",
    wait: "انتظر اكتمال رفع الصور قبل الحفظ.",
    recover: "اختر الصورة التي تعذّر رفعها لإعادة المحاولة أو تجاهل الاختيار قبل الحفظ.",
    detachHint: "إزالة الصورة تفصلها عن هذا المنتج فقط ولا تحذف الملف من التخزين.",
    sheetTitle: "معاينة وترتيب الصورة",
  },
  en: {
    title: "Product images",
    image: "Product image",
    add: "Add images",
    primary: "Primary",
    earlier: "Move earlier",
    later: "Move later",
    makePrimary: "Make primary",
    replace: "Replace image",
    remove: "Remove image",
    close: "Close preview",
    preparing: "Preparing",
    uploading: "Uploading",
    failed: "Upload failed",
    retry: "Retry upload",
    discard: "Discard selection",
    keep: "Keep current image",
    hint: "Images are optional. When multiple images are added, the first appears in the catalog.",
    limitsToggle: "File & dimension limits",
    limits: (size: string, pixels: string, side: string) =>
      `PNG, JPEG or WebP, up to ${size} MB and ${pixels} megapixels (${side} pixels per side).`,
    capacity: "The selection exceeds the available slots. Choose fewer images.",
    wait: "Wait for image uploads before saving.",
    recover: "Select the failed image to retry or discard the selection before saving.",
    detachHint: "Removing an image only detaches it from this product and does not delete the file from storage.",
    sheetTitle: "Preview & reorder image",
  },
};

const dragType = "application/x-nokmel-gallery-slot";
const accept = MEDIA_CONTENT_TYPES.join(",");

export function ProductGalleryFieldV2({
  gallery,
  locale,
  errors,
  disabled,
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
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previewTitleRef = useRef<HTMLHeadingElement>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [overLimit, setOverLimit] = useState(false);

  const index = slots.findIndex(({ key }) => key === activeKey);
  const selected = slots[index];
  const primaryKey = slots.find((slot) => slot.mediaId)?.key;
  const count = gallery.imageIds.length;
  const pending = slots.some(({ transfer }) => transfer && transfer.status !== "failed");
  const failed = slots.some(({ transfer }) => transfer?.status === "failed");
  const canReorder = !disabled && !blocked && slots.length > 1;
  const imageLabel = (position: number) => `${copy.image} ${number.format(position + 1)}`;
  const tileId = (key: string) => `${id}-${key}`;
  const saveNote = [pending ? copy.wait : "", failed ? copy.recover : ""].filter(Boolean).join(" ");

  useEffect(() => {
    if (activeKey) previewTitleRef.current?.focus();
  }, [activeKey]);

  function closePreview(key?: string) {
    setActiveKey(null);
    if (key) {
      document.getElementById(tileId(key))?.focus();
    }
  }

  function removeSelection() {
    if (!selected) return;
    const prevKey = selected.key;
    const neighbor = slots[index + 1] ?? slots[index - 1];
    gallery.remove(prevKey);
    setOverLimit(false);
    if (selected.mediaId && selected.transfer) {
      previewTitleRef.current?.focus();
      return;
    }
    setActiveKey(null);
    if (neighbor) document.getElementById(tileId(neighbor.key))?.focus();
    else titleRef.current?.focus();
  }

  function moveSelection(to: number) {
    if (!selected) return;
    gallery.move(selected.key, to);
    previewTitleRef.current?.focus();
  }

  return (
    <section
      className={styles.gallerySection}
      aria-labelledby={`${id}-title`}
      data-merchant-v2="m21-gallery"
    >
      <div className={styles.galleryHeader}>
        <h3 id={`${id}-title`} ref={titleRef} tabIndex={-1} className={styles.galleryTitle}>
          {copy.title}
        </h3>
        <span className={styles.galleryCount} dir="ltr">
          {number.format(count)} / {number.format(PRODUCT_IMAGE_LIMIT)}
        </span>
      </div>
      <p className={styles.fieldHint}>{copy.hint}</p>

      <ul className={styles.galleryGrid}>
        {slots.map((slot, position) => {
          const isPrimary = slot.key === primaryKey;
          const status = slot.transfer ? copy[slot.transfer.status] : null;
          return (
            <li key={slot.key}>
              <button
                type="button"
                id={tileId(slot.key)}
                className={[
                  styles.galleryTile,
                  slot.key === activeKey ? styles.galleryTileSelected : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                aria-label={[imageLabel(position), isPrimary ? copy.primary : null, status]
                  .filter(Boolean)
                  .join(", ")}
                aria-expanded={slot.key === activeKey}
                onClick={() => (slot.key === activeKey ? closePreview(slot.key) : setActiveKey(slot.key))}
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
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className={`media-preview ${styles.galleryThumb}`}
                    src={`/api/media/${slot.mediaId}`}
                    alt=""
                    width={96}
                    height={96}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                  />
                ) : (
                  <MerchantIcon name="image" size={24} />
                )}
                {isPrimary ? <span className={styles.galleryBadgePrimary}>{copy.primary}</span> : null}
                {status ? (
                  <span
                    className={[
                      styles.galleryBadgeStatus,
                      slot.transfer?.status === "failed" ? styles.galleryBadgeFailed : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    data-merchant-v2={slot.transfer?.status === "failed" ? "gallery-failed-badge" : "gallery-status-badge"}
                  >
                    {status}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}

        {canUpload && slots.length < PRODUCT_IMAGE_LIMIT ? (
          <li>
            <button
              type="button"
              className={`${styles.galleryTile} ${styles.galleryAddTile}`}
              disabled={disabled}
              onClick={() => addInput.current?.click()}
              data-merchant-v2="gallery-add-button"
            >
              <MerchantIcon name="upload" size={20} />
              <span>{copy.add}</span>
            </button>
          </li>
        ) : null}
      </ul>

      <input
        ref={addInput}
        type="file"
        accept={accept}
        multiple
        hidden
        disabled={disabled || !canUpload}
        aria-label={copy.add}
        onChange={({ currentTarget }) => {
          const files = Array.from(currentTarget.files ?? []);
          currentTarget.value = "";
          if (files.length) setOverLimit(gallery.add(files) === "limit");
        }}
      />

      {canUpload ? (
        <details className={styles.compactDetails}>
          <summary className={styles.compactDetailsSummary}>{copy.limitsToggle}</summary>
          <div className={styles.compactDetailsBody}>
            <p className={styles.fieldHint}>
              {copy.limits(
                number.format(MEDIA_MAX_BYTES / 1_000_000),
                number.format(PRODUCT_IMAGE_MAX_PIXELS / 1_000_000),
                number.format(PRODUCT_IMAGE_MAX_SIDE),
              )}
            </p>
          </div>
        </details>
      ) : (
        <MerchantNotice tone="info" icon="info">
          {errorMessage(errors, "upload_disabled")}
        </MerchantNotice>
      )}

      {overLimit ? (
        <p className={styles.fieldError} role="alert">
          {copy.capacity}
        </p>
      ) : null}

      {saveNote ? (
        <p className={styles.fieldHint} role="status">
          {saveNote}
        </p>
      ) : null}

      {selected ? (
        <section
          id={`${id}-preview`}
          aria-labelledby={`${id}-preview-title`}
          className={styles.previewDrawer}
          data-merchant-v2="gallery-preview-sheet"
        >
          <div className={styles.galleryHeader}>
            <h4
              id={`${id}-preview-title`}
              ref={previewTitleRef}
              tabIndex={-1}
              className={styles.galleryTitle}
              data-merchant-v2="gallery-preview-heading"
            >
              {imageLabel(index)}
              {selected.key === primaryKey ? ` · ${copy.primary}` : ""}
            </h4>
            <MerchantButton variant="secondary" compact onClick={() => closePreview(selected.key)} data-merchant-v2="gallery-preview-close">
              {copy.close}
            </MerchantButton>
          </div>
          {selected.mediaId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.galleryPreviewImage}
              src={`/api/media/${selected.mediaId}`}
              alt={imageLabel(index)}
              decoding="async"
            />
          ) : null}

          {selected.transfer ? (
            <div className={styles.compactStack}>
              <p className={styles.fieldHint}>
                <bdi dir="auto">{selected.transfer.file.name}</bdi>
              </p>
              {selected.transfer.status === "failed" ? (
                <>
                  <MerchantNotice tone="error" icon="error" data-merchant-v2="gallery-error-notice">
                    {errorMessage(errors, selected.transfer.error)}
                  </MerchantNotice>
                  <div className={styles.galleryActions}>
                    <MerchantButton
                      variant="primary"
                      compact
                      disabled={disabled || !canUpload}
                      onClick={() => {
                        gallery.retry(selected.key);
                        previewTitleRef.current?.focus();
                      }}
                      data-merchant-v2="gallery-retry-button"
                    >
                      <MerchantIcon name="refresh" size={18} />
                      <span>{copy.retry}</span>
                    </MerchantButton>
                    <MerchantButton
                      variant="secondary"
                      compact
                      disabled={disabled}
                      onClick={removeSelection}
                    >
                      {selected.mediaId ? copy.keep : copy.discard}
                    </MerchantButton>
                  </div>
                </>
              ) : (
                <div className={styles.compactStack}>
                  <progress aria-label={copy[selected.transfer.status]} style={{ inlineSize: "100%" }} />
                  <p className={styles.fieldHint} data-merchant-v2="gallery-status-text">{copy[selected.transfer.status]}</p>
                </div>
              )}
            </div>
          ) : (
            <div className={styles.compactStack}>
              <div className={styles.galleryActions}>
                {selected.key !== primaryKey ? (
                  <MerchantButton
                    variant="primary"
                    compact
                    disabled={!canReorder}
                    data-merchant-v2="gallery-make-primary"
                    onClick={() => moveSelection(0)}
                  >
                    {copy.makePrimary}
                  </MerchantButton>
                ) : null}
                <MerchantButton
                  variant="secondary"
                  compact
                  disabled={!canReorder || index === 0}
                  onClick={() => moveSelection(index - 1)}
                  data-merchant-v2="gallery-move-earlier"
                >
                  <MerchantIcon name="arrowUp" size={16} />
                  <span>{copy.earlier}</span>
                </MerchantButton>
                <MerchantButton
                  variant="secondary"
                  compact
                  disabled={!canReorder || index === slots.length - 1}
                  onClick={() => moveSelection(index + 1)}
                  data-merchant-v2="gallery-move-later"
                >
                  <MerchantIcon name="arrowDown" size={16} />
                  <span>{copy.later}</span>
                </MerchantButton>
                <MerchantButton
                  variant="secondary"
                  compact
                  disabled={disabled || !canUpload}
                  onClick={() => replaceInput.current?.click()}
                >
                  <MerchantIcon name="upload" size={16} />
                  <span>{copy.replace}</span>
                </MerchantButton>
                <MerchantButton
                  variant="destructive"
                  compact
                  disabled={disabled}
                  onClick={removeSelection}
                  data-merchant-v2="gallery-remove-button"
                >
                  <MerchantIcon name="unlink" size={16} />
                  <span>{copy.remove}</span>
                </MerchantButton>
                <input
                  ref={replaceInput}
                  type="file"
                  accept={accept}
                  hidden
                  disabled={disabled || !canUpload}
                  aria-label={copy.replace}
                  onChange={({ currentTarget }) => {
                    const file = currentTarget.files?.[0];
                    currentTarget.value = "";
                    if (file) {
                      gallery.replace(selected.key, file);
                      previewTitleRef.current?.focus();
                    }
                  }}
                />
              </div>
              <p className={styles.fieldHint}>{copy.detachHint}</p>
            </div>
          )}
        </section>
      ) : null}
    </section>
  );
}
