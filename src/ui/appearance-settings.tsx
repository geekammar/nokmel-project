"use client";

import { useSyncExternalStore } from "react";

const storageKey = "nokmel-appearance";
const changeEvent = "nokmel-appearance-change";
const choices = ["system", "light", "dark"] as const;
type Appearance = typeof choices[number];

const labels = {
  ar: { title: "مظهر التطبيق", description: "اختيارك يُحفظ على هذا الجهاز.", system: "حسب الجهاز", light: "فاتح", dark: "داكن" },
  en: { title: "Appearance", description: "Your choice is saved on this device.", system: "System", light: "Light", dark: "Dark" },
};

function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}

function currentAppearance(): Appearance {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "dark" ? theme : "system";
}

function setAppearance(choice: Appearance) {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  try {
    window.localStorage.setItem(storageKey, choice);
  } catch {
    // The choice still applies for the current page when storage is blocked.
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function AppearanceSettings({ locale }: { locale: "ar" | "en" }) {
  const copy = labels[locale];
  const appearance = useSyncExternalStore(subscribe, currentAppearance, () => "system" as const);
  return (
    <fieldset className="panel appearance-settings" aria-describedby="appearance-description">
      <legend>{copy.title}</legend>
      <p id="appearance-description" className="muted">{copy.description}</p>
      <div className="appearance-options">
        {choices.map((choice) => (
          <label className="appearance-option" key={choice}>
            <input
              type="radio"
              name="nokmel-appearance"
              value={choice}
              checked={appearance === choice}
              onChange={() => setAppearance(choice)}
            />
            {copy[choice]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
