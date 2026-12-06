import type { TelegramTextEntity } from "./telegram-provider";

export const semanticSeparator = "────────────────";

export function screenTitle(icon: string, title: string): string {
  return `【 ${icon} ${title} 】`;
}

export function boldTitle(title: string): TelegramTextEntity[] {
  return [{ type: "bold", offset: 0, length: title.length }];
}
