import type { ReactNode } from "react";
import { MerchantLinkButton } from "../components/button";
import { MerchantCard } from "../components/card";
import { MerchantIcon } from "../components/icons";
import { MerchantList, MerchantListRow } from "../components/list-row";
import { MerchantPageHeading } from "../components/page-heading";
import { MerchantEmptyState } from "../components/states";
import { MerchantCountBadge, MerchantNotice, MerchantStatusBadge } from "../components/status-indicator";
import { MerchantLaunchStoreAction } from "../shell/launch-store-action";
import { StoreShareBox } from "./store-share-box";
import styles from "./home-view.module.css";

export type MerchantSetupStepKey = "identity" | "catalog" | "storefrontBot" | "preview";
export type MerchantStorefrontBotState = "connected" | "needs-attention" | "linking" | "unlinked";
export type MerchantAssistantReadinessState =
  | "unconfigured"
  | "creating"
  | "awaiting_start"
  | "awaiting_confirm"
  | "connected_untested"
  | "ready"
  | "attention"
  | "revoked";

export type MerchantDraftHomeModel = {
  kind: "draft";
  storeName: string;
  canWrite: boolean;
  next: { key: MerchantSetupStepKey; href: string };
  steps: {
    identityDone: boolean;
    catalogDone: boolean;
    botDone: boolean;
    botState: MerchantStorefrontBotState;
    botUsername: string | null;
    catalogHref: string;
  };
  assistantState: MerchantAssistantReadinessState;
  checkout: {
    fulfillment: "delivery" | "pickup";
    paymentMethods: readonly ("cod" | "manual_wallet")[];
    pickupPaymentBlocked: boolean;
  };
  allRequiredDone: boolean;
};

export type MerchantActiveHomeModel = {
  kind: "active";
  storeName: string;
  canWrite: boolean;
  orderIntakePaused: boolean;
  canShareStorefront: boolean;
  buyerLink: string | null;
  conversationsEligible: boolean;
  attentionOrdersCount: number | null;
  attentionTransfersCount: number | null;
  attentionConversationsCount: number | null;
  needsAttention: boolean;
  ordersState: "none" | "calm" | "attention";
};

export type MerchantSuspendedHomeModel = {
  kind: "suspended";
  storeName: string;
  canWrite: boolean;
};

export type MerchantHomeModel =
  | MerchantDraftHomeModel
  | MerchantActiveHomeModel
  | MerchantSuspendedHomeModel;

export type MerchantHomeCopy = {
  title: string;
  statusLabels: Record<"draft" | "active" | "suspended", string>;
  intakePausedBadge: string;
  readOnlyNotice: string;
  intakePausedTitle: string;
  intakePausedBody: string;
  intakePausedAllowedTitle: string;
  intakePausedProducts: string;
  intakePausedOrders: string;
  suspendedTitle: string;
  suspendedBody: string;
  suspendedActionsTitle: string;
  suspendedOrders: string;
  suspendedProducts: string;
  contactHelp: string;
  setup: {
    nextStepTitle: string;
    stepsTitle: string;
    readyTitle: string;
    readyBody: string;
    readyNoLaunchNote: string;
    launchIndependentNote: string;
    optional: string;
    done: string;
    pending: string;
    identity: { label: string; detail: string; action: string };
    catalog: { label: string; detail: string; action: string };
    storefrontBot: {
      label: string;
      detail: string;
      stateLabel: Record<MerchantStorefrontBotState, string>;
      stateAction: Record<MerchantStorefrontBotState, string>;
    };
    botState: Record<MerchantStorefrontBotState, string>;
    preview: { label: string; detail: string; action: string };
    assistantLabel: string;
    assistantDetail: string;
    assistantStateLabel: string;
    policySummaryTitle: string;
    policyReview: string;
    paymentsLabel: string;
    fulfillmentLabel: string;
    fulfillmentDelivery: string;
    fulfillmentPickup: string;
    codLabel: string;
    walletLabel: string;
    noPaymentLabel: string;
    pickupBlockedLabel: string;
    pickupPolicyNote: string;
    deliveryPolicyNote: string;
    assistantOptionalNote: string;
  };
  attention: {
    title: string;
    caption: string;
    independentCountsNote: string;
    transfers: { action: string; detail: string };
    orders: { action: string; detail: string };
    conversations: { action: string; detail: string };
    emptyTitle: string;
    emptyBody: string;
    calmTitle: string;
    calmBody: string;
    viewAllOrders: string;
    catalogTitle: string;
    catalogEmptyHint: string;
    shareStore: string;
  };
  quickActions: {
    title: string;
    addProduct: string;
    preview: string;
  };
};

