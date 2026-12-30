"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { localizedCategoryName } from "@/shared/category-name";
import {
  ApiClientError,
  clearUncertainOperation,
  getUncertainEpoch,
  hasUncertainHoldId,
  isUncertainTransportError,
  postJson,
} from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { MerchantEditRecovery, useMerchantEditSave } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { useWorkspaceSlot } from "@/ui/workspace-drafts";
import {
  MerchantButton,
  MerchantCard,
  MerchantEmptyState,
  MerchantIcon,
  MerchantNotice,
  MerchantStatusBadge,
} from "../index";
import { AddCategoryFormV2, CategoryFormV2, type CategoryRecord } from "./category-form";
import styles from "./catalog.module.css";

export function CategoryManagerView({
  storeId,
  categories,
  csrf,
  copy,
  v2Copy,
  common,
  labels,
  errors,
  disabled,
}: {
  storeId: string;
  categories: CategoryRecord[];
  csrf: string;
  copy: CatalogCopy["categories"];
  v2Copy: MerchantV2CatalogCopy;
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const [arranging, setArranging] = useState(false);
  const [moving, setMoving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [moveStatus, setMoveStatus] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const holdId = `category-move:${storeId}`;
  const moveHoldSlot = useWorkspaceSlot<{ intent: string }>(`category-move-hold:${storeId}`);
  const [hasMoveHold, setHasMoveHold] = useState<boolean>(
    () => Boolean(moveHoldSlot.read()) || hasUncertainHoldId(holdId),
  );
  const moveLock = useRef(false);
  const uncertain = useRef<{ intent: string; key: string } | null>(null);

  function dismissMoveHold() {
    uncertain.current = null;
    moveHoldSlot.clear();
    clearUncertainOperation(holdId);
    setHasMoveHold(false);
    setMoveError(null);
    startTransition(() => router.refresh());
  }

  async function move(index: number, delta: -1 | 1) {
    const category = categories[index];
    const neighbor = categories[index + delta];
    if (!online || moveLock.current || refreshing || disabled || !category || !neighbor) return;
    const intent = `${category.id}:${neighbor.id}:${delta}`;
    const previouslyUncertain = uncertain.current?.intent === intent;
    const command = previouslyUncertain
      ? uncertain.current!
      : { intent, key: crypto.randomUUID() };
    const startEpoch = getUncertainEpoch();
    uncertain.current = command;
    moveLock.current = true;
    setMoving(true);
    setMoveStatus(null);
    setMoveError(null);
    try {
      await postJson(
        `/api/stores/${storeId}/categories/${category.id}/move`,
        {
          neighborId: neighbor.id,
          direction: delta === -1 ? "up" : "down",
          operationKey: command.key,
        },
        {
          csrf,
          uncertainHold: { id: holdId, scope: storeId, domain: "catalog" },
        },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      uncertain.current = null;
      moveHoldSlot.clear();
      clearUncertainOperation(holdId, startEpoch);
      setHasMoveHold(false);
      setMoveStatus(copy.orderSaved);
      startTransition(() => router.refresh());
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      const uncertainErr = isUncertainTransportError(caught);
      setMoveError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      if (caught instanceof ApiClientError && caught.code === "stale_revision") {
        // Authoritative conflict supersedes the stale move attempt.
        uncertain.current = null;
        moveHoldSlot.clear();
        clearUncertainOperation(holdId, startEpoch);
        setHasMoveHold(false);
        startTransition(() => router.refresh());
      } else if (!uncertainErr && !previouslyUncertain) {
        // F-014: Clear key on definite rejection when no prior attempt was uncertain.
        // Never discard an uncertain key just because a subsequent call hit a definite error.
        uncertain.current = null;
        moveHoldSlot.clear();
        clearUncertainOperation(holdId, startEpoch);
        setHasMoveHold(false);
      } else {
        moveHoldSlot.write({ intent });
        setHasMoveHold(true);
      }
    } finally {
      moveLock.current = false;
      setMoving(false);
    }
  }

  return (
    <div className={styles.stack} data-merchant-v2="m23-categories">
      {disabled ? (
        <MerchantNotice tone="warning" icon="lock">
          {v2Copy.readOnlyNotice}
        </MerchantNotice>
      ) : (
        <MerchantNotice tone="info" icon="info">
          {v2Copy.categoryDisableImpact}
        </MerchantNotice>
      )}

      {!disabled && categories.length > 1 ? (
        <div className={styles.headingActions}>
          <MerchantButton
            variant={arranging ? "primary" : "secondary"}
            compact
            aria-pressed={arranging}
            disabled={moving || refreshing}
            onClick={() => setArranging(!arranging)}
          >
            <MerchantIcon name={arranging ? "checkCircle" : "arrowDown"} size={18} />
            <span>{arranging ? copy.doneArranging : copy.arrange}</span>
          </MerchantButton>
        </div>
      ) : null}

      {hasMoveHold ? (
        <MerchantNotice tone="warning" icon="warning" data-merchant-v2="category-move-recovery">
          <div className={styles.categoryActions}>
            <span>{common.editRecovery.uncertain}</span>
            <MerchantButton
              variant="secondary"
              compact
              disabled={moving || refreshing}
              onClick={dismissMoveHold}
              data-merchant-v2="category-move-abandon"
            >
              {copy.defaultLocale === "ar" ? "تجاهل المحاولة وتحديث" : "Dismiss & refresh"}
            </MerchantButton>
          </div>
        </MerchantNotice>
      ) : null}

      {moveError ? (
        <MerchantNotice tone="error" icon="error">
          {moveError}
        </MerchantNotice>
      ) : null}

      {moveStatus ? (
        <p className={styles.inlineStatus} role="status">
          {moveStatus}
        </p>
      ) : null}

      {categories.length === 0 ? (
        <MerchantEmptyState icon="folder" title={copy.noCategories} />
      ) : (
        <ul className={`${styles.categoryList} entity-list`}>
          {categories.map((category, index) => (
            <CategoryRowV2
              key={category.id}
              category={category}
              storeId={storeId}
              csrf={csrf}
              copy={copy}
              common={common}
              labels={labels}
              errors={errors}
              disabled={disabled}
              moves={
                arranging && !disabled ? (
                  <div className={styles.categoryActions}>
                    {([-1, 1] as const).map((delta) => {
                      const action = delta === -1 ? copy.earlier : copy.later;
                      return (
                        <MerchantButton
                          key={delta}
                          variant="secondary"
                          compact
                          disabled={!online || moving || refreshing || !categories[index + delta]}
                          aria-label={`${action}: ${localizedCategoryName(
                            category.nameAr,
                            category.nameEn,
                            copy.defaultLocale,
                          )}`}
                          onClick={() => void move(index, delta)}
                        >
                          <MerchantIcon name={delta === -1 ? "arrowUp" : "arrowDown"} size={16} />
                          <span>{action}</span>
                        </MerchantButton>
                      );
                    })}
                  </div>
                ) : null
              }
            />
          ))}
        </ul>
      )}

      {disabled ? null : (
        <MerchantCard>
          <AddCategoryFormV2
            storeId={storeId}
            csrf={csrf}
            copy={copy}
            common={common}
            labels={labels}
            errors={errors}
          />
        </MerchantCard>
      )}
    </div>
  );
}

function CategoryRowV2({
  category,
  storeId,
  csrf,
  copy,
  common,
  labels,
  errors,
  disabled,
  moves,
}: {
  category: CategoryRecord;
  storeId: string;
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  moves: React.ReactNode;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const [current, setCurrent] = useState(category);
  const [editing, setEditing] = useState(false);
  const [abandonedEdit, setAbandonedEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const mutation = useMerchantEditSave<CategoryRecord & { storeId: string }>({
    endpoint: `/api/stores/${storeId}/categories/${category.id}`,
    id: category.id,
    storeId,
    csrf,
    resultKey: "category",
  });
  const toggleBody = {
    slug: current.slug,
    enabled: !current.enabled,
    expectedRevision: current.revision,
  };
  const toggleBlocked = abandonedEdit || mutation.blocked(toggleBody);

  function onEdited(next: CategoryRecord) {
    setCurrent(next);
    setEditing(false);
    setStatus(common.saved);
    router.refresh();
  }

  function dismissEdit(requiresFreshRead: boolean) {
    if (requiresFreshRead) setAbandonedEdit(true);
    setEditing(false);
  }

  async function toggle() {
    if (!online || disabled || mutation.pending || toggleBlocked) return;
    setError(null);
    setStatus(null);
    const result = await mutation.save(toggleBody);
    if (result.kind === "saved") {
      setCurrent(result.row);
      setStatus(copy.statusChanged);
      router.refresh();
    } else if (result.kind === "error") {
      setError(errorMessage(errors, result.error instanceof Error ? result.error.message : "internal"));
    }
  }

  return (
    <li className={styles.categoryRow} data-merchant-v2-row={`category-${current.id}`}>
      <div className={styles.categoryTop}>
        <div className={styles.categoryNames}>
          {current.nameAr ? (
            <span className={`${styles.categoryTitle} entity-title`}>
              <bdi lang="ar" dir="auto">
                {current.nameAr}
              </bdi>
            </span>
          ) : null}
          {current.nameEn ? (
            <span className={`${styles.categoryTitle} entity-title`}>
              <bdi lang="en" dir="auto">
                {current.nameEn}
              </bdi>
            </span>
          ) : null}
          <span className={styles.categorySlug} dir="ltr">
            /{current.slug}
          </span>
        </div>

        <MerchantStatusBadge
          tone={current.enabled ? "success" : "warning"}
          icon={current.enabled ? "checkCircle" : "pauseCircle"}
        >
          {current.enabled ? labels.enabled : labels.disabled}
        </MerchantStatusBadge>
      </div>

      {moves ?? (disabled || editing ? null : (
        <div className={styles.categoryActions}>
          <MerchantButton
            variant="secondary"
            compact
            disabled={abandonedEdit || mutation.pending || mutation.recovery !== null}
            onClick={() => {
              if (!abandonedEdit) {
                setStatus(null);
                setEditing(true);
              }
            }}
          >
            <MerchantIcon name="edit" size={16} />
            <span>{copy.edit}</span>
          </MerchantButton>
          <MerchantButton
            variant="secondary"
            compact
            disabled={!online || mutation.pending || toggleBlocked}
            onClick={() => void toggle()}
          >
            {mutation.label(common, current.enabled ? copy.disable : copy.enable)}
          </MerchantButton>
        </div>
      ))}

      {error ? (
        <p className={styles.inlineError} role="alert">
          {error}
        </p>
      ) : null}
      {status ? (
        <p className={styles.inlineStatus} role="status">
          {status}
        </p>
      ) : null}

      <MerchantEditRecovery
        recovery={abandonedEdit ? { kind: "abandoned" } : mutation.recovery}
        blocked={toggleBlocked}
        copy={common.editRecovery}
        onDismiss={mutation.abandon}
      />

      {editing && !disabled ? (
        <MerchantCard>
          <CategoryFormV2
            storeId={storeId}
            csrf={csrf}
            copy={copy}
            common={common}
            labels={labels}
            errors={errors}
            category={current}
            onSaved={onEdited}
            onDismiss={dismissEdit}
          />
        </MerchantCard>
      ) : null}
    </li>
  );
}
