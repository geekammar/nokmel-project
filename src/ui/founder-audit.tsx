import type { FounderAuditAction, FounderAuditReason, FounderConsoleCopy } from "@/i18n/founder-console";
import type { Locale } from "@/i18n/locale";
import { FounderDateTime } from "./founder-date-time";

export type FounderAuditItemView = {
  id: string;
  occurredAt: string;
  action: FounderAuditAction;
  reason: FounderAuditReason;
  invitationRole: "owner" | "member" | null;
};

export function FounderAuditList({
  items,
  locale,
  copy,
  emptyLabel,
  compact = false,
}: {
  items: FounderAuditItemView[];
  locale: Locale;
  copy: FounderConsoleCopy;
  emptyLabel: string;
  compact?: boolean;
}) {
  if (items.length === 0) return <p className="muted">{emptyLabel}</p>;

  return (
    <ol className={`audit-list${compact ? " audit-list-compact" : ""}`}>
      {items.map((item) => (
        <li key={item.id}>
          <div className="audit-item-main">
            <span className="audit-item-action">{copy.audit.actions[item.action]}</span>
            <span className="badge badge-tone-neutral">{copy.audit.reasons[item.reason]}</span>
            {item.invitationRole ? (
              <span className="badge badge-tone-info">
                {copy.audit.role}: {copy.audit.roles[item.invitationRole]}
              </span>
            ) : null}
          </div>
          <time className="audit-item-time" dateTime={item.occurredAt} dir="ltr">
            <FounderDateTime locale={locale} value={item.occurredAt} />
          </time>
        </li>
      ))}
    </ol>
  );
}
