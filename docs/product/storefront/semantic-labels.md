# Storefront semantic labels

Batch 01 lets a merchant replace a bounded set of buyer-facing storefront
labels without changing Telegram routing, callbacks, colors or commerce state.

## Contract

`src/shared/storefront-labels.ts` owns the registry, defaults and resolver.
Keys are stable product contracts; stored values are display text only.

| Key | Default Arabic | Default English | Used by |
| --- | --- | --- | --- |
| `browse` | كل المنتجات | All products | Home, results title |
| `categories` | الأقسام | Categories | Home, categories title |
| `search` | بحث | Search | Home, results title when customized |
| `offers` | العروض | Offers | Existing Offers entry and results title |
| `productDetails` | الوصف الكامل | Full description | Product detail entry |
| `cart` | السلة | Cart | Card status, counter, cart title, cart links, checkout navigation, cart summary, quantity widget/navigation |
| `addToCart` | أضف إلى السلة | Add to cart | Product entry and quantity widget |
| `orders` | طلباتي | My orders | Home, orders title, order links and receipts |
| `askSeller` | اسأل البائع | Ask seller | Product entry and conversation inquiry title |
| `checkoutStart` | إتمام الطلب | Continue to checkout | Start-checkout button on the cart only |

`checkoutStart` is not the final confirmation. Review, payment confirmation and
receipts remain Nokmel copy. No "newest products" key exists because no
independent section exists in this batch. Each stored value is limited to 40
UTF-16 units; Telegram buttons still apply the existing 40-unit truncation so
the callback remains valid even when an icon or counter is present.

The resolver applies the store value for the current language only when it is
non-blank, within the length limit and safe. Otherwise it falls back to the
Nokmel default for that language. Arabic and English overrides are independent.

## Storage and authorization

Migration `0022` adds `stores.storefront_label_overrides` as JSONB, default
`{}`, with shape/locale checks. The server accepts only `ar`/`en` and approved
keys, trims and collapses whitespace, stores only real overrides, and rejects
unknown keys, overlong text, invisible direction controls and clear misleading
financial/completion claims in `checkoutStart`. This is a guard for explicit
cases, not a semantic guarantee for arbitrary wording.

Writes use the existing store membership check and `settingsRevision` compare.
The editor saves with the same explicit settings form and operation key as the
rest of store setup.

## Protected behavior

Home, back, language, continue, edit, remove, cancel, confirm, quantity,
availability, payment facts, totals, statuses, errors and notices stay Nokmel
copy. Icons, colors, action IDs, callback payloads, routes, permissions and
sale rules are untouched. Contact us remains an external Telegram link.

Hiding optional entries still leaves All products and Cart visible. Optional
sections never own the checkout path.

## Rendering and preview

`resolveStorefrontLabels` feeds Classic, supported Smart surfaces (Rich product
and quantity widget), receipts and the conversation inquiry title. Telegram
messages remain plain text; Rich HTML and widget HTML escape custom labels.
The settings page renders a local draft preview for Home, Product and Cart in
both languages. The preview uses the same resolver and the form's current menu
order/visibility. It does not send to Telegram or update published settings
before Save.

## Staging release

Apply and verify migration `0022` on the approved Staging database before this
application revision receives traffic. Store settings and storefront reads
select the new column, while the Staging deploy workflow only ships application
code. Validate the target and ledger using the release policy before running
the migrator.
