"use client";

import type { CatalogCopy } from "@/i18n/catalog";
import { PRODUCT_IMAGE_LIMIT } from "@/shared/media";
import { MediaUploadField } from "./media-upload";

export function ProductGalleryField({
  storeId, images, onChange, locale, copy, errors, csrf, label, disabled,
}: {
  storeId: string;
  images: string[];
  onChange: (update: (previous: string[]) => string[]) => void;
  locale: "ar" | "en";
  copy: CatalogCopy["common"];
  errors: Record<string, string>;
  csrf: string;
  label: string;
  disabled: boolean;
}) {
  const ar = locale === "ar";
  return (
    <div className="field">
      <MediaUploadField storeId={storeId} kind="product_image" currentMediaId={null}
        remaining={PRODUCT_IMAGE_LIMIT - images.length} disabled={disabled || images.length >= PRODUCT_IMAGE_LIMIT}
        onUploaded={(id) => onChange((previous) => [...previous, id].slice(0, PRODUCT_IMAGE_LIMIT))}
        copy={copy} errors={errors} csrf={csrf} label={label}
        hint={ar ? "أضف حتى 6 صور. الصورة الأولى تظهر في الكتالوج." : "Add up to 6 images. The first is used in the catalog."} />
      {images.map((id, index) => (
        <div key={id} className="field">
          <img className="media-preview" src={`/api/media/${id}`} alt={ar ? `صورة المنتج ${index + 1}` : `Product image ${index + 1}`} />
          <div className="inline-action">
            {index > 0 ? <button type="button" className="button button-secondary" disabled={disabled}
              onClick={() => onChange((previous) => [id, ...previous.filter((entry) => entry !== id)])}>
              {ar ? "اجعلها الصورة الرئيسية" : "Make cover"}
            </button> : null}
            <button type="button" className="button button-secondary" disabled={disabled}
              onClick={() => onChange((previous) => previous.filter((entry) => entry !== id))}>
              {copy.remove}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
