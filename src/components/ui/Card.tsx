import type { HTMLAttributes, ReactNode } from "react";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  padding?: "sm" | "md" | "lg";
}

const PADDING_CLASSES: Record<NonNullable<CardProps["padding"]>, string> = {
  sm: "p-4",
  md: "p-5 sm:p-6",
  lg: "p-6 sm:p-8",
};

export function Card({
  children,
  padding = "md",
  className = "",
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-[var(--radius-lg)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] ${PADDING_CLASSES[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  children,
  className = "",
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`mb-4 space-y-1 ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function CardTitle({
  children,
  className = "",
  ...rest
}: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={`text-[var(--text-lg)] font-semibold leading-[var(--leading-snug)] tracking-[var(--tracking-heading)] text-[var(--color-text-primary)] sm:text-[var(--text-xl)] ${className}`}
      {...rest}
    >
      {children}
    </h2>
  );
}

export function CardDescription({
  children,
  className = "",
  ...rest
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={`max-w-[var(--layout-prose-max)] text-[var(--text-sm)] text-[var(--color-text-muted)] ${className}`}
      {...rest}
    >
      {children}
    </p>
  );
}
