import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { performance } from "node:perf_hooks";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect, test } from "vitest";
import * as schema from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import { createCategory, createProduct, getBuyerCatalog, publishProduct } from "../../src/modules/catalog";
import { addProductToCart, confirmCheckout, getBuyerCart, prepareCheckoutQuote, setCartZone, updateCartField, type BuyerActor } from "../../src/modules/checkout";
import { authenticateSession, bootstrapFirstAdmin, type Principal } from "../../src/modules/identity";
import { acceptInvitation, createDraftStore, createShippingZone, issueInvitation, updateStoreSettings } from "../../src/modules/stores";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { switchPricingMode } from "../db/shipping-settings";
import { createDisposableDatabase, openDatabase } from "../db/support";

const SAMPLES = 100;
const ROUNDS = 3;
const PRODUCTS = 20;
const PASSWORD = "correct horse battery staple";
const money = 12_500;

async function seedStore(db: Database, admin: Principal, index: number) {
  const draft = await createDraftStore(db, admin, { name: `Benchmark ${index}`, operationKey: randomUUID() });
  const storeId = draft.store.id;
  const invitation = await issueInvitation(db, admin, {
    storeId, email: `benchmark-${index}@example.com`, role: "owner",
    ttlHours: 72, operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected invitation.");
  const accepted = await acceptInvitation(db, { ...invitation, password: PASSWORD });
  const merchant = await authenticateSession(db, accepted.session.sessionToken);
  if (!merchant) throw new Error("Expected merchant.");
  await updateStoreSettings(db, merchant, {
    storeId, nameAr: "متجر تجريبي", nameEn: `Benchmark ${index}`,
    greetingAr: "مرحبًا", greetingEn: "Welcome", supportPhone: "+201000000001",
    defaultLocale: "en", currency: "EGP", expectedRevision: 0, operationKey: randomUUID(),
  });
  const zone = await createShippingZone(db, merchant, {
    storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 2_500,
    enabled: true, operationKey: randomUUID(),
  });
  await switchPricingMode(db, merchant, storeId, "area");
  const category = await createCategory(db, merchant, {
    storeId, slug: "benchmark", nameAr: "منتجات", nameEn: "Products",
    enabled: true, operationKey: randomUUID(),
  });
  const productIds: string[] = [];
  for (let i = 0; i < PRODUCTS; i++) {
    const created = await createProduct(db, merchant, {
      storeId, categoryId: category.id, slug: `product-${i}`,
      nameAr: `منتج ${i}`, nameEn: `Product ${i}`,
      descriptionAr: "وصف", descriptionEn: "Description",
      priceMinor: money, onHand: 10_000, operationKey: randomUUID(),
    });
    const published = await publishProduct(db, merchant, {
      storeId, productId: created.id, expectedRevision: created.revision, operationKey: randomUUID(),
    });
    productIds.push(published.id);
  }
  await db.update(schema.stores).set({ status: "active" }).where(eq(schema.stores.id, storeId));
  return { storeId, zoneId: zone.id, productId: productIds[0]! };
}

type Store = Awaited<ReturnType<typeof seedStore>>;
type Sample = { store: Store; actor: BuyerActor };
type Measurement = {
  phase: string; concurrency: number; round: number; samples: number;
  p50Ms: number; p95Ms: number; maxMs: number; wallMs: number;
  sqlCalls: number; sqlCallsPerSample: number; errors: number;
};

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1]!;
}

