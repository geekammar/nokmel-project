export function conversationInboxQuery(cursor?: string, waitingOnly = false) {
  const query = new URLSearchParams();
  if (waitingOnly) query.set("view", "waiting");
  if (cursor) query.set("cursor", cursor);
  return query;
}

export function conversationInboxHref(locale: "ar" | "en", storeId: string, cursor?: string, waitingOnly = false) {
  const base = `/${locale}/app/stores/${storeId}/conversations`;
  const query = conversationInboxQuery(cursor, waitingOnly);
  return query.size ? `${base}?${query}` : base;
}
