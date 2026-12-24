# Merchant mobile-first presentation (UI-POLISH-01)

Reference: merchant dashboard master UX spec v1.1 (2026-12-23).
This change preserves the published brand palette, type families, store
authorization, checkout and inventory contracts, all mutation/revision guards,
and Telegram release controls. It makes no schema, API, environment or data changes.

- One-row merchant shell, at least 44px for all header controls. The approved
  mark stays visible; compact switcher has its original accessible name and
  current store name is displayed separately. Full store names remain in the
  chooser. The bottom navigation stays visible and localized.
- Consistent spacing and heading roles within the merchant workspace alone.
  Direct merchant checkbox labels are horizontal touch targets, while the
  shared wrapper with a nested label and hint retains its grid layout.
  Existing design tokens remain the source of color. Operational intake warning
  is a semantic notice; menus have depth and disclosures have visible chevrons.
- Category, inline category creation and availability are visible in product
  authoring without opening advanced fields. Archive stays separate from
  contextual save/publish actions. No mutation paths or allowed actions change.
- Long product, storefront and shipping forms expose the existing actions above
  the bottom nav on phones. The sticky layout yields when form fields are focused
  or viewport height is limited; no duplicate submit controls. Quick product
  creation is an exception: actions remain in document flow to avoid covering
  the required price on compact real phones (MUX-02, Android 360 × 640).
- Device appearance is reconciled at the merchant layout on locale navigation,
  not only on full document load (MUX-01). The preference remains local and
  styling remains scoped to the merchant workspace.
- Shipping keeps one existing settings transaction and the existing independent
  zone operations. The other-area policy exposes its selected value in a
  disclosure; validation opens a hidden invalid field. Existing groups display
  persisted name, fee and enabled status first, with editable rows on demand.
  Ambiguous saves open their own editor; unsaved or review states stay visible.
- My Store uses directly reachable grouped rows rather than repeated jump buttons.
  Conversation diagnostics are expandable; urgent/read-only notices, inbox,
  and settings links are unchanged.

## Acceptance
Exercise 320–430px plus 768 and desktop widths, AR/EN, light/dark, keyboard and
safe area. Confirm no horizontal overflow, target size, one-row shell and
reachable actions. Verify shipping selection/fees/recovery and product
create/edit/archive/recovery via existing isolated fixture tests, and check
conversation diagnostics are still reachable. CI and Staging field acceptance
are independent; synthetic browser results cannot establish Android PWA,
Telegram or real merchant acceptance. No production release is authorized by
this document.
