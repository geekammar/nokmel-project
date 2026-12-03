import type { BuyerCatalogItem } from "../catalog";
import { CART_QUANTITY_MAX } from "../checkout";

export function decodeQuantityRequest(data: string) {
  const match = /^set:(\d{1,10}):(\d{1,10}):(\d{1,2})$/.exec(data);
  if (!match) return null;
  const revision = Number(match[1]);
  const priceMinor = Number(match[2]);
  const quantity = Number(match[3]);
  if (quantity < 1 || quantity > CART_QUANTITY_MAX) return null;
  return { revision, priceMinor, quantity };
}

export function renderQuantityWidget(
  product: BuyerCatalogItem,
  locale: "ar" | "en",
  revision: number,
  cartQuantity: number,
): string {
  const ar = locale === "ar";
  const escape = (value: string) => value.replace(/[&<>]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;",
  );
  return `<!doctype html>
<html lang="${locale}" dir="${ar ? "rtl" : "ltr"}">
<meta charset="utf-8">
<style>
body{font:16px system-ui,sans-serif;margin:0;padding:12px;color:var(--tg-theme-text-color,CanvasText);background:var(--tg-theme-bg-color,Canvas)}
h1{font-size:20px;margin:0 0 8px}p{margin:8px 0}.controls{display:flex;gap:8px;align-items:center}
button,input{font:inherit;min-height:44px;border:1px solid GrayText;border-radius:8px;padding:0 10px}
button{background:ButtonFace;color:ButtonText}input{width:64px;color:CanvasText;background:Canvas}
#save{width:100%;background:#236b39;color:white;margin-top:8px}#save:disabled{opacity:.65}
</style>
<h1>${escape(product.name)}</h1>
<p id="unit"></p>
<div class="controls">
<button id="minus" aria-label="${ar ? "تقليل الكمية" : "Decrease quantity"}">−</button>
<label>${ar ? "الكمية" : "Quantity"} <input id="quantity" type="number" min="1" max="${CART_QUANTITY_MAX}" value="${Math.max(1, cartQuantity)}"></label>
<button id="plus" aria-label="${ar ? "زيادة الكمية" : "Increase quantity"}">+</button>
</div>
<p id="total"></p>
<button id="save">${cartQuantity ? (ar ? "تحديث كمية السلة" : "Update cart quantity") : (ar ? "أضف للسلة" : "Add to cart")}</button>
<p id="status" role="status"></p>
<script>
const quantity = document.getElementById("quantity");
const save = document.getElementById("save");
const status = document.getElementById("status");
const format = new Intl.NumberFormat("${ar ? "ar-EG" : "en-EG"}", {style:"currency",currency:"EGP"});
const usable = () => Math.min(${CART_QUANTITY_MAX}, Math.max(1, Math.trunc(Number(quantity.value) || 1)));
function showTotal() {
  document.getElementById("total").textContent = "${ar ? "الإجمالي" : "Total"}: " + format.format(usable() * ${product.priceMinor} / 100);
}
document.getElementById("unit").textContent = "${ar ? "سعر القطعة" : "Unit price"}: " + format.format(${product.priceMinor} / 100);
document.getElementById("minus").onclick = () => { quantity.value = Math.max(1, usable() - 1); showTotal(); };
document.getElementById("plus").onclick = () => { quantity.value = Math.min(${CART_QUANTITY_MAX}, usable() + 1); showTotal(); };
quantity.oninput = showTotal;
save.onclick = async () => {
  save.disabled = true;
  status.textContent = "";
  try {
    const answer = await TelegramWidget.request("set:${revision}:${product.priceMinor}:" + usable());
    if (answer.result !== "ok") throw new Error();
    status.textContent = "${ar ? "تم تحديث السلة" : "Cart updated"}";
  } catch {
    status.textContent = "${ar ? "تعذر التأكيد. ارجع للمنتج لتحديث السعر أو التوفر." : "Could not confirm. Return to the product to check price and stock."}";
    save.disabled = false;
  }
};
showTotal();
</script>
</html>`;
}
