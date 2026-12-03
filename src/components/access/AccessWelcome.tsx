import { Badge, renderHighlightedText } from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";

export interface AccessWelcomeProps {
  eventName: string;
}

/**
 * Centered welcome header shown above the access sign-in card.
 * Driven strictly by centralized i18n copy, product name, config event name,
 * and theme typography/spacing tokens.
 */
export function AccessWelcome({ eventName }: AccessWelcomeProps) {
  return (
    <div className="space-y-[var(--space-3)] text-center">
      <p className="text-[var(--text-xs)] font-bold uppercase tracking-widest text-highlight">
        {UI_TEXT.access.welcomeEyebrow(eventName)}
      </p>

      <h1 className="text-[var(--text-xl)] font-bold leading-tight tracking-tight text-[var(--color-text-primary)] sm:text-[var(--text-2xl)]">
        {renderHighlightedText(UI_TEXT.access.welcomeHeadline)}
      </h1>

      <p className="mx-auto max-w-[52ch] text-[var(--text-sm)] leading-relaxed text-[var(--color-text-muted)] sm:text-[var(--text-base)]">
        {UI_TEXT.access.welcomeBody}
      </p>

      <div className="flex flex-wrap items-center justify-center gap-[var(--space-2)] pt-[var(--space-1)]">
        {UI_TEXT.access.welcomeKeywords.map((keyword) => (
          <Badge key={keyword} variant="muted">
            {keyword}
          </Badge>
        ))}
      </div>
    </div>
  );
}
