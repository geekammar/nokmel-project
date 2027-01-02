import Link from "next/link";
import styles from "./launch-guide.module.css";
import { database } from "@/db/client";
import type { Principal } from "@/modules/identity";
import { matchStorefrontPreset } from "@/ui/merchant-v2/settings/storefront-presets";
import { getBuyerCatalog, listMerchantProducts } from "@/modules/catalog";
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
  const db = database();
  const { settings } = await getStoreSettings(db, principal, storeId);
  const preset = matchStorefrontPreset(settings.storefrontLabelOverrides);
  const courses = preset === "courses";
  const digital = courses || preset === "digital" || settings.automaticDeliveryDefault;
  const sequence = digital ? ["activity", "telegram", "product"] : ["activity", "telegram", "shipping", "payments", "product"];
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
  if (step && sequence.includes(step) && Object.hasOwn(panels, step)) {
    const index = sequence.indexOf(step);
    const nextStep = sequence[index + 1];
    const Panel = panels[step as keyof typeof panels];
    return (
      <div className="workspace" data-launch="step">
        <MerchantLinkButton href={guide} variant="secondary" compact>
          {step === "activity" ? t("متابعة دون تغيير", "Keep current setup") : t("العودة إلى خطوات التجهيز", "Back to launch guide")}
        </MerchantLinkButton>
        <p>{t("خطوة", "Step")} {index + 1} {t("من", "of")} {sequence.length}</p>
        <Link href={nextStep ? base + "?setup=" + nextStep : guide}>{t("تخطّ الآن", "Skip for now")}</Link>
        {step === "telegram" && <p>{t("اربط بوت المتجر أولًا. مساعدك اختياري للتنبيهات والمحادثات.", "Connect the store bot first. Your assistant is optional for notifications and conversations.")}</p>}
        <Panel {...props} />
        <MerchantLinkButton href={guide} variant="secondary">
          {t("حفظت التغييرات؟ راجع تقدّمك", "Saved changes? Review progress")}
        </MerchantLinkButton>
      </div>
    );
  }

  // Home has already authorized this principal and store. Never persist a second
  // progress flag that could outlive a disconnect, unpublish or policy change.
  const [catalog, channel, { policy }, drafts] = await Promise.all([
    digital
      ? listMerchantProducts(db, principal, storeId, { status: "published", digitalOnly: true, limit: 1 })
      : getBuyerCatalog(db, storeId, { locale, limit: 1 }),
    getTelegramChannelStatus(db, principal, storeId),
    loadCheckoutPolicy(db, storeId),
    digital ? listMerchantProducts(db, principal, storeId, { status: "draft", digitalOnly: true, limit: 1 }) : null,
  ]);
  const linked = channel.connection?.status === "active" && Boolean(channel.connection.buyerLink);
  const methods = policy.payments.availableMethods;
  const draftId = drafts?.items[0]?.id;
  const digitalTitle = catalog.items.length
    ? (courses ? t("الدورات", "Courses") : t("المحتوى الرقمي", "Digital content"))
    : draftId ? t("أكمل المسودة", "Finish your draft")
    : courses ? t("أضف دورتك الأولى", "Add your first course") : t("أضف منتجك الرقمي", "Add a digital product");
  const allTasks = [
    { id: "activity", done: identityComplete(settings), title: t("النشاط وبيانات المتجر", "Activity and store details") },
    { id: "product", done: catalog.items.length > 0, title: digital ? digitalTitle : catalog.items.length ? t("منتجات المتجر", "Store products") : t("أضف أول منتج وانشره", "Publish your first product") },
    { id: "telegram", done: linked, title: linked ? t("بوت المتجر", "Store bot") : t("اربط بوت المتجر", "Connect the store bot") },
    { id: "shipping", done: policy.delivery.zoneSelection !== "unavailable",
      title: policy.fulfillment.method === "pickup" ? t("الاستلام من المتجر", "Pickup") : t("التوصيل ومناطقه", "Delivery and areas") },
    { id: "payments", done: methods.length > 0,
      title: methods.length ? methods.map(method => method === "cod" ? t("الدفع عند الاستلام", "Cash on delivery") : t("محفظة", "Wallet")).join(" / ") : t("اختيار وسيلة دفع", "Choose payment") },
  ];
  const tasks = sequence.map(id => allTasks.find(task => task.id === id)!);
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
                href={task.id !== "product" ? base + "?setup=" + task.id : task.done ? base + "/products"
                  : draftId ? base + "/products/" + draftId + "?guided=launch" : base + "?setup=product"}>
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
        {digital && <p>{t("يمكنك إعداد المحتوى ونشره في لوحة التحكم. العرض والشراء الرقمي غير متاحين للعملاء حاليًا.", "Prepare and publish content in your dashboard. Digital listings and checkout are not available to buyers yet.")}</p>}
        {model.kind === "draft" && !model.allRequiredDone && (
          <Link className={styles.preview} href={base + "/preview"}>{t("معاينة المتجر كعميل", "Preview as a buyer")}</Link>
        )}
      </div>
    </details>
  );
}
