import { eq } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Executor } from "@/db/types";
import { AppError } from "../identity";
import type { PaymentMethodValue } from "./validation";
import { getManualWalletSettingsForCheckout } from "./wallet-settings";

export async function getCheckoutPaymentOptions(
  db: Executor,
  storeId: string,
  options: { lock?: boolean } = {},
) {
  const query = db.select({ cod: stores.cashOnDeliveryEnabled })
    .from(stores).where(eq(stores.id, storeId)).limit(1);
  const [store] = await (options.lock ? query.for("share") : query);
  if (!store) throw new AppError("not_found", 404);
  const wallet = await getManualWalletSettingsForCheckout(db, storeId, options);
  const enabled: Record<PaymentMethodValue, boolean> = { cod: store.cod, manual_wallet: wallet.enabled };
  const methods = (Object.keys(enabled) as PaymentMethodValue[]).filter((method) => enabled[method]);
  return { methods, wallet };
}

export function resolveCheckoutPaymentMethod(
  methods: readonly PaymentMethodValue[],
  selected: PaymentMethodValue | null,
): PaymentMethodValue | null {
  if (selected && methods.includes(selected)) return selected;
  return methods.length === 1 ? methods[0] : null;
}
