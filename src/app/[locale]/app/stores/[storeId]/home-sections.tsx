import Link from "next/link";
import { myStoreCopy } from "@/i18n/my-store";
import { notificationsCopy } from "@/i18n/notifications";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { SettingsNavigationRow } from "@/ui/dashboard-primitives";
import { conversationInboxHref } from "@/ui/conversation-context";
import type { DashboardCopy } from "@/i18n/dashboard";
import type { ActiveHome, DraftHome, SetupStepKey } from "./home-view-model";

function StepIcon({ state }: { state: "done" | "current" | "pending" }) {
  // Simple stroke UI glyphs — not the brand mark.
  const common = {
    viewBox: "0 0 24 24",
    width: 20,
    height: 20,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  if (state === "done") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12.5 2.6 2.6L16 9.5" />
      </svg>
    );
  }
  if (state === "current") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v9" />
        <path d="m8.5 12.5 3.5 3.5 3.5-3.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />
    </svg>
  );
}

function AttentionIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width={20}
      height={20}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4 3.5 19h17z" />
      <path d="M12 10v3.5" />
      <path d="M12 16.8v.2" />
    </svg>
  );
}

function CalmIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width={20}
      height={20}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.6 2.6L16 9.5" />
    </svg>
  );
}

function stepTexts(
  copy: DashboardCopy,
  key: SetupStepKey,
  botState: "connected" | "needs-attention" | "linking" | "unlinked",
): { label: string; detail: string; action: string } {
  const setup = copy.home.setup;
  switch (key) {
    case "identity":
      return setup.identity;
    case "catalog":
      return setup.catalog;
    case "storefrontBot":
      return {
        ...setup.storefrontBot,
        label: setup.storefrontBot.stateLabel[botState],
        action: setup.storefrontBot.stateAction[botState],
      };
    case "preview":
      return setup.preview;
  }
}

