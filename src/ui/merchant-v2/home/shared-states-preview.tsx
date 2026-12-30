import { MerchantCard } from "../components/card";
import { MerchantTextField } from "../components/form-field";
import { MerchantAccessState, MerchantErrorState, MerchantLoadingState } from "../components/states";

/**
 * M90 — Shared UI states reference component (QA / visual verification only).
 * Not mounted as a production route or bottom-nav destination.
 */
export function SharedStatesShowcase({
  locale,
  onRetry,
}: {
  locale: "ar" | "en";
  onRetry?: () => void;
}) {
  const ar = locale === "ar";
  return (
    <div data-merchant-v2="m90-shared-states" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <MerchantLoadingState label={ar ? "جارٍ التحميل" : "Loading"} rows={2} />
      <MerchantCard>
        <MerchantAccessState
          variant="empty"
          title={ar ? "لا توجد بيانات بعد" : "No data yet"}
          description={ar ? "الحساب مصرح له، ولكن القائمة فارغة حاليًا." : "Access is allowed, but this list is currently empty."}
        />
        <MerchantAccessState
          variant="restricted"
          title={ar ? "الوصول مقيد" : "Access restricted"}
          description={ar ? "لا توجد صلاحية لعرض هذا القسم حاليًا." : "You do not have permission to view this section."}
        />
      </MerchantCard>
      <MerchantErrorState
        message={ar ? "تعذر تحميل القائمة الآن. تحقق من الشبكة ثم أعد المحاولة." : "Could not load this list right now. Check your connection and try again."}
        retryLabel={ar ? "إعادة المحاولة" : "Try again"}
        onRetry={onRetry ?? (() => {})}
      />
      <MerchantCard>
        <MerchantTextField
          id="mv2-qa-price"
          label={ar ? "سعر المنتج (ج.م)" : "Product price (EGP)"}
          defaultValue="0"
          dir="ltr"
          error={ar ? "أدخل سعرًا أكبر من 0 ج.م" : "Enter a price greater than 0 EGP"}
          readOnly
        />
      </MerchantCard>
    </div>
  );
}
