# Tier 0 — task router

Choose one row, open only its card, expand to named dependencies when touched. Paths verified against main `50dbcca3662429ed8f9b21251a3dde3a72228cae` on 2026-12-30. Cards are navigation aids, not new implementation authorization.

| Area | Card | Dependencies only if affected |
|---|---|---|
| Merchant shell, home, navigation, guided setup | [merchant-ui](modules/merchant-ui.md) | [auth](modules/auth.md), [pwa](modules/pwa.md), [store-customization](modules/store-customization.md) |
| Products, categories, gallery, media | [catalog](modules/catalog.md) | [store-customization](modules/store-customization.md), [orders](modules/orders.md), [storefront](modules/storefront.md) |
| Orders, checkout, inventory | [orders](modules/orders.md) | [catalog](modules/catalog.md), [payments-shipping](modules/payments-shipping.md), [storefront](modules/storefront.md), [auth](modules/auth.md) |
| Wallet, COD, manual payments, shipping | [payments-shipping](modules/payments-shipping.md) | [orders](modules/orders.md), [store-customization](modules/store-customization.md) |
| Store settings, identity, preview, menu and text presets | [store-customization](modules/store-customization.md) | [storefront](modules/storefront.md), [merchant-ui](modules/merchant-ui.md), [catalog](modules/catalog.md) |
| Buyer Telegram shopping, Classic/Smart, cart, recovery | [storefront](modules/storefront.md) | [orders](modules/orders.md), [catalog](modules/catalog.md), [conversations](modules/conversations.md), [store-customization](modules/store-customization.md), [telegram-linking](modules/telegram-linking.md) |
| Managed Store Bot identity/linking, provider ingress | [telegram-linking](modules/telegram-linking.md) | [auth](modules/auth.md), [assistant](modules/assistant.md), [storefront](modules/storefront.md), [infra](modules/infra.md) |
| Merchant Assistant and notification delivery/recovery | [assistant](modules/assistant.md) | [telegram-linking](modules/telegram-linking.md), [conversations](modules/conversations.md), [orders](modules/orders.md), [infra](modules/infra.md) |
| Two-way human buyer/merchant conversations | [conversations](modules/conversations.md) | [storefront](modules/storefront.md), [assistant](modules/assistant.md), [auth](modules/auth.md) |
| Identity, invitations, session and roles | [auth](modules/auth.md) | [founder](modules/founder.md), [pwa](modules/pwa.md), [telegram-linking](modules/telegram-linking.md) |
| Founder console, merchant discovery and administrative controls | [founder](modules/founder.md) | [auth](modules/auth.md), [orders](modules/orders.md), [infra](modules/infra.md) |
| Installed Merchant PWA, offline/session/recovery | [pwa](modules/pwa.md) | [auth](modules/auth.md), [merchant-ui](modules/merchant-ui.md) |
| Deployment, database, CI, operational runbooks | [infra](modules/infra.md) | [auth](modules/auth.md), [founder](modules/founder.md), [telegram-linking](modules/telegram-linking.md) |
| Meta Messenger research / future channel | [messenger](modules/messenger.md) | [storefront](modules/storefront.md), [conversations](modules/conversations.md), [assistant](modules/assistant.md), [auth](modules/auth.md) |

Cross-cutting authorization, tenant/DB, release and migrations: read corresponding Tier 1 decision plus auth/infra cards. UI-only changes still need browser/RTL/contrast/recovery checks. For cross-module work, record the explicit edges and affected tests; do not scan other cards by default.
