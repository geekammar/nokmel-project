import type { ReactNode } from "react";

export default function MerchantLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <span hidden data-merchant-appearance-scope />
      {children}
    </>
  );
}