test("records the disposable three-merchant commerce baseline", async () => {
  const disposable = await createDisposableDatabase("commerce_perf");
  const setup = openDatabase(disposable.url);
  let calls = 0;
  // Same pool size and prepared-statement behaviour as the application. Count
  // Drizzle query calls only, never retain SQL, parameters, or credentials.
  const client = postgres(disposable.url, { max: 3, connect_timeout: 8, idle_timeout: 20, prepare: false, ssl: false });
  const db = drizzle(client, { schema, logger: { logQuery: () => { calls++; } } });
  const measurements: Measurement[] = [];
  let expectedOrders = 0;

  async function measure<T, R>(
    phase: string, concurrency: number, round: number, items: T[], operation: (item: T) => Promise<R>,
  ): Promise<R[]> {
    const elapsed: number[] = [];
    const results: R[] = [];
    const startCalls = calls;
    const start = performance.now();
    let errors = 0;
    for (let i = 0; i < items.length; i += concurrency) {
      const batch = await Promise.allSettled(items.slice(i, i + concurrency).map(async (item) => {
        const began = performance.now();
        const value = await operation(item);
        elapsed.push(performance.now() - began);
        return value;
      }));
      for (const result of batch) {
        if (result.status === "fulfilled") results.push(result.value);
        else errors++;
      }
      if (errors) throw new Error(`Benchmark failed in ${phase}: ${errors} failed operations`, {
        cause: batch.find((result) => result.status === "rejected")?.reason,
      });
    }
    const sqlCalls = calls - startCalls;
    measurements.push({
      phase, concurrency, round, samples: elapsed.length, p50Ms: percentile(elapsed, 0.5),
      p95Ms: percentile(elapsed, 0.95), maxMs: Math.max(...elapsed), wallMs: performance.now() - start,
      sqlCalls, sqlCallsPerSample: sqlCalls / elapsed.length, errors,
    });
    return results;
  }

  try {
    const founder = await bootstrapFirstAdmin(setup.db, { email: "benchmark-founder@example.com", password: PASSWORD });
    const admin = (await seedVerifiedFounder(setup.db, founder)).principal;
    const stores: Store[] = [];
    for (let i = 0; i < 3; i++) stores.push(await seedStore(setup.db, admin, i));
    const version = await setup.db.execute(sql`select current_setting('server_version') as version`);
    // First query on a new application-side pool. PostgreSQL itself was
    // warmed during seeding; this is not a cold database or Render boot.
    const cold = performance.now();
    const initial = await getBuyerCatalog(db, stores[0]!.storeId, { locale: "en", limit: PRODUCTS });
    const coldClientCatalogMs = performance.now() - cold;
    expect(initial.items).toHaveLength(PRODUCTS);

    async function run(concurrency: number, round: number, count: number) {
      const samples: Sample[] = Array.from({ length: count }, (_, i) => {
        const store = stores[(i + round) % stores.length]!;
        return { store, actor: { storeId: store.storeId, buyerId: randomUUID() } };
      });
      const pages = await measure("catalog", concurrency, round, samples, ({ store }) =>
        getBuyerCatalog(db, store.storeId, { locale: "en", limit: PRODUCTS }));
      for (const page of pages) expect(page.items).toHaveLength(PRODUCTS);
      await measure("add_item", concurrency, round, samples, ({ store, actor }) =>
        addProductToCart(db, actor, { productId: store.productId }));
      const carts = await measure("cart_read", concurrency, round, samples, ({ actor }) => getBuyerCart(db, actor));
      for (const cart of carts) {
        expect(cart.items).toHaveLength(1);
        expect(cart.subtotalMinor).toBe(money);
      }
      // Fill fields outside the timed quote and confirmation phases.
      for (const { store, actor } of samples) {
        await updateCartField(db, actor, { field: "customerName", value: "Benchmark Buyer" });
        await updateCartField(db, actor, { field: "customerPhone", value: "+201000000001" });
        await updateCartField(db, actor, { field: "addressText", value: "12 Nile Street, Cairo" });
        await setCartZone(db, actor, { zoneId: store.zoneId });
      }
      const quotes = await measure("quote", concurrency, round, samples, ({ actor }) => prepareCheckoutQuote(db, actor));
      for (const quote of quotes) expect(quote.totalMinor).toBe(15_000);
      const placed = await measure("confirm", concurrency, round, quotes.map((quote, i) => ({ quote, actor: samples[i]!.actor })),
        ({ actor, quote }) => confirmCheckout(db, actor, { checkoutKey: quote.checkoutKey, expectedVersion: quote.version }));
      for (const order of placed) {
        expect(order.replayed).toBe(false);
        expect(order.order.totalMinor).toBe(15_000);
      }
      expect(new Set(placed.map(({ order }) => order.id)).size).toBe(count);
      expectedOrders += count;
    }

    // Warmup with three buyers, excluded from results. Alternate order of
    // concurrency levels to reduce systematic cache/growth bias.
    await run(3, 0, 6);
    measurements.length = 0;
    for (let round = 1; round <= ROUNDS; round++) {
      for (const concurrency of round % 2 === 1 ? [1, 3] : [3, 1]) {
        await run(concurrency, round, SAMPLES);
      }
    }
    const [orders] = await setup.db.select({ count: sql<number>`count(*)::int` }).from(schema.orders);
    const [reservations] = await setup.db.select({ count: sql<number>`count(*)::int` }).from(schema.inventoryReservations);
    const [receipts] = await setup.db.select({ count: sql<number>`count(*)::int` }).from(schema.notificationIntents);
    expect([orders!.count, reservations!.count, receipts!.count]).toEqual([expectedOrders, expectedOrders, expectedOrders]);

    // Count calls, not runner-dependent elapsed time. The original path used 17.
    const adds = measurements.filter(({ phase }) => phase === "add_item");
    expect(adds).toHaveLength(ROUNDS * 2);
    for (const row of adds) {
      expect(row.sqlCallsPerSample).toBeGreaterThan(0);
      expect(row.sqlCallsPerSample).toBeLessThanOrEqual(13);
    }

    const report = {
      commit: process.env.GITHUB_SHA ?? "local",
      node: process.version, postgres: version[0]?.version,
      logicalCpus: availableParallelism(), stores: stores.length, productsPerStore: PRODUCTS,
      samplesPerRound: SAMPLES, rounds: ROUNDS, warmupOrders: 6, orders: expectedOrders,
      coldClientCatalogMs, queryCountMethod: "Drizzle logQuery calls, excluding driver transaction/control statements",
      measurements,
    };
    const json = JSON.stringify(report, null, 2);
    console.log("NOKMEL_M01_B_BASELINE\n" + json);
    if (process.env.NOKMEL_PERF_OUTPUT) await writeFile(process.env.NOKMEL_PERF_OUTPUT, json + "\n");
  } finally {
    await client.end({ timeout: 5 });
    await setup.close();
    await disposable.drop();
  }
}, 240_000);
