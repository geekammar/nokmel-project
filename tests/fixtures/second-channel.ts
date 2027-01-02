import { randomUUID } from "node:crypto";
import type { Database } from "../../src/db/types";
import { getBuyerCatalog } from "../../src/modules/catalog";
import {
  addProductToCart, confirmCheckout, getBuyerCart, getBuyerOrder,
  prepareCheckoutQuote, setCartItemQuantity, setCartPaymentMethod,
  setCartZone, updateCartField, type BuyerActor, type CartTextField,
} from "../../src/modules/checkout";
import type { NotificationTransport } from "../../src/modules/notifications";

type Action =
  | { kind: "catalog" }
  | { kind: "add"; productId: string }
  | { kind: "quantity"; skuId: string; quantity: number }
  | { kind: "cart" }
  | { kind: "field"; field: CartTextField; value: string }
  | { kind: "zone"; zoneId: string }
  | { kind: "cod" }
  | { kind: "quote" }
  | { kind: "confirm"; checkoutKey: string; expectedVersion: number }
  | { kind: "order"; orderId: string };

type Event = { accountId: string; eventId: string; buyerKey: string; action: Action };

async function execute(db: Database, actor: BuyerActor, action: Action) {
  switch (action.kind) {
    case "catalog": return { kind: action.kind, value: await getBuyerCatalog(db, actor.storeId, { locale: "en" }) } as const;
    case "add": return { kind: action.kind, value: await addProductToCart(db, actor, { productId: action.productId }) } as const;
    case "quantity": return { kind: action.kind, value: await setCartItemQuantity(db, actor, action) } as const;
    case "cart": return { kind: action.kind, value: await getBuyerCart(db, actor) } as const;
    case "field": return { kind: action.kind, value: await updateCartField(db, actor, action) } as const;
    case "zone": return { kind: action.kind, value: await setCartZone(db, actor, action) } as const;
    case "cod": return { kind: action.kind, value: await setCartPaymentMethod(db, actor, { paymentMethod: "cod" }) } as const;
    case "quote": return { kind: action.kind, value: await prepareCheckoutQuote(db, actor) } as const;
    case "confirm": return { kind: action.kind, value: await confirmCheckout(db, actor, action) } as const;
    case "order": return { kind: action.kind, value: await getBuyerOrder(db, actor, action.orderId) } as const;
  }
}
type Result = Awaited<ReturnType<typeof execute>>;
type Account = { storeId: string; secret: string; active: boolean };
type Binding = { accountId: string; buyerKey: string; actor: BuyerActor };

/**
 * Test-only second channel. No runtime provider, DB identity table, network,
 * real signature verification, or restart-durable deduplication is modeled.
 * Credentials and actor IDs originate from the fixture, not the event.
 */
export class SecondChannelFixture {
  private readonly accounts = new Map<string, Account>();
  private readonly bindings = new Map<string, Binding>();
  private readonly events = new Map<string, { fingerprint: string; result: Promise<Result> }>();
  readonly deliveries: { accountId: string; buyerKey: string; orderId: string; messageRef: string }[] = [];
  ambiguousNext = false;

  constructor(private readonly db: Database) {}

  connect(accountId: string, storeId: string) {
    if (!accountId || this.accounts.has(accountId)) throw new Error("account_already_bound");
    const secret = randomUUID();
    this.accounts.set(accountId, { storeId, secret, active: true });
    return secret;
  }

  revoke(accountId: string) {
    const account = this.accounts.get(accountId);
    if (!account) throw new Error("unknown_account");
    account.active = false;
  }

  private requireAccount(accountId: string, secret: string) {
    const account = this.accounts.get(accountId);
    if (!account?.active || account.secret !== secret) throw new Error("fixture_event_unauthorized");
    return account;
  }

  actor(accountId: string, secret: string, buyerKey: string): BuyerActor {
    const account = this.requireAccount(accountId, secret);
    if (!buyerKey) throw new Error("invalid_fixture_buyer");
    const key = JSON.stringify([accountId, buyerKey]);
    let binding = this.bindings.get(key);
    if (!binding) {
      binding = { accountId, buyerKey, actor: { storeId: account.storeId, buyerId: randomUUID() } };
      this.bindings.set(key, binding);
    }
    return { ...binding.actor };
  }

  async receive(secret: string, event: Event): Promise<Result> {
    const actor = this.actor(event.accountId, secret, event.buyerKey);
    if (!event.eventId) throw new Error("invalid_fixture_event");
    const key = JSON.stringify([event.accountId, event.eventId]);
    const fingerprint = JSON.stringify([event.buyerKey, event.action]);
    const existing = this.events.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error("fixture_event_conflict");
      return existing.result;
    }
    // The promise is installed before another event handler can run. This is
    // intentionally process-local only; not a production replay mechanism.
    const result = execute(this.db, actor, event.action);
    this.events.set(key, { fingerprint, result });
    return result;
  }

  readonly transport: NotificationTransport = {
    deliverMerchant: async () => { throw new Error("test-only buyer transport"); },
    deliverBuyer: async ({ intent }) => {
      const actor = { storeId: intent.storeId, buyerId: intent.buyerId };
      const order = await getBuyerOrder(this.db, actor, intent.orderId);
      if (!order) return { outcome: "terminal", errorCode: "order_missing" };
      const binding = [...this.bindings.values()].find(({ actor: source }) =>
        source.storeId === actor.storeId && source.buyerId === actor.buyerId);
      const account = binding && this.accounts.get(binding.accountId);
      if (!binding || !account?.active || account.storeId !== actor.storeId) {
        return { outcome: "terminal", errorCode: "fixture_route_unavailable" };
      }
      this.deliveries.push({
        accountId: binding.accountId, buyerKey: binding.buyerKey,
        orderId: order.id, messageRef: "mock-message:" + randomUUID(),
      });
      if (this.ambiguousNext) {
        this.ambiguousNext = false;
        return { outcome: "unknown", errorCode: "fixture_ambiguous" };
      }
      // The current notification contract is numeric. Opaque mock evidence
      // remains in the fixture rather than being coerced into a Telegram ID.
      return { outcome: "sent", providerMessageId: null };
    },
  };
}
