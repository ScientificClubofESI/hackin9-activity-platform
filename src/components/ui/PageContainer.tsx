import type { CSSProperties, ReactNode } from "react";

export type PageContainerVariant = "fluid" | "form" | "narrow";

export type PageContainerElement = "div" | "main" | "section" | "nav" | "header";

export interface PageContainerProps {
  /** Layout max-width token: "fluid" (tech/wide), "form" (evaluation/reading), "narrow" (access/setup). */
  variant?: PageContainerVariant;
  /** Semantic HTML element rendered by the container. Defaults to "div". */
  as?: PageContainerElement;
  /** Center container horizontally inside its parent. Defaults to true. */
  centered?: boolean;
  /** Include standard fluid horizontal gutter (`--layout-gutter`). Defaults to true. */
  withGutter?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

const VARIANT_MAX_WIDTH_CLASS: Record<PageContainerVariant, string> = {
  fluid: "max-w-[var(--layout-max-width-fluid)]",
  form: "max-w-[var(--layout-max-width-form)]",
  narrow: "max-w-[var(--layout-max-width-narrow)]",
};

/**
 * Shared layout container binding every shell and page to centralized theme layout tokens.
 */
export function PageContainer({
  variant = "fluid",
  as: Component = "div",
  centered = true,
  withGutter = true,
  className = "",
  style,
  children,
}: PageContainerProps) {
  const classes = [
    "w-full",
    VARIANT_MAX_WIDTH_CLASS[variant],
    centered ? "mx-auto" : "",
    withGutter ? "px-[var(--layout-gutter)]" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Component className={classes} style={style}>
      {children}
    </Component>
  );
}