function statusTone(model: MerchantHomeModel) {
  if (model.kind === "suspended") return "error" as const;
  if (model.kind === "draft") return "warning" as const;
  if (model.orderIntakePaused) return "warning" as const;
  return "success" as const;
}

function statusIcon(model: MerchantHomeModel) {
  if (model.kind === "suspended") return "lock" as const;
  if (model.kind === "draft") return "clock" as const;
  if (model.orderIntakePaused) return "pauseCircle" as const;
  return "checkCircle" as const;
}

function nextStepContent(
  copy: MerchantHomeCopy,
  key: MerchantSetupStepKey,
  botState: MerchantStorefrontBotState,
) {
  switch (key) {
    case "identity":
      return copy.setup.identity;
    case "catalog":
      return copy.setup.catalog;
    case "storefrontBot":
      return {
        label: copy.setup.storefrontBot.stateLabel[botState],
        detail: copy.setup.storefrontBot.detail,
        action: copy.setup.storefrontBot.stateAction[botState],
      };
    case "preview":
      return copy.setup.preview;
  }
}

function PolicySummary({
  model,
  copy,
  base,
  locale,
}: {
  model: MerchantDraftHomeModel;
  copy: MerchantHomeCopy;
  base: string;
  locale: "ar" | "en";
}) {
  const methods = model.checkout.paymentMethods.map((m) =>
    m === "cod" ? copy.setup.codLabel : copy.setup.walletLabel,
  );
  const paymentDetail = model.checkout.pickupPaymentBlocked
    ? copy.setup.pickupBlockedLabel
    : methods.length > 0
      ? new Intl.ListFormat(locale).format(methods)
      : copy.setup.noPaymentLabel;

  // Audit fix M09/M10: display ONLY the single active fulfillment method
  // (delivery OR pickup from loadCheckoutPolicy), never both simultaneously.
  const fulfillmentLabel =
    model.checkout.fulfillment === "pickup"
      ? copy.setup.fulfillmentPickup
      : copy.setup.fulfillmentDelivery;
  const fulfillmentPolicyNote =
    model.checkout.fulfillment === "pickup"
      ? copy.setup.pickupPolicyNote
      : copy.setup.deliveryPolicyNote;

  return (
    <details
      className={styles.disclosure}
      open={model.checkout.pickupPaymentBlocked || methods.length === 0}
      data-merchant-v2="checkout-review"
    >
      <summary className={styles.disclosureSummary}>
        <span>{copy.setup.policyReview}</span>
        <MerchantIcon name="chevronEnd" size={16} />
      </summary>
      <div className={styles.disclosureBody}>
        <p className={styles.policyText}>
          {fulfillmentLabel} — {fulfillmentPolicyNote}
        </p>
        <MerchantList>
          <MerchantListRow
            href={`${base}/settings/payments`}
            title={copy.setup.paymentsLabel}
            subtitle={paymentDetail}
            leading={<MerchantIcon name="wallet" size={18} />}
            leadingTone={model.checkout.pickupPaymentBlocked || methods.length === 0 ? "warning" : "primary"}
            dataTestAttr="review-payments"
          />
          <MerchantListRow
            href={`${base}/settings/shipping`}
            title={copy.setup.fulfillmentLabel}
            subtitle={fulfillmentLabel}
            leading={<MerchantIcon name="myStore" size={18} />}
            leadingTone="primary"
            dataTestAttr="review-shipping"
          />
        </MerchantList>
      </div>
    </details>
  );
}

/** Progress is based exclusively on verified server facts, not visits or clicks.
 * Preview, checkout review, and optional integrations are not counted as requirements.
 */
