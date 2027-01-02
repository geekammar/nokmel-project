import { expect, type Page } from "@playwright/test";

export type ContrastMeasurement = {
  label: string;
  theme: "light" | "dark" | "system";
  locale: "ar" | "en";
  viewport: string;
  foreground: string;
  background: string;
  ratio: number;
  required: number;
  pass: boolean;
};

/**
 * Waits until color-scheme transitions, CSS animations, web fonts, and layout
 * frames have fully settled before taking screenshots or sampling colors.
 */
export async function settleMerchantTheme(
  page: Page,
  colorScheme: "light" | "dark",
): Promise<void> {
  await page.emulateMedia({ colorScheme });
  // Explicitly opt into OS preferences, including when hydration finishes after navigation.
  await page.evaluate(() => {
    localStorage.setItem("nokmel-merchant-appearance", "system");
    delete document.documentElement.dataset.merchantAppearance;
  });
  const expectedBody = colorScheme === "dark" ? "rgb(18, 26, 41)" : "rgb(245, 247, 251)";
  await expect(page.locator("body")).toHaveCSS("background-color", expectedBody);
  // Font loading is observable and bounded; never await browser animation or
  // requestAnimationFrame promises indefinitely (especially after a tab closes).
  await expect.poll(() => page.evaluate(() => document.fonts.status), { timeout: 10_000 }).toBe("loaded");
  await page.evaluate(() => {
    // Match Playwright's animations: "disabled" screenshot behavior: finish
    // finite running transitions before measuring computed colors. Do not
    // advance paused or infinite animations or modify application styles.
    for (const animation of document.getAnimations()) {
      const timing = animation.effect?.getComputedTiming();
      if (
        timing && Number.isFinite(timing.endTime) &&
        animation.playbackRate !== 0 &&
        (animation.playState === "running" || animation.pending)
      ) {
        animation.finish();
      }
    }
    // Force the final layout synchronously, even in an occluded browser page.
    document.documentElement.getBoundingClientRect();
  });
  await expect(page.locator("body")).toHaveCSS("background-color", expectedBody);
}

/**
 * Computes WCAG 2.2 contrast ratio between a visible element's foreground color
 * and its effective painted background (compositing ancestors up to body).
 */
export async function measureContrast(
  page: Page,
  selector: string,
  meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
  property: "color" | "borderColor" = "color",
): Promise<ContrastMeasurement | null> {
  const result = await page.evaluate(
    ({ sel, prop }) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return null;
      const parseRgba = (str: string): [number, number, number, number] => {
        const m = str.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\)/);
        if (!m) return [0, 0, 0, 0];
        return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      };
      const blend = (
        top: [number, number, number, number],
        bottom: [number, number, number, number],
      ): [number, number, number, number] => {
        const a = top[3] + bottom[3] * (1 - top[3]);
        if (a === 0) return [0, 0, 0, 0];
        return [
          (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / a,
          (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / a,
          (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / a,
          a,
        ];
      };
      const chain: HTMLElement[] = [];
      let cur: HTMLElement | null = prop === "borderColor" ? el.parentElement : el;
      while (cur) {
        chain.unshift(cur);
        cur = cur.parentElement;
      }
      let bg: [number, number, number, number] = [255, 255, 255, 1];
      for (const node of chain) {
        bg = blend(parseRgba(getComputedStyle(node).backgroundColor), bg);
      }
      const rawFg = parseRgba(getComputedStyle(el)[prop]);
      const fg = blend(rawFg, bg);
      const lum = ([r, g, b]: [number, number, number, number]) => {
        const chan = [r, g, b].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
      };
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const fmt = ([r, g, b]: [number, number, number, number]) =>
        `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
      return {
        foreground: fmt(fg),
        background: fmt(bg),
        ratio: Math.round(ratio * 100) / 100,
      };
    },
    { sel: selector, prop: property },
  );
  if (!result) return null;
  return {
    ...meta,
    ...result,
    pass: result.ratio >= meta.required,
  };
}
