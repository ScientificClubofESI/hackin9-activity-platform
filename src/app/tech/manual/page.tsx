import { TechTodoPage } from "@/components/tech/TechTodoPage";
import { UI_TEXT } from "@/lib/i18n";

export default function TechManualPage() {
  return (
    <TechTodoPage
      title={UI_TEXT.tech.stubs.manualTitle}
      description={UI_TEXT.tech.stubs.manualDesc}
      todoDetails="TODO: Implement manual point_movements entry (kind='manual') with activity selector or custom label, organizer attribution, and non-negative balance check."
    />
  );
}
