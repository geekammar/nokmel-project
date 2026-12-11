export default function MerchantsLoading() {
  return (
    <div className="shell auth-shell founder-shell">
      <main className="admin-main">
        <section className="panel admin-loading" role="status" aria-live="polite">
          <span className="admin-loading-label">Loading… · جارٍ التحميل…</span>
          <span className="admin-skeleton admin-skeleton-title" />
          <span className="admin-skeleton" />
          <span className="admin-skeleton admin-skeleton-short" />
        </section>
      </main>
    </div>
  );
}
