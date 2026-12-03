import { TechTodoPage } from "@/components/tech/TechTodoPage";
import { UI_TEXT } from "@/lib/i18n";

export default function TechTransfersPage() {
  return (
    <TechTodoPage
      title={UI_TEXT.tech.stubs.transfersTitle}
      description={UI_TEXT.tech.stubs.transfersDesc}
      todoDetails="TODO: Implement paired debit/credit point_movements linked by transfer_id, related_team, and digit_position (1-4)."
    />
  );
}
