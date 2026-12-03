import {
  Badge,
  BrandLogo,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-8">
      <div className="mb-6 flex justify-center">
        <BrandLogo variant="textual" height={40} />
      </div>
      <Card>
        <CardHeader>
          <div className="mb-2">
            <Badge variant="cyan">{UI_TEXT.evaluationBar.barLabel}</Badge>
          </div>
          <CardTitle>{UI_TEXT.access.title}</CardTitle>
          <CardDescription>{UI_TEXT.access.subtitle}</CardDescription>
        </CardHeader>
        <p className="text-sm text-[var(--color-text-muted)]">
          {UI_TEXT.common.todoNotice}
        </p>
      </Card>
    </main>
  );
}
