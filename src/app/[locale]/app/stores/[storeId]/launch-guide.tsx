import Link from "next/link";
import styles from "./launch-guide.module.css";
import { database } from "@/db/client";
import type { Principal } from "@/modules/identity";
import { getBuyerCatalog } from "@/modules/catalog";
import { getTelegramChannelStatus } from "@/modules/channels";
import { loadCheckoutPolicy } from "@/modules/checkout";
import { getStoreSettings } from "@/modules/stores";
import { MerchantLinkButton } from "@/ui/merchant-v2";
import Profile from "./settings/storefront/page";
import Telegram from "./settings/telegram/page";
import Payments from "./settings/payments/page";
import Shipping from "./settings/shipping/page";
import Products from "./products/page";
import { identityComplete, type HomeViewModel } from "./home-view-model";

type Props = {
  locale: "ar" | "en";
  storeId: string;
  principal: Principal;
  model: HomeViewModel;
  step?: string;
};

export async function LaunchGuide({ locale, storeId, principal, model, step }: Props) {
  if (!model.canWrite || model.kind === "suspended") return null;
  const t = (ar: string, en: string) => locale === "ar" ? ar : en;
  const base = `/${locale}/app/stores/${storeId}`;
  const guide = base + "?setup=guide";
  const props = {
    params: Promise.resolve({ locale, storeId }),
    searchParams: Promise.resolve({ guided: "launch", new: "1" }),
  };
  const panels = {
    activity: Profile,
    product: Products,
    telegram: Telegram,
    shipping: Shipping,
    payments: Payments,
  };
  if (step && Object.hasOwn(panels, step)) {
    const Panel = panels[step as keyof typeof panels];
    return (
      <div className="workspace" data-launch="step">
        <MerchantLinkButton href={guide} variant="secondary" compact>
          {step === "activity" ? t("متابعة دون تغيير", "Keep current setup") : t("العودة إلى خطوات التجهيز", "Back to launch guide")}
        </MerchantLinkButton>
        <Panel {...props} />
        <MerchantLinkButton href={guide} variant="secondary">
          {t("مراجعة تقدّمي", "Review progress")}
        </MerchantLinkButton>
      </div>
    );
  }

  // Home has already authorized this principal and store. Never persist a second
  // progress flag that could outlive a disconnect, unpublish or policy change.
  const db = database();
  const [{ settings }, catalog, channel, { policy }] = await Promise.all([
    getStoreSettings(db, principal, storeId),
    getBuyerCatalog(db, storeId, { locale, limit: 1 }),
    getTelegramChannelStatus(db, principal, storeId),
    loadCheckoutPolicy(db, storeId),
  ]);
  const linked = channel.connection?.status === "active" && Boolean(channel.connection.buyerLink);
  const methods = policy.payments.availableMethods;
  const tasks = [
    { id: "activity", done: identityComplete(settings), title: t("النشاط وبيانات المتجر", "Activity and store details") },
    { id: "product", done: catalog.items.length > 0, title: catalog.items.length ? t("منتجات المتجر", "Store products") : t("أضف أول منتج وانشره", "Publish your first product") },
    { id: "telegram", done: linked, title: linked ? t("بوت المتجر", "Store bot") : t("اربط بوت المتجر", "Connect the store bot") },
    { id: "shipping", done: policy.delivery.zoneSelection !== "unavailable",
      title: policy.fulfillment.method === "pickup" ? t("الاستلام من المتجر", "Pickup") : t("التوصيل ومناطقه", "Delivery and areas") },
    { id: "payments", done: methods.length > 0,
      title: methods.length ? methods.map(method => method === "cod" ? t("الدفع عند الاستلام", "Cash on delivery") : t("محفظة", "Wallet")).join(" / ") : t("اختيار وسيلة دفع", "Choose payment") },
  ];
  const next = tasks.find(task => !task.done);
  const paused = model.kind === "active" && model.orderIntakePaused;
  const count = tasks.filter(task => task.done).length;
  const expanded = step === "guide" || Boolean(next && model.kind === "active" &&
    !paused && !model.needsAttention && model.ordersState === "none");
  const title = t("تجهيز متجرك", "Store setup");
  return (
    <details className={styles.guide} data-launch="resume" open={expanded}>
      <summary className={styles.header}>
        <strong>{title}</strong>
        <span className={styles.count}>{t(`${count} من ${tasks.length}`, `${count} of ${tasks.length}`)}</span>
        <span aria-hidden="true" className={styles.toggle} />
        <span className={styles.track} aria-hidden="true">
          <span style={{ inlineSize: (100 * count / tasks.length) + "%" }} />
        </span>
        <span className={styles.hint}>
          {next ? t("التالي · ", "Next · ") + next.title : t("اكتملت خطوات التجهيز", "Setup steps complete")}
        </span>
      </summary>
      <div className={styles.body}>
        {paused && <p data-launch="paused">{t("إكمال الخطوات لا يغيّر إيقاف الطلبات.", "Completing setup will not resume orders.")}</p>}
        <ol className={styles.list}>
          {tasks.map((task, index) => (
            <li key={task.id}>
              <Link className={styles.row} data-launch-task={task.id}
                data-complete={String(task.done)} aria-current={task === next ? "step" : undefined}
                href={task.id === "product" && task.done ? base + "/products" : base + "?setup=" + task.id}>
                <span className={styles.marker} aria-hidden="true">{task.done ? "✓" : index + 1}</span>
                <span>
                  {task === next && <small>{t("الخطوة التالية", "Next step")}</small>}
                  {task.title}
                </span>
                {task.done ? <small>{t("تم", "Done")}</small> : <span className={styles.arrow} aria-hidden="true" />}
              </Link>
            </li>
          ))}
        </ol>
        {settings.automaticDeliveryDefault && <p>{t("راجع محتوى التسليم والدفع لكل منتج رقمي.", "Check delivery content and payment for each digital product.")}</p>}
        {model.kind === "draft" && !model.allRequiredDone && (
          <Link className={styles.preview} href={base + "/preview"}>{t("معاينة المتجر كعميل", "Preview as a buyer")}</Link>
        )}
      </div>
    </details>
  );
}
