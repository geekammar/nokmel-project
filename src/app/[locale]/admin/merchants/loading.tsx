import { FounderLoadingSkeleton } from "@/ui/founder-state-panel";

export default function MerchantsLoading() {
  return (
    <div className="founder-workspace founder-shell">
      <main id="founder-main" className="founder-main" tabIndex={-1}>
        <FounderLoadingSkeleton label="Loading… · جارٍ التحميل…" />
      </main>
    </div>
  );
}
