# Merchant dashboard foundation

This document records the WP-A shell and shared UI contracts. Store page access stays server authorized through `getStoreSettings` and the existing merchant modules. The client shell only reflects the current route and user preferences.

## Navigation and routes

The primary destinations are Home (`/{locale}/app/stores/{storeId}`), Orders (`/orders`), Products (`/products`), and My Store (`/settings`). The conversation destination is rendered only when `conversationsEnabled(storeId)` allows the store. Its inbox count comes from the existing scoped `listInbox` projection and is omitted when zero or unavailable by feature gate. A query or browser-history navigation does not change store scope.

`StoreNav` reads the active pathname, marks exactly one route with `aria-current="page"`, and preserves Next `Link` history behavior. The existing `RouteFocus` and skip link remain in the server layout. On phones the navigation is fixed to the safe-area bottom edge and the main region reserves measured clearance; at 48rem it becomes a sticky side rail. Focused content is scrolled above the fixed phone navigation.

The store switcher is rendered from `listStoresForMerchant`, which includes only active memberships for the signed-in principal. Each destination is a normal localized link; the destination route performs its usual server authorization again. The account menu keeps locale switching, appearance, sign out, and Founder Console access under their existing boundaries.

## Adaptive home data

`loadHomeViewModel` remains a route-local presentation adapter over existing authorized reads:

- `draft`: first incomplete identity, published catalog, and Store Bot setup step, followed by preview; the notification bot remains explicitly optional.
- `active`: order attention, transfer evidence review, and enabled conversation inbox tasks are shown only when their server counts are positive. Quiet stores distinguish no order history from handled history.
- `suspended`: read-only state is shown without operational task claims.

Connection wording stays tied to the existing Telegram connection and buyer-link projection. Conversations visibility uses the existing server feature gate. No client readiness, authorization, or business-state cache is introduced.

## Shared UI API

These are presentation-only server components. Callers provide localized strings, route destinations, and already-authorized state.

### `PageHeading`

```tsx
<PageHeading
  title={copy.title}
  description={copy.description}
  status={<span className="badge badge-active">{copy.status}</span>}
  actions={<Link className="button" href={nextHref}>{copy.next}</Link>}
/>
```

Props: `title: ReactNode`; optional `description`, `status`, `actions`, and `className`. It renders the page's single `h1`; status and actions are optional. Put direction-sensitive merchant/store names in `<bdi>` or use `dir="auto"`. Layout uses flex/grid wrapping and logical properties, so Arabic RTL and English LTR share the same API.

### `SettingsNavigationRow`

```tsx
<SettingsNavigationRow href={href} title={copy.title} description={copy.summary} />
```

Props: `href: string`, `title: ReactNode`, optional `description: ReactNode`. The whole row is a keyboard-accessible Next link with a 44px minimum target and theme-aware focus/hover states. Use for navigation only, not mutation or disclosure.

### Existing primitives to reuse

| Component | Responsibility and states | Accessibility and direction |
|---|---|---|
| `StateMessage` | Short success, warning, error, or info feedback | Error uses `role="alert"`; other states use `role="status"`; icon supplements text |
| `FieldError` | Field-associated validation message | Connect using the field's `aria-describedby`; field owns `aria-invalid` |
| `PageHeader` | Brand, account actions, locale and sign out on non-store pages | Uses native links/details, locale-aware copy |
| `StoreHeader` | Store identity/status, store switching and secondary account controls | Store names are bidi isolated; native details/summary controls |
| `RouteFocus` + skip link | Move focus to main content after route navigation | Keep one per merchant layout; main target is `#store-main` |
| Native `details/summary` | Progressive disclosure for optional/advanced settings | Keyboard and touch operable; retain a 44px summary target |

## Theme and layout tokens

Shared CSS consumes the existing `src/ui/theme.css` roles: `--page`, `--surface`, `--surface-subtle`, `--surface-selected`, `--text`, `--muted`, `--border`, `--border-control`, `--action`, `--on-action`, `--focus`, and semantic `--success`, `--warning`, `--error`, and `--info` pairs. Add component styles in the existing shared theme or the owning shell stylesheet. Do not create per-feature light/dark token copies.

All shell spacing and alignment use logical block/inline properties where direction matters. Mobile navigation includes `env(safe-area-inset-bottom)`, and the main region reserves its measured height. Keep controls at least 44px high and ensure open menus remain scrollable within the visible viewport.

## Examples and ownership

- Home uses `PageHeading` and the existing theme status styles for route-level status.
- The My Store index uses `SettingsNavigationRow` for its established settings destinations.
- WP-B/C/D may consume these UI-only components. They must keep authorization, payment, pricing, and readiness decisions in their current server modules.
- Keep feature-specific forms, status mapping, and persistence outside these primitives.
