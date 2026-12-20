import { displayAuthoredText } from "@/shared/product-name-snapshot";
import type { BuyerCatalogItem } from "../catalog";
import { CART_QUANTITY_MAX } from "../checkout";
import { resolveStorefrontLabels, storefrontLabelOr, type ResolvedStorefrontLabels } from "@/shared/storefront-labels";
import { channelBotCopy, channelPriceNumber, formatProductPrice } from "./copy";

export function decodeQuantityRequest(data: string) {
  const match = /^set:(\d{1,10}):(\d{1,10}):(\d{1,2})$/.exec(data);
  if (!match) return null;
  const revision = Number(match[1]);
  const priceMinor = Number(match[2]);
  const quantity = Number(match[3]);
  if (quantity < 1 || quantity > CART_QUANTITY_MAX) return null;
  return { revision, priceMinor, quantity };
}

export function quantityWidgetCaption(
  product: BuyerCatalogItem,
  locale: "ar" | "en",
): string {
  return `${displayAuthoredText(product.name, product.nameLocale, locale)} — ${formatProductPrice(product.priceMinor, locale)}`;
}

export function renderQuantityWidget(
  product: BuyerCatalogItem,
  locale: "ar" | "en",
  revision: number,
  cartQuantity: number,
  labels: ResolvedStorefrontLabels = resolveStorefrontLabels(undefined, locale),
  maxQuantity: number = CART_QUANTITY_MAX,
): string {
  const ar = locale === "ar";
  const copy = channelBotCopy[locale];
  const limit = Math.min(CART_QUANTITY_MAX, Math.max(1, maxQuantity));
  const initialQuantity = Math.min(limit, Math.max(1, cartQuantity));
  const escape = (value: string) => value.replace(/[&<>"]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;",
  );
  const lowerFirst = (value: string) => {
    const [first = "", ...rest] = Array.from(value);
    return first.toLocaleLowerCase("en") + rest.join("");
  };
  const saveLabel = cartQuantity
    ? ar ? `تحديث كمية ${labels.cart}` : `Update ${lowerFirst(labels.cart)} quantity`
    : storefrontLabelOr(labels, locale, "addToCart", ar ? "أضف للسلة" : "Add to cart");
  return `<!doctype html>
<html lang="${locale}" dir="${ar ? "rtl" : "ltr"}">
<meta charset="utf-8">
<style>
body{font:16px system-ui,sans-serif;margin:0;padding:12px;color:var(--tg-theme-text-color,CanvasText);background:transparent}
h1{font-size:20px;margin:0 0 8px}p{margin:8px 0}
.controls{display:flex;gap:8px;align-items:center;justify-content:center}
.controls button{min-width:44px;min-height:44px;font:inherit;padding:0 12px;border:1px solid var(--tg-theme-section-separator-color,GrayText);border-radius:8px;background:var(--tg-theme-secondary-bg-color,ButtonFace);color:var(--tg-theme-text-color,ButtonText)}
#quantity{min-width:44px;text-align:center;font-weight:600;font-variant-numeric:tabular-nums}
#save{width:100%;min-height:44px;margin-top:8px;font:inherit;border:0;border-radius:8px;background:var(--tg-theme-button-color,ButtonFace);color:var(--tg-theme-button-text-color,ButtonText)}
#save:disabled{opacity:.65}
#status{min-height:1.5em}
</style>
<h1>${escape(displayAuthoredText(product.name, product.nameLocale, locale))}</h1>
<p id="unit">${ar ? "سعر القطعة" : "Unit price"}: ${formatProductPrice(product.priceMinor, locale)}</p>
<div class="controls" role="group" aria-label="${ar ? "اختيار الكمية" : "Choose quantity"}">
<button id="minus" type="button" aria-label="${ar ? "تقليل الكمية" : "Decrease quantity"}">−</button>
<span id="quantity" aria-live="polite">${initialQuantity}</span>
<button id="plus" type="button" aria-label="${ar ? "زيادة الكمية" : "Increase quantity"}">+</button>
</div>
<p id="total">${ar ? "الإجمالي" : "Total"}: <bdi dir="ltr" id="total-amount"></bdi></p>
<button id="save" type="button">${escape(saveLabel)}</button>
<p id="status" role="status"></p>
<script>
var quantity = ${initialQuantity};
var quantityView = document.getElementById("quantity");
var save = document.getElementById("save");
var status = document.getElementById("status");
var totalAmount = document.getElementById("total-amount");
var priceNumber = new Intl.NumberFormat(${JSON.stringify(channelPriceNumber.locale)}, ${JSON.stringify(channelPriceNumber.options)});
function showTotal() {
  totalAmount.textContent = priceNumber.format(quantity * ${product.priceMinor} / ${channelPriceNumber.minorPerMajor}) + " ${copy.currency}";
}
function setQuantity(next) {
  quantity = Math.min(${limit}, Math.max(1, Math.trunc(Number(next) || 1)));
  quantityView.textContent = String(quantity);
  showTotal();
}
document.getElementById("minus").onclick = function () { setQuantity(quantity - 1); };
document.getElementById("plus").onclick = function () { setQuantity(quantity + 1); };
save.onclick = async function () {
  save.disabled = true;
  status.textContent = "";
  try {
    var answer = await TelegramWidget.request("set:${revision}:${product.priceMinor}:" + quantity);
    if (answer.result !== "ok") throw new Error("stale");
    status.textContent = "${ar ? "تم تحديث السلة" : "Cart updated"}";
  } catch {
    status.textContent = "${ar ? "تغيّر السعر أو التوفر. راجع بطاقة المنتج المحدثة." : "Price or stock changed. Review the updated product card."}";
    save.disabled = false;
  }
};
showTotal();
</script>
</html>`;
}
