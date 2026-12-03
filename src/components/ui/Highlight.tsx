import type { ReactNode } from "react";

export interface HighlightProps {
  children: ReactNode;
  className?: string;
}

/**
 * Highlights key words inside headlines using the theme cyan accent class (.text-highlight).
 */
export function Highlight({ children, className = "" }: HighlightProps) {
  return (
    <span className={`text-highlight ${className}`.trim()}>{children}</span>
  );
}

/**
 * Parses `**word**` markup in centralized i18n strings into plain text and <Highlight> spans.
 */
export function renderHighlightedText(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts
    .filter((part) => part.length > 0)
    .map((part, index) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return <Highlight key={index}>{part.slice(2, -2)}</Highlight>;
      }
      return part;
    });
}
