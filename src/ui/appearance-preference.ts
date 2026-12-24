export const appearanceStorageKey = "nokmel-merchant-appearance";
export const appearanceChanged = "nokmel-merchant-appearance-change";

export const restoreAppearance = `
try {
  const mode = localStorage.getItem(${JSON.stringify(appearanceStorageKey)});
  if (mode === "light" || mode === "dark") {
    document.documentElement.dataset.merchantAppearance = mode;
  }
} catch {}
`;
