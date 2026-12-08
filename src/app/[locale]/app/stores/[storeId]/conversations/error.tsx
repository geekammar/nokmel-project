"use client";

import { useParams } from "next/navigation";
import { conversationsCopy } from "@/i18n/conversations";
import { isLocale } from "@/i18n/locale";
import { StateMessage } from "@/ui/state-message";

export default function ConversationsError({ retry }: { retry: () => void }) {
  const { locale } = useParams<{ locale: string }>();
  const copy = conversationsCopy[isLocale(locale) ? locale : "en"];
  return (
    <section className="panel">
      <h1>{copy.inbox.title}</h1>
      <StateMessage kind="error">{copy.inbox.loadError}</StateMessage>
      <button className="button button-secondary" type="button" onClick={retry}>{copy.inbox.retry}</button>
    </section>
  );
}
