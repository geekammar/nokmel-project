"use client";

import { useId, useSyncExternalStore } from "react";
import { appearanceStorageKey } from "./appearance-preference";

const appearanceChanged = "nokmel-merchant-appearance-change";
const choices = ["system", "light", "dark"] as const;
type Appearance = (typeof choices)[number];

const copy = {
  ar: {
    title: "مظهر التطبيق",
    hint: "يُحفظ اختيارك على هذا الجهاز.",
    system: "حسب الجهاز",
    light: "فاتح",
    dark: "داكن",
  },
  en: {
    title: "App appearance",
    hint: "Your preference is saved on this device.",
    system: "System",
    light: "Light",
    dark: "Dark",
  },
};

function readAppearance(): Appearance {
  const mode = document.documentElement.dataset.merchantAppearance;
  return mode === "light" || mode === "dark" ? mode : "system";
}

function applyAppearance(mode: Appearance) {
  if (mode === "system") {
    delete document.documentElement.dataset.merchantAppearance;
  } else {
    document.documentElement.dataset.merchantAppearance = mode;
  }
}

function subscribe(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key !== appearanceStorageKey && event.key !== null) return;
    const mode = event.newValue;
    applyAppearance(mode === "light" || mode === "dark" ? mode : "system");
    onChange();
  }

  window.addEventListener(appearanceChanged, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(appearanceChanged, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function AppearanceSettings({ locale }: { locale: "ar" | "en" }) {
  const mode = useSyncExternalStore(subscribe, readAppearance, () => "system" as const);
  const labels = copy[locale];
  const id = useId();

  return (
    <div className="appearance-settings field">
      <label htmlFor={id}>{labels.title}</label>
      <select
        id={id}
        aria-describedby={`${id}-hint`}
        value={mode}
        onChange={(event) => {
          const choice = event.currentTarget.value as Appearance;
          applyAppearance(choice);
          try {
            if (choice === "system") localStorage.removeItem(appearanceStorageKey);
            else localStorage.setItem(appearanceStorageKey, choice);
          } catch {
            // The choice still applies to this page when storage is unavailable.
          }
          window.dispatchEvent(new Event(appearanceChanged));
        }}
      >
        {choices.map((choice) => (
          <option key={choice} value={choice}>{labels[choice]}</option>
        ))}
      </select>
      <small id={`${id}-hint`} className="muted">{labels.hint}</small>
    </div>
  );
}
