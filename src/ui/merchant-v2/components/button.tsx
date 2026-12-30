import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";
import styles from "./button.module.css";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

function buttonClasses({
  variant = "primary",
  fullWidth = false,
  compact = false,
  className,
}: {
  variant?: ButtonVariant;
  fullWidth?: boolean;
  compact?: boolean;
  className?: string;
}) {
  return [
    styles.button,
    styles[variant],
    fullWidth ? styles.fullWidth : "",
    compact ? styles.compact : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function MerchantButton({
  ref,
  variant = "primary",
  fullWidth = false,
  compact = false,
  loading = false,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: {
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  fullWidth?: boolean;
  compact?: boolean;
  loading?: boolean;
  children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClasses({ variant, fullWidth, compact, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {children}
    </button>
  );
}

export function MerchantLinkButton({
  href,
  variant = "primary",
  fullWidth = false,
  compact = false,
  prefetch,
  className,
  children,
  ...rest
}: {
  href: string;
  variant?: ButtonVariant;
  fullWidth?: boolean;
  compact?: boolean;
  prefetch?: boolean;
  children: ReactNode;
} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  return (
    <Link
      href={href}
      prefetch={prefetch}
      className={buttonClasses({ variant, fullWidth, compact, className })}
      {...rest}
    >
      {children}
    </Link>
  );
}