function SetupProgress({ model, locale }: { model: MerchantDraftHomeModel; locale: "ar" | "en" }) {
  const done = [model.steps.identityDone, model.steps.catalogDone, model.steps.botDone].filter(Boolean).length;
  const label = locale === "ar" ? "خطوات التجهيز الأساسية" : "Essential setup steps";
  return (
    <div className={styles.setupProgress} data-merchant-v2="setup-progress">
      <div className={styles.progressCaption}>
        <span>{label}</span>
        <strong><bdi>{new Intl.NumberFormat(locale).format(done)}/{new Intl.NumberFormat(locale).format(3)}</bdi></strong>
      </div>
      <progress aria-label={label} value={done} max={3} className={styles.progressBar} />
    </div>
  );
}

function OptionalSetup({ model, copy, base, locale }: {
  model: MerchantDraftHomeModel;
  copy: MerchantHomeCopy;
  base: string;
  locale: "ar" | "en";
}) {
  const ar = locale === "ar";
  const assistantReady = model.assistantState === "ready";
  return (
    <section className={styles.section} aria-labelledby="mv2-optional-setup" data-merchant-v2="optional-setup">
      <h2 className={styles.sectionHeading} id="mv2-optional-setup">{ar ? "اجعل متجرك مناسبًا لك" : "Make the store yours"}</h2>
      <MerchantList>
        <MerchantListRow
          href={`${base}/settings/telegram?return=merchant#notifications-title`}
          title={<>{copy.setup.assistantLabel} <span className={styles.optionalBadge}>{copy.setup.optional}</span></>}
          subtitle={`${ar ? "إشعارات الطلبات على Telegram، منفصل عن بوت العملاء" : "Order alerts on Telegram, separate from the customer bot"} • ${copy.setup.assistantStateLabel}`}
          leading={<MerchantIcon name={assistantReady ? "checkCircle" : "circle"} size={20} />}
          leadingTone={assistantReady ? "success" : "neutral"}
          dataTestAttr="step-assistant-optional"
        />
        {model.canWrite ? (
          <MerchantListRow
            href={`${base}/settings/storefront?customize=labels#storefront-labels-title`}
            title={ar ? "تخصيص أزرار المتجر" : "Customize store buttons"}
            subtitle={ar ? "اختياري · اختر نشاطك لتجهيز المسميات" : "Optional · choose your activity for ready-made labels"}
            leading={<MerchantIcon name="edit" size={20} />}
            leadingTone="neutral"
            dataTestAttr="step-customize-optional"
          />
        ) : null}
      </MerchantList>
    </section>
  );
}

