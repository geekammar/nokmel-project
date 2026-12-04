"use client";

import { AdminError } from "@/ui/admin-state";

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <AdminError reset={reset} />;
}
