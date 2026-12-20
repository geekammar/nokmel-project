import { expect, test } from "vitest";
import { changeProductContentLanguage, hasSeparateDescriptionLanguage } from "../../src/ui/product-content-language";

test("selecting a shared content language updates both authored locales without guessing from the words", () => {
  for (const description of ["", "   ", "English words"] as const) {
    const input = { description, nameLocale: "ar", descriptionLocale: "ar" } as const;
    expect(hasSeparateDescriptionLanguage(input)).toBe(false);
    expect(changeProductContentLanguage(input, "en")).toEqual({ nameLocale: "en", descriptionLocale: "en" });
    expect(input.description).toBe(description);
  }
});

test("a real description override keeps its authored locale, while an empty description has no override", () => {
  const mixed = { description: "وصف", nameLocale: "ar", descriptionLocale: "en" } as const;
  expect(hasSeparateDescriptionLanguage(mixed)).toBe(true);
  expect(changeProductContentLanguage(mixed, "ar")).toEqual({ nameLocale: "ar", descriptionLocale: "en" });
  const aligned = changeProductContentLanguage(mixed, "en");
  expect(hasSeparateDescriptionLanguage({ description: mixed.description, ...aligned })).toBe(false);
  const empty = { ...mixed, description: "" };
  expect(hasSeparateDescriptionLanguage(empty)).toBe(false);
  expect(changeProductContentLanguage(empty, "ar")).toEqual({ nameLocale: "ar", descriptionLocale: "ar" });
});