/** M09 & M10 — Draft store setup or ready-to-launch view. */
function DraftHomeView({
  model,
  copy,
  locale,
  storeId,
  selfLaunch,
  csrf,
  errors,
}: {
  model: MerchantDraftHomeModel;
  copy: MerchantHomeCopy;
  locale: "ar" | "en";
  storeId: string;
  selfLaunch: boolean;
  csrf: string | null;
  errors: Record<string, string>;
}) {
  const base = `/${locale}/app/stores/${storeId}`;
  const isReady = model.allRequiredDone;
  const next = nextStepContent(copy, model.next.key, model.steps.botState);

  const checklistRows: {
    key: MerchantSetupStepKey;
    done: boolean;
    current: boolean;
    href: string;
    label: string;
    detail: string;
    stateText: string;
  }[] = [
    {
      key: "identity",
      done: model.steps.identityDone,
      current: model.next.key === "identity",
      href: `${base}/settings/storefront`,
      label: copy.setup.identity.label,
      detail: copy.setup.identity.detail,
      stateText: model.steps.identityDone ? copy.setup.done : copy.setup.pending,
    },
    {
      key: "catalog",
      done: model.steps.catalogDone,
      current: model.next.key === "catalog",
      href: model.steps.catalogHref,
      label: copy.setup.catalog.label,
      detail: copy.setup.catalog.detail,
      stateText: model.steps.catalogDone ? copy.setup.done : copy.setup.pending,
    },
    {
      key: "storefrontBot",
      done: model.steps.botDone,
      current: model.next.key === "storefrontBot",
      href: `${base}/settings/telegram?return=storefront#channel-title`,
      label: copy.setup.storefrontBot.stateLabel[model.steps.botState],
      detail: model.steps.botUsername
        ? `@${model.steps.botUsername}`
        : copy.setup.storefrontBot.detail,
      stateText: copy.setup.botState[model.steps.botState],
    },
    {
      key: "preview",
      done: false,
      current: model.next.key === "preview",
      href: `${base}/preview`,
      label: copy.setup.preview.label,
      detail: copy.setup.preview.detail,
      stateText: copy.setup.pending,
    },
  ];

  // M10: All required setup steps done — preview & conditional launch (only when canLaunchDiscoveryStore).
  if (isReady && model.canWrite) {
    return (
      <div className={styles.container} data-merchant-v2="home-m10">
        <MerchantCard emphasis>
          <div className={styles.heroCopy}>
            <SetupProgress model={model} locale={locale} />
            <h2 className={styles.heroTitle}>{copy.setup.readyTitle}</h2>
            <p className={styles.heroBody}>
              {selfLaunch && csrf ? copy.setup.launchIndependentNote : copy.setup.readyNoLaunchNote}
            </p>
          </div>
          <div className={styles.ctaStack}>
            {selfLaunch && csrf ? (
              <MerchantLaunchStoreAction
                locale={locale}
                storeId={storeId}
                csrf={csrf}
                errors={errors}
              />
            ) : null}
            <MerchantLinkButton
              href={`${base}/preview`}
              variant={selfLaunch && csrf ? "secondary" : "primary"}
              fullWidth
              data-merchant-v2="next-step-link"
              aria-current="step"
            >
              <MerchantIcon name="eye" size={18} />
              <span>{copy.setup.preview.action}</span>
            </MerchantLinkButton>
          </div>
        </MerchantCard>

        <section className={styles.section} aria-labelledby="mv2-ready-checklist">
          <h2 id="mv2-ready-checklist" className={styles.sectionHeading}>
            {copy.setup.stepsTitle}
          </h2>
          <MerchantList as="ol">
            {checklistRows
              .filter((row) => row.key !== "preview")
              .map((row) => (
                <MerchantListRow
                  key={row.key}
                  href={row.href}
                  title={row.label}
                  subtitle={
                    row.key === "storefrontBot" && model.steps.botUsername ? (
                      <span dir="ltr" className={styles.botUsername}>
                        @{model.steps.botUsername}
                      </span>
                    ) : (
                      row.detail
                    )
                  }
                  leading={<MerchantIcon name="checkCircle" size={20} />}
                  leadingTone="success"
                  trailing={
                    <MerchantStatusBadge tone="success">
                      {row.stateText}
                    </MerchantStatusBadge>
                  }
                  dataTestAttr={`step-${row.key}`}
                />
              ))}
          </MerchantList>
        </section>

        <PolicySummary model={model} copy={copy} base={base} locale={locale} />
        <OptionalSetup model={model} copy={copy} base={base} locale={locale} />
      </div>
    );
  }

  // M09: Incomplete draft store — single server-driven next step + remaining checklist.
  return (
    <div className={styles.container} data-merchant-v2="home-m09">
      {model.canWrite ? (
        <MerchantCard emphasis>
          <div className={styles.heroCopy}>
            <SetupProgress model={model} locale={locale} />
            <p className={styles.kicker}>{copy.setup.nextStepTitle}</p>
            <h2 className={styles.heroTitle}>{next.label}</h2>
            <p className={styles.heroBody}>{next.detail}</p>
            {model.next.key === "storefrontBot" ? (
              <div>
                <MerchantStatusBadge
                  tone={model.steps.botState === "needs-attention" ? "warning" : "info"}
                  icon={model.steps.botState === "linking" ? "clock" : "info"}
                >
                  {copy.setup.botState[model.steps.botState]}
                </MerchantStatusBadge>
              </div>
            ) : null}
          </div>
          <MerchantLinkButton
            href={model.next.href}
            variant="primary"
            fullWidth
            aria-current="step"
            data-merchant-v2="next-step-link"
          >
            <span>{next.action}</span>
          </MerchantLinkButton>
        </MerchantCard>
      ) : null}

      <section className={styles.section} aria-labelledby="mv2-setup-steps">
        <h2 id="mv2-setup-steps" className={styles.sectionHeading}>
          {copy.setup.stepsTitle}
        </h2>
        <MerchantList as="ol">
          {checklistRows
            .filter((row) => !model.canWrite || !row.current)
            .map((row) => (
              <MerchantListRow
                key={row.key}
                href={row.href}
                title={row.label}
                subtitle={row.detail}
                leading={
                  <MerchantIcon
                    name={row.done ? "checkCircle" : row.key === "preview" ? "eye" : "circle"}
                    size={20}
                  />
                }
                leadingTone={row.done ? "success" : "neutral"}
                trailing={
                  row.done || row.key === "storefrontBot" ? (
                    <MerchantStatusBadge
                      tone={
                        row.done
                          ? "success"
                          : row.key === "storefrontBot" && model.steps.botState === "needs-attention"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {row.stateText}
                    </MerchantStatusBadge>
                  ) : null
                }
                dataTestAttr={`step-${row.key}`}
              />
            ))}
        </MerchantList>
      </section>

      <PolicySummary model={model} copy={copy} base={base} locale={locale} />
      <OptionalSetup model={model} copy={copy} base={base} locale={locale} />
    </div>
  );
}

/** Shared attention task list reused by M11 (active) and M14 (active + intake paused). */
function AttentionTasksSection({
  model,
  copy,
  base,
}: {
  model: MerchantActiveHomeModel;
  copy: MerchantHomeCopy;
  base: string;
}) {
  const showIndependentNote =
    model.attentionTransfersCount !== null && model.attentionOrdersCount !== null;

  return (
    <section
      className={styles.section}
      aria-labelledby="mv2-attention-heading"
      data-merchant-v2="attention-section"
    >
      <h2 id="mv2-attention-heading" className={styles.sectionHeading}>
        {copy.attention.title}
      </h2>
      <p className={styles.sectionCaption}>{copy.attention.caption}</p>

      <MerchantList>
        {model.attentionTransfersCount !== null ? (
          <MerchantListRow
            href={`${base}/orders?view=transfers`}
            title={copy.attention.transfers.action}
            subtitle={copy.attention.transfers.detail}
            leading={<MerchantIcon name="wallet" size={20} />}
            leadingTone="warning"
            trailing={
              <MerchantCountBadge
                count={model.attentionTransfersCount}
                tone="warning"
                label={`${model.attentionTransfersCount}`}
              />
            }
            dataTestAttr="attention-transfers"
          />
        ) : null}

        {model.attentionOrdersCount !== null ? (
          <MerchantListRow
            href={`${base}/orders?view=attention`}
            title={copy.attention.orders.action}
            subtitle={copy.attention.orders.detail}
            leading={<MerchantIcon name="orders" size={20} />}
            leadingTone="info"
            trailing={
              <MerchantCountBadge
                count={model.attentionOrdersCount}
                tone="primary"
                label={`${model.attentionOrdersCount}`}
              />
            }
            dataTestAttr="attention-orders"
          />
        ) : null}

        {model.conversationsEligible && model.attentionConversationsCount !== null ? (
          <MerchantListRow
            href={`${base}/conversations?view=waiting`}
            title={copy.attention.conversations.action}
            subtitle={copy.attention.conversations.detail}
            leading={<MerchantIcon name="conversations" size={20} />}
            leadingTone="primary"
            trailing={
              <MerchantCountBadge
                count={model.attentionConversationsCount}
                tone="sapphire"
                label={`${model.attentionConversationsCount}`}
              />
            }
            dataTestAttr="attention-conversations"
          />
        ) : null}
      </MerchantList>

      {showIndependentNote ? (
        <p className={styles.countsNote}>{copy.attention.independentCountsNote}</p>
      ) : null}
    </section>
  );
}

/** M11, M12, M13 & M14 — Active store home states. */
function ActiveHomeView({
  model,
  copy,
  locale,
  storeId,
}: {
  model: MerchantActiveHomeModel;
  copy: MerchantHomeCopy;
  locale: "ar" | "en";
  storeId: string;
}) {
  const base = `/${locale}/app/stores/${storeId}`;
  const hasVisibleAttention =
    model.attentionTransfersCount !== null ||
    model.attentionOrdersCount !== null ||
    (model.conversationsEligible && model.attentionConversationsCount !== null);

  // M14: Active store with order intake paused — distinct from suspended!
  // Keeps existing attention tasks visible (transfers, orders, eligible conversations)
  // while never offering a button to reopen order intake or prompt link sharing.
  if (model.orderIntakePaused) {
    return (
      <div className={styles.container} data-merchant-v2="home-m14">
        <MerchantCard>
          <MerchantNotice tone="warning" icon="pauseCircle" title={copy.intakePausedTitle}>
            {copy.intakePausedBody}
          </MerchantNotice>
          <MerchantLinkButton href={`${base}/preview`} variant="secondary" fullWidth>
            <MerchantIcon name="eye" size={18} />
            <span>{copy.quickActions.preview}</span>
          </MerchantLinkButton>
        </MerchantCard>

        {hasVisibleAttention ? (
          <AttentionTasksSection model={model} copy={copy} base={base} />
        ) : null}

        <section className={styles.section} aria-labelledby="mv2-paused-allowed">
          <h2 id="mv2-paused-allowed" className={styles.sectionHeading}>
            {copy.intakePausedAllowedTitle}
          </h2>
          <MerchantList>
            <MerchantListRow
              href={`${base}/products`}
              title={model.canWrite ? copy.intakePausedProducts : copy.suspendedProducts}
              leading={<MerchantIcon name="products" size={20} />}
              leadingTone={model.canWrite ? "primary" : "neutral"}
              dataTestAttr="paused-products"
            />
            <MerchantListRow
              href={`${base}/orders`}
              title={model.canWrite ? copy.intakePausedOrders : copy.suspendedOrders}
              leading={<MerchantIcon name="orders" size={20} />}
              leadingTone={model.canWrite ? "primary" : "neutral"}
              dataTestAttr="paused-orders"
            />
          </MerchantList>
        </section>
      </div>
    );
  }

  // M11: Active store with real independent tasks needing attention.
  if (hasVisibleAttention) {
    return (
      <div className={styles.container} data-merchant-v2="home-m11">
        <AttentionTasksSection model={model} copy={copy} base={base} />

        <section className={styles.section} aria-label={copy.quickActions.title}>
          <h2 className={styles.sectionHeading}>{copy.quickActions.title}</h2>
          <div className={styles.quickGrid}>
            {model.canWrite ? (
              <MerchantLinkButton href={`${base}/products?new=1`} variant="primary" compact>
                <MerchantIcon name="add" size={18} />
                <span>{copy.quickActions.addProduct}</span>
              </MerchantLinkButton>
            ) : null}
            <MerchantLinkButton href={`${base}/preview`} variant="secondary" compact>
              <MerchantIcon name="eye" size={18} />
              <span>{copy.quickActions.preview}</span>
            </MerchantLinkButton>
          </div>
        </section>
      </div>
    );
  }

  // M12: Active store with zero order history.
  if (model.ordersState === "none") {
    const showVerifiedShare = model.canShareStorefront && Boolean(model.buyerLink);

    return (
      <div className={styles.container} data-merchant-v2="home-m12">
        <MerchantEmptyState
          icon="inbox"
          title={copy.attention.emptyTitle}
          description={copy.attention.emptyBody}
          actions={
            <>
              {showVerifiedShare && model.buyerLink ? (
                <StoreShareBox
                  locale={locale}
                  storeName={model.storeName}
                  buyerLink={model.buyerLink}
                />
              ) : null}
              <MerchantLinkButton
                href={`${base}/preview`}
                variant={showVerifiedShare ? "secondary" : "primary"}
                fullWidth
              >
                <MerchantIcon name="eye" size={18} />
                <span>{copy.quickActions.preview}</span>
              </MerchantLinkButton>
            </>
          }
        />

        {model.canWrite ? (
          <MerchantCard>
            <div className={styles.catalogRow}>
              <div className={styles.catalogCopy}>
                <h2 className={styles.catalogTitle}>{copy.attention.catalogTitle}</h2>
                <p className={styles.catalogDetail}>{copy.attention.catalogEmptyHint}</p>
              </div>
              <MerchantLinkButton
                href={`${base}/products?new=1`}
                variant="secondary"
                compact
                data-merchant-v2="single-add-product"
              >
                <MerchantIcon name="add" size={18} />
                <span>{copy.quickActions.addProduct}</span>
              </MerchantLinkButton>
            </div>
          </MerchantCard>
        ) : null}
      </div>
    );
  }

  // M13: Active calm store with order history — no zero-count cards!
  return (
    <div className={styles.container} data-merchant-v2="home-m13">
      <MerchantEmptyState
        icon="checkCircle"
        tone="success"
        title={copy.attention.calmTitle}
        description={copy.attention.calmBody}
        actions={
          <MerchantLinkButton href={`${base}/orders?view=all`} variant="primary" fullWidth>
            <MerchantIcon name="orders" size={18} />
            <span>{copy.attention.viewAllOrders}</span>
          </MerchantLinkButton>
        }
      />

      <section className={styles.section} aria-label={copy.quickActions.title}>
        <h2 className={styles.sectionHeading}>{copy.quickActions.title}</h2>
        <MerchantList>
          {model.canWrite ? (
            <MerchantListRow
              href={`${base}/products?new=1`}
              title={copy.quickActions.addProduct}
              leading={<MerchantIcon name="add" size={20} />}
              leadingTone="primary"
              dataTestAttr="calm-add-product"
            />
          ) : null}
          <MerchantListRow
            href={`${base}/preview`}
            title={copy.quickActions.preview}
            leading={<MerchantIcon name="eye" size={20} />}
            leadingTone="primary"
            dataTestAttr="calm-preview"
          />
        </MerchantList>
      </section>
    </div>
  );
}

/** M15 — Suspended or read-only store home view (zero write CTAs). */
function SuspendedHomeView({
  copy,
  locale,
  storeId,
}: {
  copy: MerchantHomeCopy;
  locale: "ar" | "en";
  storeId: string;
}) {
  const base = `/${locale}/app/stores/${storeId}`;

  return (
    <div className={styles.container} data-merchant-v2="home-m15">
      <MerchantCard>
        <MerchantNotice tone="error" icon="lock" title={copy.suspendedTitle}>
          {copy.suspendedBody}
        </MerchantNotice>
        <MerchantLinkButton href={`${base}/settings#section-help`} variant="secondary" fullWidth>
          <MerchantIcon name="help" size={18} />
          <span>{copy.contactHelp}</span>
        </MerchantLinkButton>
      </MerchantCard>

      <section className={styles.section} aria-labelledby="mv2-readonly-data">
        <h2 id="mv2-readonly-data" className={styles.sectionHeading}>
          {copy.suspendedActionsTitle}
        </h2>
        <MerchantList>
          <MerchantListRow
            href={`${base}/orders`}
            title={copy.suspendedOrders}
            leading={<MerchantIcon name="orders" size={20} />}
            leadingTone="neutral"
            dataTestAttr="readonly-orders"
          />
          <MerchantListRow
            href={`${base}/products`}
            title={copy.suspendedProducts}
            leading={<MerchantIcon name="products" size={20} />}
            leadingTone="neutral"
            dataTestAttr="readonly-products"
          />
        </MerchantList>
      </section>
    </div>
  );
}

export function MerchantHomeView({
  launchGuide,
  model,
  copy,
  locale,
  storeId,
  selfLaunch = false,
  csrf = null,
  errors = {},
}: {
  model: MerchantHomeModel;
  copy: MerchantHomeCopy;
  locale: "ar" | "en";
  storeId: string;
  selfLaunch?: boolean;
  csrf?: string | null;
  errors?: Record<string, string>;
  launchGuide?: ReactNode;
}) {
  const badgeLabel =
    model.kind === "active" && model.orderIntakePaused
      ? copy.intakePausedBadge
      : copy.statusLabels[model.kind];

  return (
    <div className={styles.container} data-merchant-v2="home">
      <MerchantPageHeading
        title={<bdi>{copy.title}</bdi>}
        status={
          <MerchantStatusBadge tone={statusTone(model)} icon={statusIcon(model)} role="status">
            {badgeLabel}
          </MerchantStatusBadge>
        }
      />

      {launchGuide}
      {model.kind === "suspended" ? (
        <SuspendedHomeView copy={copy} locale={locale} storeId={storeId} />
      ) : model.kind === "draft" ? (
        <DraftHomeView
          model={model}
          copy={copy}
          locale={locale}
          storeId={storeId}
          selfLaunch={selfLaunch}
          csrf={csrf}
          errors={errors}
        />
      ) : (
        <ActiveHomeView model={model} copy={copy} locale={locale} storeId={storeId} />
      )}
    </div>
  );
}
