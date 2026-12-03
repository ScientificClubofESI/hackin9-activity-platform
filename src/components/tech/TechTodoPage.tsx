import {
  Alert,
  Badge,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";

export function TechTodoPage({
  title,
  description,
  todoDetails,
}: {
  title: string;
  description: string;
  todoDetails: string;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          <Badge variant="muted">{UI_TEXT.tech.activities.stubBadge}</Badge>
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <Alert variant="info">
        <p className="font-bold text-[var(--color-text-primary)]">
          {UI_TEXT.common.todoNotice}
        </p>
        <p className="mt-1 text-[var(--text-xs)]">{todoDetails}</p>
      </Alert>
    </Card>
  );
}
