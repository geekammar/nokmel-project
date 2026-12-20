"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Moves focus to the destination heading after navigation so screen readers and
 * keyboard users land on the screen title. The first render is skipped, and
 * explicit section links and restores keep their requested destination.
 */
export function RouteFocus() {
  const pathname = usePathname();
  const previousPath = useRef(pathname);

  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    if (new URLSearchParams(window.location.search).has("return")) return;
    if (window.location.hash) {
      const target = document.getElementById(window.location.hash.slice(1));
      // Keep Next's fragment scroll and bring keyboard focus to explicitly
      // focusable section targets, rather than pulling the page to its title.
      if (target?.hasAttribute("tabindex")) target.focus({ preventScroll: true });
      return;
    }
    const heading = document.querySelector<HTMLElement>("main h1");
    if (!heading) return;
    heading.setAttribute("tabindex", "-1");
    heading.focus();
  }, [pathname]);

  return null;
}
