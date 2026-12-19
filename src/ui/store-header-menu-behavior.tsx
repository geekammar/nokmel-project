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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!menus.some((menu) => menu.open)) return;
      event.preventDefault();
      closeOpenMenus(true);
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return null;
}
