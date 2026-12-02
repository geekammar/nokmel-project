export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <span className={className} aria-hidden="true">
      <img className="brand-mark-light" src="/nokmel-mark-light-surface.svg" alt="" />
      <img className="brand-mark-dark" src="/nokmel-mark-dark-surface.svg" alt="" />
    </span>
  );
}
