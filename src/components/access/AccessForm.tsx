"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound } from "lucide-react";
import {
  Alert,
  BrandLogo,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
} from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";

export interface AccessFormProps {
  eventName: string;
  technicalTeamLabel: string;
  teamLabel: string;
  codeLength: number;
  teams: Array<{ number: number; name: string }>;
}

export function AccessForm({
  eventName,
  technicalTeamLabel,
  teamLabel,
  codeLength,
  teams,
}: AccessFormProps) {
  const router = useRouter();
  const [target, setTarget] = useState<string>("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!target) {
      setError(UI_TEXT.access.roleSelectPlaceholder);
      return;
    }

    const parsedTarget = target === "tech" ? "tech" : Number(target);
    if (
      parsedTarget !== "tech" &&
      (!Number.isInteger(parsedTarget) || parsedTarget <= 0)
    ) {
      setError(UI_TEXT.access.roleSelectPlaceholder);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: parsedTarget,
          code: code.trim(),
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        role?: "team" | "tech";
      };

      if (!res.ok) {
        setError(payload.error ?? UI_TEXT.access.invalidCodeError);
        return;
      }

      if (payload.role === "tech") {
        router.push("/tech/ranking");
      } else {
        router.push("/team");
      }
      router.refresh();
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-8">
      <div className="mb-6 flex flex-col items-center gap-2 text-center">
        <BrandLogo variant="textual" height={42} />
        <p className="text-sm font-bold text-[var(--color-text-muted)]">
          {eventName}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{UI_TEXT.access.title}</CardTitle>
          <CardDescription>{UI_TEXT.access.subtitle}</CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Select
            label={UI_TEXT.access.roleSelectLabel}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            required
          >
            <option value="">{UI_TEXT.access.roleSelectPlaceholder}</option>
            <option value="tech" className="capitalize">
              {technicalTeamLabel}
            </option>
            {teams.map((team) => (
              <option key={team.number} value={String(team.number)}>
                {`${teamLabel} ${team.number} — ${team.name}`}
              </option>
            ))}
          </Select>

          <Input
            label={UI_TEXT.access.codeLabel}
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={UI_TEXT.access.codePlaceholder}
            maxLength={codeLength}
            value={code}
            onChange={(e) =>
              setCode(e.target.value.replace(/\D/g, "").slice(0, codeLength))
            }
            required
          />

          {error ? <Alert variant="error">{error}</Alert> : null}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            loading={submitting}
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            <span>
              {submitting ? UI_TEXT.access.signingIn : UI_TEXT.access.submitButton}
            </span>
          </Button>
        </form>
      </Card>
    </main>
  );
}
