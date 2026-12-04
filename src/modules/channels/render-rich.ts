import type { RenderedChannelView } from "./render-telegram";

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (character) => escapes[character]);
}

export function renderRichView(
  native: RenderedChannelView,
  locale: "ar" | "en",
  gallerySize = 0,
): string {
  const text = native.richProductText ?? (native.kind === "photo" ? native.caption : native.text);
  const [heading, ...lines] = text.split("\n");
  const directionMark = locale === "ar" ? "\u200F" : "";
  const image = gallerySize > 1
    ? `<tg-slideshow>${Array.from({ length: gallerySize }, (_, index) =>
        `<img src="tg://photo?id=gallery${index}"/>`).join("")}</tg-slideshow>`
    : native.kind === "photo"
    ? `<figure><img src="${escapeHtml(native.photoUrl)}"/></figure>`
    : "";
  const sections = lines.join("\n").trim().split(/\n{2,}/).filter(Boolean).map((section) =>
    `<p>${directionMark}${section.split("\n").map(escapeHtml).join("<br>")}</p>`,
  );
  return `${image}<h1>${directionMark}${escapeHtml(heading)}</h1>${sections.join("")}`;
}
