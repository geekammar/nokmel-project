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
    { id: "product", done: catalog.items.length > 0, title: t("منتج ظاهر للعميل", "Product visible to buyers") },
    { id: "telegram", done: linked, title: t("ربط بوت المتجر", "Connect the store bot") },
    { id: "shipping", done: policy.delivery.zoneSelection !== "unavailable",
      title: policy.fulfillment.method === "pickup" ? t("الاستلام من المتجر", "Pickup") : t("التوصيل ومناطقه", "Delivery and areas") },
    { id: "payments", done: methods.length > 0,
      title: methods.length ? methods.map(method => method === "cod" ? t("الدفع عند الاستلام", "Cash on delivery") : t("محفظة", "Wallet")).join(" / ") : t("اختيار وسيلة دفع", "Choose payment") },
  ];
  const next = tasks.find(task => !task.done);
  const paused = model.kind === "active" && model.orderIntakePaused;
  const progress = `${tasks.filter(task => task.done).length}/${tasks.length}`;
  const title = t("دليل تجهيز المتجر", "Store launch guide");
  if (!step) {
    return (
      <div data-launch="resume">
        <MerchantLinkButton variant="secondary" href={guide}>
          {title} · <bdi>{progress}</bdi>{next ? " · " + next.title : ""}
        </MerchantLinkButton>
      </div>
    );
  }
  return (
    <section className="panel" data-launch="guide" style={{ display: "grid", gap: 12, overflowWrap: "anywhere" }}>
      <h1>{title} · <bdi>{progress}</bdi></h1>
      <p>{model.storeName}</p>
      {paused && <p data-launch="paused">{t("استقبال الطلبات متوقف. إكمال الخطوات لا يغيّر قرار الإيقاف.", "Orders are paused. Setup will not resume intake.")}</p>}
      {settings.automaticDeliveryDefault && <p>{t("راجع محتوى التسليم والدفع لكل منتج رقمي. هذه القائمة لا تتحقق من الشراء الرقمي.", "Check delivery content and payment for each digital product. This list does not verify digital checkout.")}</p>}
      {tasks.map(task => (
        <MerchantLinkButton key={task.id} data-launch-task={task.id} data-complete={String(task.done)}
          href={task.id === "product" && task.done ? base + "/products" : base + "?setup=" + task.id}
          variant={task === next ? "primary" : "secondary"}>
          {task.done ? t("✓ تم", "✓ Done") : task === next ? t("التالي", "Next") : t("راجع", "Review")} · {task.title}
        </MerchantLinkButton>
      ))}
      <p>{t("مساعد التاجر اختياري. عاين المتجر وتحقق من السعر والمخزون وتكلفة التوصيل قبل مشاركة الرابط.", "The assistant is optional. Preview prices, stock and delivery fees before sharing.")}</p>
      <MerchantLinkButton href={base + "/preview"} variant="secondary">{t("معاينة كعميل", "Preview as a buyer")}</MerchantLinkButton>
      <MerchantLinkButton href={base}>
        {model.kind === "draft" && model.allRequiredDone ? t("مراجعة التفعيل في الرئيسية", "Review activation on Home") : t("العودة للرئيسية", "Back home")}
      </MerchantLinkButton>
    </section>
  );
}
