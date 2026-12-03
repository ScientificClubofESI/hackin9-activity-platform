import { TechTodoPage } from "@/components/tech/TechTodoPage";
import { UI_TEXT } from "@/lib/i18n";

export default function TechPurchasesPage() {
  return (
    <TechTodoPage
      title={UI_TEXT.tech.stubs.purchasesTitle}
      description={UI_TEXT.tech.stubs.purchasesDesc}
      todoDetails="TODO: Implement slot selection (exclusive, 45 HP), random draw for remaining teams, and extra-time tier upgrades using Postgres transactions."
    />
  );
}
