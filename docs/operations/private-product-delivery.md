# Digital product delivery — private content foundation (draft)

**Decision:** product-level fulfillment mode, standard or digital; no environment
feature flag, Founder opt-in or per-store approval. Choosing Courses or Digital products in the existing storefront preset sets the persisted default for new products (merchant can override it). Existing products are never converted. A store can also change that default explicitly. A digital product requires a message; HTTPS link and one PDF are
independently optional. Existing content is retained when returning to standard
fulfillment. The merchant editor uses the user's own locale.

## Security and compatibility

- Private content is a tenant-scoped table, not public media. No file bytes or
  message/link are included in buyer/catalog/cart APIs or general product DTOs.
- Only authenticated merchant writers can read settings; writes use session CSRF,
  same-origin check, locked access and revision checking. The API bounds input.
- Recognized PDF signature, canonical Base64, safe filename, max 2 MiB/file and
  10 MiB/store; concurrent quota checks are serialized. Files are untrusted;
  never inline-render or execute them. Signature validation is not malware scanning.
- Digital products are excluded from public catalog/detail and rejected by cart,
  quote and locked confirmation until compatible digital payment is integrated.
  Existing physical and pickup commerce is unchanged; no fake payment status.
- This PR also snapshots content on order creation and releases the immutable
  entitlement exactly once after verified payment. It creates one durable
  notification intent per released order line. The storefront Telegram
  adapter checks the paid buyer and sends the message with an optional HTTPS
  button and PDF attachment in one provider call. The existing dispatcher
  retries definite retryable failures; ambiguous sends remain unknown to
  avoid duplicates. The queue contains only the snapshot ID, not private
  delivery content. Live buyer acceptance must be verified before release.
  The current payment model is COD/manual wallet.
  Selling digital goods inside Telegram requires Stars; see
  https://core.telegram.org/bots/payments-stars. Do not bypass this with manual
  wallet checkout, external payment links or a fake paid event.

## Next slice (before release)

Implement supported digital payment and a no-shipping checkout, and extend the verified-status contract. The existing adapter then consumes the released entitlement; no new transport is needed. Link and file remain optional; message is mandatory.
No course-platform integration. Test duplicate payment events, refunds,
cross-tenant/buyer access, file limits, failed transport, stale carts/quotes,
mixed carts, and existing physical checkout. The store default applies only to newly created products.

## Migration (not authorized by this PR)

0044 is additive; do not edit historical migrations. Rebase and renumber if
parallel changes have taken the same index. Existing records default to standard.
Follow the approved release-policy and apply on Staging before Production.
Before any grant, verify the actual runtime identity and approved database,
the exact migration ledger/hash and role membership. Keep the historical
fresh-only bootstrap pinned to 0000..0043. CI exercises that exact bootstrap,
then migrates forward through 0044 and exercises the narrow incremental ACL.
**Never rerun the fresh-only bootstrap on an existing database**.

For an existing approved target, after applying 0044 and verifying the exact
release artifact, run `scripts/digital-delivery-runtime-grants.sql` as the
verified migrator in a single explicit transaction. Set transaction-local
`nokmel.release_database`, `nokmel.release_migrator`,
`nokmel.release_runtime`, and `nokmel.release_migration_hash` from the
independently approved target identities and SHA-256 of the reviewed 0044
migration file. Connect only to the separately verified target. No target
identity, secret or production connection string belongs in this script.
The SQL checks identity, exact ledger, migration hash, baseline runtime
restrictions and rejects elevated delivery grants. It is not an automatic
production release or migration runner.

Incremental grants needed on existing environments (use only the separately
verified environment runtime role):

- SELECT and INSERT on public.product_delivery_content;
- UPDATE (message, url, file_name, file_bytes, revision, updated_at) on that table;
- UPDATE (automatic_delivery) on public.products;
- UPDATE (automatic_delivery_default) on public.stores;
- SELECT and INSERT on public.order_delivery_snapshots;
- UPDATE (released_at) on public.order_delivery_snapshots.

No DELETE, grant option, default/blanket permissions, or cross-environment grants.
Verify effective permissions before deploying the application. No live credentials,
database migration, deployment or VPS work were performed by this PR.
