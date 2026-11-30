# Delivery

| Phase | Status |
| --- | --- |
| P00 | Merged on main through PR #1. |
| P01 | Merged on main through PR #2. |
| P02 | Merged on main through PR #3. |
| P03 | Implemented on feat/p03-managed-store-bot-browse; draft PR #4 is open against main. Owner review, CI, approved Staging fixtures and manual acceptance required. |
| P04 | Implemented on feat/p04-transactional-cod-checkout, stacked on the P03 draft branch; owner review, CI, approved Staging fixtures, manual acceptance and a post-P03 merge decision required. |
| P05 | Implemented on feat/p05-merchant-order-operations, stacked on the P04 draft branch; owner review, CI, approved Staging fixtures, manual acceptance and the P03/P04/P05 merge-order decision are required. |
| P06 | Implemented on feat/p06-vodafone-cash, stacked on the P05 draft head; owner review, CI, approved Staging fixtures, manual acceptance and the P03–P06 merge-order decision are required. |
| P07 | Implemented on feat/p07-notification-bot-delivery, stacked on the updated P06 draft head; blocked from merge by the updated P07-onward dependency gate, owner review, CI, Vercel scheduler approval, an approved Staging notification bot and live merchant Telegram acceptance. |
| P08 Telegram storefront | Implemented in draft PR #9 on the P07 branch. Verify each renderer in isolated Staging with a real Telegram bot and retain the Native acceptance path. |
| P08 merchant PWA and P09 rehearsal | Remaining OpenCode work after dependency review. |

P00 base revision: a7eecbce5068dd707d6ac78b8f0fb3574114fe7d.
P01 base revision: 8247d41ae8b6502487af7349207e053d9006fbc1.
P02 base revision: 17e39729abc32d36c79344a5c217acf0923e7421.
P03 base revision: b7179de2e63a5b61162fe692a68a3a866f1ed099 (reviewed main after P01/P02 merged).
P04 base revision: 7be5fad25fed3a318184d65d927520561e7ad5bb (P03 draft branch; its own base is reviewed main b7179de2e63a5b61162fe692a68a3a866f1ed099).
P05 base revision: e30912f25209add5a93ad3e3a32c586337572e8c (P04 draft head; its own bases are P03 7be5fad25fed3a318184d65d927520561e7ad5bb and reviewed main b7179de2e63a5b61162fe692a68a3a866f1ed099).
P06 base revision: 52bb48976265ad24bc4e861872b30c2202525237 (P05 draft head; its own bases are P04 e30912f25209add5a93ad3e3a32c586337572e8c, P03 7be5fad25fed3a318184d65d927520561e7ad5bb and reviewed main b7179de2e63a5b61162fe692a68a3a866f1ed099).
P07 base revision: 2f65fbd6527aa352ac0677c71af09bbcf6301b2f (updated P06 draft head after the receipt-recovery and deadline fixes; the migration was generated from the earlier P06 head 71c5f2d257cf5f281c5e044e8a1999a4a649ae92 and then merged forward). P07 ancestry includes P05 52bb48976265ad24bc4e861872b30c2202525237, P04 e30912f25209add5a93ad3e3a32c586337572e8c, P03 7be5fad25fed3a318184d65d927520561e7ad5bb and reviewed main b7179de2e63a5b61162fe692a68a3a866f1ed099.

P01 adds migration `drizzle/0000_special_puma.sql`, the `db:migrate` and `admin:bootstrap` commands, and the identity/invitation contract described in the architecture document. Migration application is local and CI-disposable only; no remote database was migrated.

P02 adds migration `drizzle/0001_tearful_puff_adder.sql` and the catalog, media, inventory and buyer-projection contract. The migration manifest is in `docs/migration-manifest-p02.md`. Migration application is local and CI-disposable only; no remote database was migrated. P02 was reviewed and merged through PR #3.

P03 adds migration `drizzle/0002_lazy_thunderbolt_ross.sql`, the provider-bound Telegram connection, exact-attempt linking, persistent webhook dedupe, store-scoped buyer identities and channel-owned browse rendering. The migration manifest is in `docs/migration-manifest-p03.md`. Migration application is local and CI-disposable only; no remote database was migrated. Live linking is disabled by `TELEGRAM_LINKING_APPROVED`; no Staging bot was linked. P03 is not self-approved. Manual acceptance, approved Staging fixtures, CI results and draft PR #4 must be reviewed before merge.

P04 adds migration `drizzle/0003_flowery_madame_masque.sql`, the server cart, exact quote review and confirmation, order/COD/receipt-intent transaction, inventory reservations, idempotent checkout replay, bounded buyer-scoped My Orders and the Telegram checkout adapter. The migration manifest is in `docs/migration-manifest-p04.md`. Migration application is local and CI-disposable only; no remote database was migrated. P04 is stacked on the unmerged P03 draft branch and is not self-approved. Owner/reviewer must decide the P03/P04 merge order, review CI results and complete manual acceptance before either moves forward.

P05 adds migration `drizzle/0004_daily_george_stacy.sql`, the merchant order list/detail and derived Needs Attention view, the central fulfillment transition table, audited address corrections, optional carrier/tracking, failed-delivery and COD follow-up, atomic reservation consumption on shipment, exactly-once release on pre-shipment cancellation, explicit physical-return restock, and idempotent typed order commands with operation source and expected order versions. The migration manifest is in `docs/migration-manifest-p05.md`. Migration application is local and CI-disposable only; no remote database was migrated. P05 is stacked on the unmerged P04 draft branch and is not self-approved. Owner/reviewer must confirm the Needs Attention subset and returned-stock terminal rule, decide the P03/P04/P05 merge order, review CI results and complete manual acceptance.

P06 adds migration `drizzle/0005_fluffy_jimmy_woo.sql`, per-store Vodafone Cash configuration, explicit checkout payment selection and instruction snapshots, private reference/screenshot evidence, durable buyer acknowledgement, merchant review with actor/time/reason, the shipment verification gate, unpaid rejection/expiry reservation release, late-proof financial exceptions, and the bounded `expireManualPayments` invocation contract for P07. The migration manifest is in `docs/migration-manifest-p06.md`. Migration application is local and CI-disposable only; no remote database was migrated. P06 is stacked on the unmerged P05 draft head and is not self-approved. Owner/reviewer must decide the P03–P06 merge order, confirm the evidence-retention, refund and verified-cancellation limits, review CI results and complete manual acceptance.

Record the exact reviewed commit, checks, migration notes and acceptance evidence in each phase's PR. Keep real device acceptance independent of routine CI.

P07 adds migration `drizzle/0006_natural_dakota_north.sql`, the transport-neutral versioned notification outbox, recipient targets and generation fencing, the merchant notification bot with encrypted token setup and private-chat proof, rotate/disconnect/explicit test, order-placed, transfer-review and verified-payment events, buyer-receipt claim ownership, bounded dispatcher lease/fencing with unknown and retry-after handling, explicit recovery and store-scoped observability, plus the shared scheduler boundary for delivery and the existing bounded manual-payment expiry. The migration manifest is in `docs/migration-manifest-p07.md`. Migration application is local and CI-disposable only; no remote database was migrated. P07 is stacked on the unmerged P06 draft head and is not self-approved. The updated P07-onward gate says to build from reviewed main after P03–P06 land and not extend the draft stack without explicit review, so this draft is blocked from merge until the owner explicitly accepts or rejects the stack. Owner/reviewer must decide the P03–P07 merge order, verify the Vercel plan and scheduler cadence before enabling, approve a live Staging notification bot and complete manual acceptance.
