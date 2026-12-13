import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { founderConsoleCopy } from "../../src/i18n/founder-console";
import { FounderAuditList, type FounderAuditItemView } from "../../src/ui/founder-audit";
import { FounderDateTime } from "../../src/ui/founder-date-time";

const item: FounderAuditItemView = {
  id: "11111111-1111-4111-8111-111111111111",
  occurredAt: "2026-12-13T05:42:00.000Z",
  action: "store.activate",
  reason: "routine",
  invitationRole: null,
};

test("FounderAuditList renders exactly one semantic time element per timestamp", () => {
  const html = renderToStaticMarkup(
    <FounderAuditList items={[item, { ...item, id: "22222222-2222-4222-8222-222222222222" }]} locale="en" copy={founderConsoleCopy.en} emptyLabel="No events" />,
  );
  expect(html.match(/<time/g)).toHaveLength(2);
  expect(html.match(/<\/time>/g)).toHaveLength(2);
  expect(html).toContain('class="audit-item-time"');
  expect(html).toContain('dir="ltr"');
  expect(html).toContain('dateTime="2026-12-13T05:42:00.000Z"');
  expect(html).toContain("Dec 13, 2026, 5:42 AM UTC");
  // Each time element opens and closes exactly once with no nesting.
  expect(html.match(/<time[^>]*><\/time>/g)).toBeNull();
  const times = html.match(/<time[^>]*>[\s\S]*?<\/time>/g) ?? [];
  expect(times.every((entry) => (entry.match(/<time/g) ?? []).length === 1)).toBe(true);
});

test("FounderDateTime renders one time element and keeps Arabic bidi isolation", () => {
  const en = renderToStaticMarkup(<FounderDateTime locale="en" value={item.occurredAt} className="audit-item-time" dir="ltr" />);
  expect(en).toBe('<time dateTime="2026-12-13T05:42:00.000Z" class="audit-item-time" dir="ltr"><bdi dir="ltr">Dec 13, 2026, 5:42 AM UTC</bdi></time>');

  const ar = renderToStaticMarkup(<FounderDateTime locale="ar" value={item.occurredAt} />);
  expect((ar.match(/<time/g) ?? []).length).toBe(1);
  expect(ar).toContain('dateTime="2026-12-13T05:42:00.000Z"');
  expect(ar).toContain('<bdi dir="rtl">');
  expect(ar).toContain('<bdi dir="ltr">UTC</bdi>');
  expect(ar).not.toContain("\u200f");

  const empty = renderToStaticMarkup(<FounderDateTime locale="en" value="not-a-date" />);
  expect(empty).toBe("—");
});