export function DraftSetupSection({
  model,
  copy,
  locale,
  storeId,
  selfLaunch = false,
}: {
  model: DraftHome;
  selfLaunch?: boolean;
  copy: DashboardCopy;
  locale: "ar" | "en";
  storeId: string;
}) {
  const setup = copy.home.setup;
  const sales = myStoreCopy[locale];
  const assistant = notificationsCopy[locale];
  const methods = model.checkout.paymentMethods.map((method) => method === "cod" ? sales.cod : sales.wallet);
  const paymentDetail = model.checkout.pickupPaymentBlocked ? sales.pickupBlocked
    : methods.length ? new Intl.ListFormat(locale).format(methods) : sales.noPayment;
  const base = `/${locale}/app/stores/${storeId}`;
  const next = model.next;
  const nextTexts = stepTexts(copy, next.key, model.steps.botState);
  const botTexts = stepTexts(copy, "storefrontBot", model.steps.botState);

  const rows: {
    key: SetupStepKey;
    done: boolean;
    current: boolean;
    href: string;
    label: string;
    detail: string;
  }[] = [
    {
      key: "identity",
      done: model.steps.identityDone,
      current: next.key === "identity",
      href: `${base}/settings/storefront`,
      label: setup.identity.label,
      detail: setup.identity.detail,
    },
    {
      key: "catalog",
      done: model.steps.catalogDone,
      current: next.key === "catalog",
      href: model.steps.catalogHref,
      label: setup.catalog.label,
      detail: setup.catalog.detail,
    },
    {
      key: "storefrontBot",
      done: model.steps.botDone,
      current: next.key === "storefrontBot",
      href: `${base}/settings/telegram`,
      label: botTexts.label,
      detail: botTexts.detail,
    },
    {
      key: "preview",
      done: false,
      current: next.key === "preview",
      href: `${base}/preview`,
      label: setup.preview.label,
      detail: setup.preview.detail,
    },
  ];

  return (
    <div className="home-stack">
      <Link className="home-card home-card-next" href={next.href} aria-current="step">
        <span className="home-card-kicker">{setup.nextStepTitle}</span>
        <span className="home-card-title">{nextTexts.label}</span>
        <span className="home-card-detail">{nextTexts.detail}</span>
        {next.key === "storefrontBot" ? (
          <span className={`home-step-state home-step-bot-${model.steps.botState}`}>
            {setup.botState[model.steps.botState]}
          </span>
        ) : null}
        <span className="home-card-action">{nextTexts.action}</span>
      </Link>

      <section className="panel" aria-labelledby="home-setup-title">
        <h2 id="home-setup-title">{setup.stepsTitle}</h2>
        <ol className="home-step-list">
          {rows.filter((row) => !row.current).map((row) => (
            <li key={row.key}>
              <Link
                className={`home-step home-step-${row.done ? "done" : "pending"}`}
                href={row.href}
              >
                <span className="home-step-icon" aria-hidden="true">
                  <StepIcon state={row.done ? "done" : "pending"} />
                </span>
                <span className="home-step-main">
                  <span className="home-step-label">{row.label}</span>
                  <span className="home-step-detail">{row.detail}</span>
                  {row.key === "storefrontBot" ? (
                    <span className={`home-step-state home-step-bot-${model.steps.botState}`}>
                      {setup.botState[model.steps.botState]}
                    </span>
                  ) : row.done ? (
                    <span className="home-step-state">
                      {setup.done}
                    </span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
          <li>
            <Link className="home-step home-step-optional" href={`${base}/settings/telegram?return=merchant#notifications-title`}>
              <span className="home-step-icon" aria-hidden="true">
                <StepIcon state="pending" />
              </span>
              <span className="home-step-main">
                <span className="home-step-label">
                  {assistant.assistantLabel}{" "}
                  <span className="home-step-optional-badge">{setup.optional}</span>
                </span>
                <span className="home-step-detail">{setup.notificationBot.detail}</span>
                <span className="home-step-state">
                  {model.assistantState === "unconfigured"
                    ? assistant.connectionStates.unconfigured
                    : assistant.states[model.assistantState]}
                </span>
              </span>
            </Link>
          </li>
        </ol>
        <details className="merchant-field-group home-checkout-review" open={methods.length === 0}>
          <summary>{setup.checkoutReview}</summary>
          <ul className="settings-list">
            <li>
              <SettingsNavigationRow href={`${base}/settings/payments`}
                title={copy.settings.payments.title} description={paymentDetail} />
            </li>
            <li>
              <SettingsNavigationRow href={`${base}/settings/shipping`}
                title={copy.settings.shipping.title}
                description={shippingFulfillmentCopy[locale][model.checkout.fulfillment]} />
            </li>
          </ul>
        </details>
        {model.allRequiredDone ? (
          <p className="home-completion" role="status">
            {setup.allRequiredDone} {selfLaunch ? (locale === "ar" ? "يمكنك الآن تشغيل متجرك بنفسك." : "You can now launch your own store.") : setup.activationNote}
          </p>
        ) : null}
      </section>
    </div>
  );
}

export function AttentionSection({
  model,
  copy,
  locale,
  storeId,
}: {
  model: ActiveHome;
  copy: DashboardCopy;
  locale: "ar" | "en";
  storeId: string;
}) {
  const attention = copy.home.attention;
  const base = `/${locale}/app/stores/${storeId}`;

  if (!model.needsAttention) {
    const noOrders = model.ordersState === "none";
    return (
      <section className="panel home-state home-state-calm" aria-labelledby="home-calm-title">
        <span className="home-state-icon" aria-hidden="true">
          <CalmIcon />
        </span>
        <h2 id="home-calm-title">{attention.calmTitle}</h2>
        <p className="muted">{noOrders ? attention.emptyDetail : attention.calmDetail}</p>
        {!noOrders || model.canShareStorefront ? (
          <div className="top-actions home-empty-actions">
            {!noOrders ? (
              <Link className="button button-secondary" href={`${base}/orders`}>
                {attention.calmAction}
              </Link>
            ) : null}
            {model.canShareStorefront ? (
              <Link className="button button-secondary" href={`${base}/settings#storefront-sharing`}>
                {myStoreCopy[locale].shareStore}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  }

  // Transfer review is a subset of attention, so each card shows only its own count.
  const tasks = [
    { href: `${base}/orders?view=transfers`, count: model.attentionTransfersCount, ...attention.transfers },
    { href: `${base}/orders?view=attention`, count: model.attentionOrdersCount, ...attention.orders },
    { href: conversationInboxHref(locale, storeId, undefined, true), count: model.attentionConversationsCount, ...attention.conversations },
  ];
  return (
    <section className="panel home-attention" aria-labelledby="home-attention-title">
      <h2 id="home-attention-title">{attention.title}</h2>
      <ul className="home-attention-list">
        {tasks.map(({ href, count, action, detail }) => count !== null ? (
          <li key={href}>
            <Link className="home-attention-row" href={href}>
              <span className="home-attention-icon" aria-hidden="true"><AttentionIcon /></span>
              <span className="home-attention-label">{action}</span>
              <span className="home-card-count" dir="ltr" aria-label={`${count}`}>{count}</span>
              <span className="home-attention-detail">{detail}</span>
            </Link>
          </li>
        ) : null)}
      </ul>
    </section>
  );
}

export function HomeQuickActions({
  locale,
  storeId,
  copy,
  canAddProduct,
  showPreview,
  showHelp,
}: {
  locale: "ar" | "en";
  storeId: string;
  copy: DashboardCopy;
  canAddProduct: boolean;
  showPreview: boolean;
  showHelp: boolean;
}) {
  const base = `/${locale}/app/stores/${storeId}`;
  if (!canAddProduct && !showPreview && !showHelp) return null;
  return (
    <section className="home-quick-actions" aria-label={copy.home.quickActions.title}>
      <h2>{copy.home.quickActions.title}</h2>
      <div className="top-actions">
        {canAddProduct ? (
          <Link className="button" href={`${base}/products?new=1`}>{copy.home.quickActions.addProduct}</Link>
        ) : null}
        {showPreview ? (
          <Link className="button button-secondary" href={`${base}/preview`}>{copy.home.quickActions.preview}</Link>
        ) : null}
        {showHelp ? (
          <Link className="button button-secondary" href={`${base}/settings#section-help`}>{myStoreCopy[locale].help}</Link>
        ) : null}
      </div>
    </section>
  );
}
