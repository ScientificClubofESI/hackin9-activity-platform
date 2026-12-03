import { TechTodoPage } from "@/components/tech/TechTodoPage";
import { UI_TEXT } from "@/lib/i18n";

export default function TechCorrectionsPage() {
  return (
    <TechTodoPage
      title={UI_TEXT.tech.stubs.correctionsTitle}
      description={UI_TEXT.tech.stubs.correctionsDesc}
      todoDetails="TODO: Implement single-transaction cancellation (status='cancelled', cancelled_by, cancelled_at) and replacement insert (replaces_id) enforced by trg_pm_non_negative."
    />
  );
}
