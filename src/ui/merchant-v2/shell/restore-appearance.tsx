"use client";

import { useLayoutEffect } from "react";
import { appearanceStorageKey, appearanceChanged } from "../../appearance-preference";

export function RestoreAppearance() {
  useLayoutEffect(() => {
    let preference: string | null = null;
    try { preference = localStorage.getItem(appearanceStorageKey); } catch { /* light */ }
    if (preference === "system") delete document.documentElement.dataset.merchantAppearance;
    else document.documentElement.dataset.merchantAppearance = preference === "dark" ? "dark" : "light";
    window.dispatchEvent(new Event(appearanceChanged));
  }, []);
  return null;
}
