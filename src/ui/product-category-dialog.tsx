"use client";

import { useId, useRef, useState, type RefObject } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import { AddCategoryForm } from "./category-manager";

export type ProductCategory = { id: string; nameAr: string; nameEn: string; enabled: boolean };

export function useProductCategoryDialog(categories: ProductCategory[], onSelect: (id: string) => void) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [added, setAdded] = useState<ProductCategory[]>([]);
  const [hasAddedCategory, setHasAddedCategory] = useState(false);
  const options = [...categories, ...added.filter((item) => !categories.some((category) => category.id === item.id))];

  function addCategory(category: ProductCategory) {
    setAdded((previous) => [...previous.filter((item) => item.id !== category.id), category]);
    onSelect(category.id);
    setHasAddedCategory(true);
    dialogRef.current?.close();
  }

  return { dialogRef, triggerRef, options, hasAddedCategory, addCategory };
}

export function ProductCategoryDialog({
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
      className="founder-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.currentTarget.querySelector('form[aria-busy="true"]')) event.preventDefault();
      }}
      onClose={() => triggerRef.current?.focus()}
    >
      <div className="founder-dialog-panel">
        <div className="founder-dialog-header">
          <h2 id={titleId} className="founder-dialog-title">{copy.addTitle}</h2>
        </div>
        <div className="founder-dialog-body">
          <AddCategoryForm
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
