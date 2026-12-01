"use client";

import { useEffect } from "react";

/**
 * Restores the section context after a login redirect dropped the URL hash.
 * The section id is derived server-side from the `return` query parameter, so
 * this component only scrolls — it never changes which section is shown.
 */
export function ReturnSection({ anchor }: { anchor: string }) {
  useEffect(() => {
    if (window.location.hash === `#${anchor}`) return;
    const element = document.getElementById(anchor);
    if (!element) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  }, [anchor]);
  return null;
}
