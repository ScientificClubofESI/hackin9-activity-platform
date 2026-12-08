import { Spinner } from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";

export default function TechLoading() {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 py-12">
      <Spinner size="lg" label={UI_TEXT.common.loading} />
      <p className="text-[var(--text-sm)] font-medium text-[var(--color-text-muted)]">
        {UI_TEXT.common.loading}
      </p>
    </div>
  );
}
