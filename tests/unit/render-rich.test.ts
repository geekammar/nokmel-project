import { expect, it } from "vitest";
import { renderRichView } from "../../src/modules/channels/render-rich";

it("escapes merchant text and photo URLs in the Rich product card", () => {
  const rich = renderRichView({
    kind: "photo",
    photoUrl: "https://nokmel.test/image?a=1&b=2",
    caption: "Tea <b>\n\nA & B",
    keyboard: [],
  }, "en");
  expect(rich).toContain('src="https://nokmel.test/image?a=1&amp;b=2"');
  expect(rich).toContain("<h1>Tea &lt;b&gt;</h1><p>A &amp; B</p>");
});
