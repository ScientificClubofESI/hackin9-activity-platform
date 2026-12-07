"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PublicShell } from "@/components/shells";
import {
  Alert,
  Button,
  Card,
  Input,
  Select,
  startNavigationProgress,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import { TECHNICAL_PASSWORD_MAX_LENGTH } from "@/lib/auth/technicalPassword";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  formatRoleLabel,
  formatTeamLabel,
} from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { type BroadcastEventName } from "@/lib/supabase/realtimeChannel";
import { sharedRealtimeHub } from "@/lib/supabase/realtimeClient";

export interface AccessFormProps {
  technicalTeamLabel: string;
  codeLength: number;
  defaultNameTemplate?: string;
  teams: Array<{ number: number; name: string }>;
}

export function AccessForm({
  technicalTeamLabel,
  codeLength,
  defaultNameTemplate = DEFAULT_TEAM_NAME_TEMPLATE,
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

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      return sharedRealtimeHub.subscribe({
        events: new Set<BroadcastEventName>(["ranking_updated"]),
        onEvent: () => router.refresh(),
        onReconnect: () => router.refresh(),
        onStatusChange: () => undefined,
      });
    } catch {
      return undefined;
    }
  }, [router]);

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
        needsSetup?: boolean;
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
      } else if (payload.needsSetup) {
        router.push("/team/setup");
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

  const isTechTarget = target === "tech";
  const sortedTeams = [...teams].sort((a, b) => a.number - b.number);
  const resolvedTechLabel = formatRoleLabel(
    technicalTeamLabel,
    UI_TEXT.access.technicalTeamLabel,
  );

  return (
    <PublicShell>
      <h1 className="sr-only">{UI_TEXT.access.title}</h1>

      <Card className="w-full">
        <form
          aria-label={UI_TEXT.access.title}
          onSubmit={handleSubmit}
          className="space-y-[var(--space-4)]"
        >
          <Select
            label={UI_TEXT.access.roleSelectLabel}
            placeholder={UI_TEXT.access.roleSelectPlaceholder}
            value={target}
            onChange={(e) => {
              const next = e.target.value;
              if (next !== target) {
                setTarget(next);
                setCode("");
                setError(null);
              }
            }}
            disabled={submitting}
            required
          >
            {sortedTeams.map((team) => (
              <option
                key={team.number}
                value={String(team.number)}
                dir="auto"
              >
                {formatTeamLabel(team.number, team.name, defaultNameTemplate)}
              </option>
            ))}
            <option value="tech">{resolvedTechLabel}</option>
          </Select>

          <Input
            ref={codeInputRef}
            label={
              isTechTarget
                ? UI_TEXT.access.techPasswordLabel
                : UI_TEXT.access.codeLabel
            }
            type="password"
            inputMode={isTechTarget ? "text" : "numeric"}
            autoComplete={isTechTarget ? "current-password" : "one-time-code"}
            placeholder={
              isTechTarget
                ? UI_TEXT.access.techPasswordPlaceholder
                : UI_TEXT.access.codePlaceholder
            }
            maxLength={isTechTarget ? TECHNICAL_PASSWORD_MAX_LENGTH : codeLength}
            value={code}
            disabled={submitting}
            onChange={(e) =>
              setCode(
                isTechTarget
                  ? e.target.value
                  : e.target.value.replace(/\D/g, "").slice(0, codeLength),
              )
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
    </PublicShell>
  );
}
