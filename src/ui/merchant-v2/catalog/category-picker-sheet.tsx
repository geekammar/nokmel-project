"use client";

import { useId, type RefObject } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { ProductCategory } from "@/ui/product-category-dialog";
import sheetStyles from "../components/bottom-sheet.module.css";
import { MerchantIcon } from "../index";
import { AddCategoryFormV2 } from "./category-form";

export function CategoryPickerSheet({
  dialogRef,
  triggerRef,
  onCreated,
  storeId,
  csrf,
  copy,
  common,
  labels,
  errors,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onCreated: (category: ProductCategory) => void;
  storeId: string;
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
}) {
  const titleId = useId();
  return (
    <dialog
      ref={dialogRef}
      className={sheetStyles.sheet}
      aria-labelledby={titleId}
      data-merchant-v2="m22-category-sheet"
      onCancel={(event) => {
        if (event.currentTarget.querySelector('form[aria-busy="true"]')) {
          event.preventDefault();
        }
      }}
      onClose={() => triggerRef.current?.focus()}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          if (!event.currentTarget.querySelector('form[aria-busy="true"]')) {
            dialogRef.current?.close();
          }
        }
      }}
    >
      <div className={sheetStyles.surface}>
        <div className={sheetStyles.handle} aria-hidden="true" />
        <div className={sheetStyles.header}>
          <h2 id={titleId} className={sheetStyles.title}>
            {copy.addTitle}
          </h2>
          <button
            type="button"
            className={sheetStyles.closeButton}
            aria-label={common.cancel}
            onClick={() => {
              if (!dialogRef.current?.querySelector('form[aria-busy="true"]')) {
                dialogRef.current?.close();
              }
            }}
          >
            <MerchantIcon name="close" size={20} />
          </button>
        </div>
        <div className={sheetStyles.body}>
          <AddCategoryFormV2
            storeId={storeId}
            csrf={csrf}
            copy={copy}
            common={common}
            labels={labels}
            errors={errors}
            onDismiss={() => dialogRef.current?.close()}
            onCreated={onCreated}
          />
        </div>
      </div>
    </dialog>
  );
}
