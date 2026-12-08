"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Moves focus to the destination heading after navigation so screen readers and
 * keyboard users land on the screen title. The first render is skipped, and a
 * `return=` restore scrolls to the saved section instead of stealing focus.
 */
export function RouteFocus() {
  const pathname = usePathname();
  const previousPath = useRef(pathname);

  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    if (new URLSearchParams(window.location.search).has("return")) return;
    const heading = document.querySelector<HTMLElement>("main h1");
    if (!heading) return;
    heading.setAttribute("tabindex", "-1");
    heading.focus();
  }, [pathname]);

  return null;
}
