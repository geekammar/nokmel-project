# Delivery

| Phase | Status |
| --- | --- |
| P00 | Merged on main through PR #1. |
| P01 | Implemented on feat/p01-identity-invite-onboarding; owner review, CI and manual acceptance required. |
| P02 | Implemented on feat/p02-merchant-catalog-inventory, stacked on the P01 draft branch; owner review, CI and manual acceptance required. |
| P03 | Implemented on feat/p03-managed-store-bot-browse, stacked on the P02 draft branch; owner review, CI, approved Staging fixtures and manual acceptance required. |
| P04–P09 | Planned after P01–P03 review and merge. |

P00 base revision: a7eecbce5068dd707d6ac78b8f0fb3574114fe7d.
P01 base revision: 8247d41ae8b6502487af7349207e053d9006fbc1.
P02 base revision: 17e39729abc32d36c79344a5c217acf0923e7421 (P01 draft branch; main does not contain P01 yet).

P01 adds migration `drizzle/0000_special_puma.sql`, the `db:migrate` and `admin:bootstrap` commands, and the identity/invitation contract described in the architecture document. Migration application is local and CI-disposable only; no remote database was migrated.

P02 adds migration `drizzle/0001_tearful_puff_adder.sql` and the catalog, media, inventory and buyer-projection contract. The migration manifest is in `docs/migration-manifest-p02.md`. Migration application is local and CI-disposable only; no remote database was migrated. P02 is not self-approved; the P02 draft PR, CI results and manual acceptance must be reviewed before merge.

P03 adds migration `drizzle/0002_lazy_thunderbolt_ross.sql`, the provider-bound Telegram connection, exact-attempt linking, persistent webhook dedupe, store-scoped buyer identities and channel-owned browse rendering. Base revision: cf4ebb9d76708bd02ce8b32542c62d9b670210bd (P02 draft; main is 8247d41ae8b6502487af7349207e053d9006fbc1 and does not contain P01/P02). The migration manifest is in `docs/migration-manifest-p03.md`. Migration application is local and CI-disposable only; no remote database was migrated. Live linking is disabled by `TELEGRAM_LINKING_APPROVED`; no Staging bot was linked. P03 is not self-approved. Manual acceptance, approved Staging fixtures, CI results and the draft PR must be reviewed before merge.

Record the exact reviewed commit, checks, migration notes and acceptance evidence in each phase's PR. Keep real device acceptance independent of routine CI.
