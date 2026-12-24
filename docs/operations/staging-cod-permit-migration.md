# Stage COD permit — migration 0042 (design and review only)

**No hosted apply, grant, permit issuance, order or deployment is approved by this PR.**
Only isolated GitHub Actions databases run this migration under the current scope.

## Why a new table

Existing quote/checkout keys deduplicate the *same checkout*. Two independent quotes have
different keys. An env flag, count of historical orders, a process mutex, or a generic
operation replay record cannot durably identify the one grant that was spent, prevent
rearming after cancellation, and keep a permanent non-fulfillment marker. 0042 adds one
empty table, no backfill or default permit, guards on that table and a narrowly scoped
order-update guard. It does not update any existing order, inventory, store or membership.

The sole approved store is 58b86706-ffac-446d-9d2f-c79896bf08df on Render service
srv-dcj6akuc6qcc73af6skg. One row **ever** per store, not one per buyer/session/window.
It pins a reviewed binary SHA and the existing owner, enrolled storefront generation,
buyer, SKU, zone, one-unit price, fee and merchant notification target/generation.
An expired, revoked or consumed row is **not** deleted, overwritten or replaced. If a
future window would require another permit it needs a new explicit design decision.

## Separate future rollout gates

1. Obtain written scope for one real order and a retained, cancellable QA order record.
   Record exact UTC window, release SHA and all bindings; no credentials in evidence.
   Use the approved Founder / fresh MFA / account-ownership proof. Actor IDs in app input,
   possession of a token, and a previous screenshot are not authorization to issue.
2. Review the exact SQL hash, journal entry, prior ledger through 0041, role identities,
   database/branch/host pins, DDL owner, dependencies and effective default privileges.
   Apply **before** deploying code that reads the table, only after independent database
   rollout approval. Do not extend, run or repurpose the pinned 0041 operator. Do not
   use a runtime role or a generic production migrator. Unexpected default table grants
   abort 0042. No new grant is issued by this migration.
3. Read back empty table, UNIQUE store/quote/order, all composite tenant FKs with
   RESTRICT, scope/window/spent checks and both enabled triggers. Verify guard functions
   have a fixed safe search path and no public EXECUTE; the order-update guard only
   uses definer rights to perform a static indexed existence check. No trigger on
   insert or scan of other stores' orders. Read back unchanged store intake=false and
   unchanged revision. A failed check is a stop, not a reason to skip the trigger.
4. A **separate**, identity-pinned privileged operator, with its own explicit authorization,
   may issue a row or revoke it. No route for issuing, restoring or extending is granted
   to buyer, merchant or ordinary web runtime. A supported protected operator and its
   reviewed target/ACL checks are a prerequisite to live rollout, not implied by a DB
   grant or an administrator's ability to run ad-hoc SQL.
   If granting a narrowly scoped issuer role, only INSERT approved immutable issuance
   columns and UPDATE(revoked_at), never table-wide UPDATE, DELETE, TRUNCATE or any
   grant option; inspect inherited privilege and object ownership. An issue retry must
   read back the same immutable permit ID and bindings, not replace the row.
5. The future dedicated Stage runtime's *maximum* permit privileges are SELECT and
   UPDATE(bound_quote_id, consumed_at, consumed_order_id) only. Check table **and**
   column ACLs plus inherited memberships/PUBLIC/default privileges. Explicitly verify
   lack of INSERT, unrestricted UPDATE, edits to approval fields/revocation, DELETE,
   TRUNCATE, REFERENCES, TRIGGER, grant options and table ownership. No privileges or
   provider credentials are transferred to CI or any other environment. Runtime needs
   existing scoped reads for normal quote/order/line operations; grant no new global
   access to those tables as a shortcut.
6. A currently valid permit may bind a single matching pending quote once. At the end
   of the order transaction, after standard receipt, reservation, quote confirmation
   and the single targeted order.placed outbox event, consume it for that exact order.
   The transaction must lock the permit and recheck actor, release, enrollment,
   storefront, notification target/generation, store still closed, SKU, price and shipping
   fee. 0042 independently checks DB wall clock, original quote, buyer, COD, one line,
   price and fee; application-supplied time cannot extend a window. Runtime cannot unbind
   or clear a consumed row. A failure aborts the *entire* transaction.
7. Confirm one actual notification only in a separately approved live window; a stored
   event is not evidence of receipt. A transport timeout is unknown, not proof of failure
   or permission to re-send. No payment collection, shipping, wallet conversion or
   deliver/return action is tested. Do not enable general order intake, including
   temporarily.

## Failure and rollback

Revoke the permit through the approved operator or allow it to expire; never delete it.
Disable admission before other cleanup. Only the normal cancellation mutation of the
specific still-pending COD order can update a consumed pilot order. Its reason, timestamp,
revision and ordinary reservation release remain visible. Preserve the consumed marker,
order/line/counter, reservation, audit, receipt and notification history; cancellation
does not rearm anything. After code rollback the DB trigger still denies fulfillment or
collection. Do not drop the migration, guard functions/triggers or history to roll back
an application version. Re-read intake=false, permit state, order status, available
stock and absence of duplicate committed effects. If these cannot be established, stop
and escalate. Webhook changes, token rotation, hosting changes and provider cleanup
remain separate approvals.
