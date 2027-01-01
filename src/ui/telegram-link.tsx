"use client";

import { useSyncExternalStore, type ComponentPropsWithoutRef } from "react";
import { telegramBotHref } from "./telegram-bot-link";

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// Render an actual package-targeted href for taps, keyboard navigation and
// long presses alike. No generic t.me navigation before hydration.
export function TelegramLink({ href, target, ...props }: Omit<ComponentPropsWithoutRef<"a">, "href"> & { href: string }) {
  const ready = useSyncExternalStore(subscribe, client, server);
  const destination = ready ? telegramBotHref(href) : null;
  return <a {...props} href={destination ?? undefined}
    target={destination?.startsWith("intent:") ? undefined : target}
    rel="noopener noreferrer" />;
}
