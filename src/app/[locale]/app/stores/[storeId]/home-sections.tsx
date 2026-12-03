import Link from "next/link";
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
  catalogNeedsCategory: boolean,
): { label: string; detail: string; action: string } {
  const setup = copy.home.setup;
  switch (key) {
    case "identity":
      return setup.identity;
    case "catalog":
      return catalogNeedsCategory
        ? {
            label: setup.catalog.label,
            detail: setup.catalog.detailNoCategory,
            action: setup.catalog.actionAddCategory,
          }
        : {
            label: setup.catalog.label,
            detail: setup.catalog.detailHasCategory,
            action: setup.catalog.actionAddProduct,
          };
    case "storefrontBot":
      return setup.storefrontBot;
    case "preview":
      return setup.preview;
  }
}

export function DraftSetupSection({
  model,
  copy,
  locale,
  storeId,
}: {
  model: DraftHome;
  copy: DashboardCopy;
  locale: "ar" | "en";
  storeId: string;
}) {
  const setup = copy.home.setup;
  const base = `/${locale}/app/stores/${storeId}`;
  const next = model.next;
  const nextTexts = next
    ? stepTexts(copy, next.key, model.steps.catalogNeedsCategory)
    : null;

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
      current: next?.key === "identity",
      href: `${base}/settings/storefront`,
      label: setup.identity.label,
      detail: setup.identity.detail,
    },
    {
      key: "catalog",
      done: model.steps.catalogDone,
      current: next?.key === "catalog",
      href: model.steps.catalogHref,
      label: setup.catalog.label,
      detail: model.steps.catalogNeedsCategory
        ? setup.catalog.detailNoCategory
        : setup.catalog.detailHasCategory,
    },
    {
      key: "storefrontBot",
      done: model.steps.botDone,
      current: next?.key === "storefrontBot",
      href: `${base}/settings/telegram`,
      label: setup.storefrontBot.label,
      detail: setup.storefrontBot.detail,
    },
    {
      key: "preview",
      done: false,
      current: next?.key === "preview",
      href: `${base}/preview`,
      label: setup.preview.label,
      detail: setup.preview.detail,
    },
  ];

  return (
    <div className="home-stack">
      {next && nextTexts ? (
        <Link className="home-card home-card-next" href={next.href}>
          <span className="home-card-kicker">{setup.nextStepTitle}</span>
          <span className="home-card-title">{nextTexts.label}</span>
          <span className="home-card-detail">{nextTexts.detail}</span>
          <span className="home-card-action" aria-hidden="true">
            {nextTexts.action}
          </span>
        </Link>
      ) : null}

      <section className="panel" aria-labelledby="home-setup-title">
        <h2 id="home-setup-title">{setup.stepsTitle}</h2>
        <ol className="home-step-list">
          {rows.map((row) => (
            <li key={row.key}>
              <Link
                className={`home-step home-step-${row.done ? "done" : row.current ? "current" : "pending"}`}
                href={row.href}
              >
                <span className="home-step-icon" aria-hidden="true">
                  <StepIcon state={row.done ? "done" : row.current ? "current" : "pending"} />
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
            <Link className="home-step home-step-optional" href={`${base}/settings/telegram`}>
              <span className="home-step-icon" aria-hidden="true">
                <StepIcon state="pending" />
              </span>
              <span className="home-step-main">
                <span className="home-step-label">
                  {setup.notificationBot.label}{" "}
                  <span className="home-step-optional-badge">{setup.optional}</span>
                </span>
                <span className="home-step-detail">{setup.notificationBot.detail}</span>
                <span className="home-step-state">
                  {model.notificationBotSet
                    ? setup.notificationBot.set
                    : setup.notificationBot.unset}
                </span>
              </span>
            </Link>
          </li>
        </ol>
        {model.allRequiredDone ? (
          <p className="home-completion" role="status">
            {setup.allRequiredDone} {setup.activationNote}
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

  if (model.ordersState === "none") {
    return (
      <section className="panel home-state home-empty" aria-labelledby="home-empty-title">
        <h2 id="home-empty-title">{attention.emptyTitle}</h2>
        <p className="muted">{attention.emptyDetail}</p>
        <div className="home-empty-actions">
          <Link className="button" href={`${base}/products`}>
            {attention.emptyPrimary}
          </Link>
        </div>
      </section>
    );
  }

  if (model.ordersState === "calm") {
    return (
      <section className="panel home-state home-state-calm" aria-labelledby="home-calm-title">
        <span className="home-state-icon" aria-hidden="true">
          <CalmIcon />
        </span>
        <h2 id="home-calm-title">{attention.calmTitle}</h2>
        <p className="muted">{attention.calmDetail}</p>
        <div className="home-empty-actions">
          <Link className="button button-secondary" href={`${base}/orders`}>
            {attention.calmAction}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="panel" aria-labelledby="home-attention-title">
      <h2 id="home-attention-title">{attention.title}</h2>
      <ul className="home-card-list">
        {model.attentionOrdersCount !== null ? (
          <li>
            <Link className="home-card" href={`${base}/orders?view=attention`}>
              <span className="home-card-icon" aria-hidden="true">
                <AttentionIcon />
              </span>
              <span className="home-card-main">
                <span className="home-card-title">{attention.orders.label}</span>
                <span className="home-card-detail">{attention.orders.detail}</span>
              </span>
              <span className="home-card-count" dir="ltr">
                {model.attentionOrdersCount}
              </span>
              <span className="home-card-action" aria-hidden="true">
                {attention.orders.action}
              </span>
            </Link>
          </li>
        ) : null}
        {model.attentionTransfersCount !== null ? (
          <li>
            <Link className="home-card" href={`${base}/orders?view=transfers`}>
              <span className="home-card-icon" aria-hidden="true">
                <AttentionIcon />
              </span>
              <span className="home-card-main">
                <span className="home-card-title">{attention.transfers.label}</span>
                <span className="home-card-detail">{attention.transfers.detail}</span>
              </span>
              <span className="home-card-count" dir="ltr">
                {model.attentionTransfersCount}
              </span>
              <span className="home-card-action" aria-hidden="true">
                {attention.transfers.action}
              </span>
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
