import { Loader2 } from "lucide-react";

export type SpinnerSize = "sm" | "md" | "lg";

export interface SpinnerProps {
  size?: SpinnerSize;
  label?: string;
  className?: string;
}

const SIZE_CLASSES: Record<SpinnerSize, string> = {
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-7 w-7",
};

export function Spinner({
  size = "md",
  label = "Loading",
  className = "",
}: SpinnerProps) {
  return (
    <span
      role="status"
      aria-label={label}
      className={`inline-flex items-center gap-2 text-[var(--color-brand-cyan)] ${className}`}
    >
      <Loader2 className={`animate-spin ${SIZE_CLASSES[size]}`} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}
