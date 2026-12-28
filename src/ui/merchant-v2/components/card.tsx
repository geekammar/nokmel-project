import type { HTMLAttributes, ReactNode } from "react";
import styles from "./card.module.css";

export type CardTone = "surface" | "subtle";

export function MerchantCard({
  tone = "surface",
  flush = false,
  centered = false,
  emphasis = false,
  className,
  children,
  ...rest
}: {
  tone?: CardTone;
  flush?: boolean;
  centered?: boolean;
  emphasis?: boolean;
  children: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  const classes = [
    styles.card,
    tone === "subtle" ? styles.subtle : "",
    flush ? styles.flush : "",
    centered ? styles.centered : "",
    emphasis ? styles.emphasis : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={classes} {...rest}>
      {children}
    </section>
  );
}
