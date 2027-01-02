export const appearanceStorageKey = "nokmel-merchant-appearance";
export const appearanceChanged = "nokmel-merchant-appearance-change";

export const restoreAppearance = `
document.documentElement.dataset.merchantAppearance = "light";
try {
  const mode = localStorage.getItem(${JSON.stringify(appearanceStorageKey)});
  if (mode === "system") delete document.documentElement.dataset.merchantAppearance;
  if (mode === "light" || mode === "dark") {
    document.documentElement.dataset.merchantAppearance = mode;
  }
} catch {}
`;
