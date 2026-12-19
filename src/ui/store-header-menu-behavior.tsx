"use client";

import { useEffect } from "react";

export function StoreHeaderMenuBehavior() {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".store-header");
    if (!header) return;

    const menus = Array.from(
      header.querySelectorAll<HTMLDetailsElement>("details.store-switcher, details.store-account-menu"),
    );
    const closeOpenMenus = (restoreFocus: boolean) => {
      const openMenu = menus.find((menu) => menu.open);
      menus.forEach((menu) => { menu.open = false; });
      if (restoreFocus) openMenu?.querySelector<HTMLElement>("summary")?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && menus.some((menu) => menu.contains(target))) return;
      closeOpenMenus(false);
    };
    // Native summary activation fires click for pointer and keyboard users.
    const onSummaryClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const summary = event.target.closest("summary");
      const active = menus.find((menu) => menu.querySelector("summary") === summary);
      if (!active) return;
      menus.forEach((menu) => { if (menu !== active) menu.open = false; });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!menus.some((menu) => menu.open)) return;
      event.preventDefault();
      closeOpenMenus(true);
    };

    header.addEventListener("click", onSummaryClick);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      header.removeEventListener("click", onSummaryClick);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return null;
}
