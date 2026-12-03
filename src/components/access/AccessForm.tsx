"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound } from "lucide-react";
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
import { formatTeamLabel } from "@/lib/formatters";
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

  return (
    <PublicShell eventName={eventName}>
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
            disabled={submitting}
            required
          >
            <option value="">{UI_TEXT.access.roleSelectPlaceholder}</option>
            <option value="tech" className="capitalize">
              {technicalTeamLabel}
            </option>
            {teams.map((team) => (
              <option key={team.number} value={String(team.number)}>
                {formatTeamLabel(team.number, team.name)}
              </option>
            ))}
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
            loadingText={UI_TEXT.access.signingIn}
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            <span>{UI_TEXT.access.submitButton}</span>
          </Button>
        </form>
      </Card>
    </PublicShell>
  );
}
