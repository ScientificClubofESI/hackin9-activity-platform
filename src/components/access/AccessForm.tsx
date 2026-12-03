"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PublicShell } from "@/components/shells";
import {
  Alert,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  startNavigationProgress,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import { formatRoleLabel, formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";

export interface AccessFormProps {
  eventName: string;
  technicalTeamLabel: string;
  codeLength: number;
  teams: Array<{ number: number; name: string }>;
}

export function AccessForm({
  eventName,
  technicalTeamLabel,
  codeLength,
  teams,
}: AccessFormProps) {
  const router = useRouter();
  const [target, setTarget] = useState<string>("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const focusCodeAfterResetRef = useRef(false);

  useEffect(() => {
    if (!submitting && focusCodeAfterResetRef.current) {
      focusCodeAfterResetRef.current = false;
      codeInputRef.current?.focus();
    }
  }, [submitting]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) {
      return;
    }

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
      const res = await apiFetch("/api/auth/login", {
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
        setCode("");
        setError(payload.error ?? UI_TEXT.access.invalidCodeError);
        focusCodeAfterResetRef.current = true;
        setSubmitting(false);
        return;
      }

      // Keep submitting=true until the next route replaces this view.
      startNavigationProgress();
      if (payload.role === "tech") {
        router.push("/tech/ranking");
      } else {
        router.push("/team");
      }
      router.refresh();
    } catch {
      setCode("");
      setError(UI_TEXT.common.unexpectedError);
      focusCodeAfterResetRef.current = true;
      setSubmitting(false);
    }
  }

  const sortedTeams = [...teams].sort((a, b) => a.number - b.number);
  const resolvedTechLabel = formatRoleLabel(
    technicalTeamLabel,
    UI_TEXT.access.technicalTeamLabel,
  );

  return (
    <PublicShell>
      <div className="space-y-6">
        <div className="space-y-2 text-center">
          <h1 className="text-[var(--text-2xl)] font-bold leading-tight text-[var(--color-text-primary)]">
            {UI_TEXT.access.welcomeHeading}
          </h1>
          <p className="text-[var(--text-sm)] leading-relaxed text-[var(--color-text-muted)]">
            {UI_TEXT.access.welcomeBody(eventName)}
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
              placeholder={UI_TEXT.access.roleSelectPlaceholder}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              disabled={submitting}
              required
            >
              {sortedTeams.map((team) => (
                <option key={team.number} value={String(team.number)}>
                  {formatTeamLabel(team.number, team.name)}
                </option>
              ))}
              <option value="tech">{resolvedTechLabel}</option>
            </Select>

            <Input
              ref={codeInputRef}
              label={UI_TEXT.access.codeLabel}
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder={UI_TEXT.access.codePlaceholder}
              maxLength={codeLength}
              value={code}
              disabled={submitting}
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
              {submitting ? UI_TEXT.access.signingIn : UI_TEXT.access.submitButton}
            </Button>
          </form>
        </Card>
      </div>
    </PublicShell>
  );
}
