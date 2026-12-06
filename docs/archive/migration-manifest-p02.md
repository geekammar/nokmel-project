# P02 migration manifest

| Item | Value |
| --- | --- |
| Phase | P02 merchant setup, catalog, media and inventory |
| Previous ledger | `drizzle/0000_special_puma.sql` |
| New migration | `drizzle/0001_tearful_puff_adder.sql` |
| SHA-256 | `7472789f8cb99bd587ad4a40d075dc3e4008fdcc6b83d42986615da4c7932c26` |
| Applied locally / CI | Disposable PostgreSQL 18 only |
| Applied remotely | No |

## Objects introduced

- Enums: `store_locale`, `store_currency`, `product_status`, `media_kind`, `media_visibility`.
- Store presentation columns: `name_ar`, `name_en`, `greeting_ar`, `greeting_en`, `support_phone`, `default_locale`, `currency`, `cover_media_id`, `settings_revision`.
- Tables: `store_shipping_zones`, `categories`, `products`, `product_skus`, `inventory`, `media_assets`, `media_blobs`.
- Tenant-scoped uniqueness: category and product slug per store, SKU code per store, one default SKU per product, one product image per product, one store-owned media row per `(store_id, id)` reference.
- Composite foreign keys: product/category, SKU/product, inventory/SKU, media/product and blob/media all include `store_id`.
- Checks: non-negative fees, revisions, prices and on-hand stock; default SKU flag; positive media byte size.
- Backfill: existing `stores.name` copies into `name_ar` and `name_en` when both are empty.

## Locking and ordering

The migration creates empty commerce tables, so table creation is short. Adding the store columns uses constant defaults and a bounded backfill. The migration runs before the application starts and is never executed by the runtime. There are no drops, renames or type changes to P01 columns.

## Rollback

The workflow is forward-only. A manual reversal would drop the P02 tables and store columns and would lose P02 data. It must not be applied to a shared database without an explicit recovery plan from the owner/reviewer.

## Application status

No remote database was migrated. The migration was exercised through `pnpm test:db` on disposable loopback PostgreSQL and through the CI Postgres job.
