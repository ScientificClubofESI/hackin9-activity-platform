"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogoutButton, PublicShell } from "@/components/shells";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Input,
  PageContainer,
  startNavigationProgress,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  formatDefaultTeamName,
} from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import {
  normalizeTeamName,
  TEAM_NAME_MAX_LENGTH,
  unicodeCodePointLength,
  validateTeamNameFormat,
} from "@/lib/teams/nameValidation";

export interface TeamSetupFormProps {
  teamNumber: number;
  defaultNameTemplate?: string;
  previewOnly?: boolean;
  inlinePreview?: boolean;
}

export function TeamSetupForm({
  teamNumber,
  defaultNameTemplate = DEFAULT_TEAM_NAME_TEMPLATE,
  previewOnly = false,
  inlinePreview = false,
}: TeamSetupFormProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [previewConfirmedName, setPreviewConfirmedName] = useState<string | null>(
    null,
  );

  const normalized = normalizeTeamName(name);
  const charCount = unicodeCodePointLength(normalized);
  const overLimit = charCount > TEAM_NAME_MAX_LENGTH;
  const placeholderBadge = formatDefaultTeamName(teamNumber, defaultNameTemplate);

  function handleContinue(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setPreviewConfirmedName(null);

    const check = validateTeamNameFormat(name);
    if (!check.ok) {
      setError(check.error);
      return;
    }

    setConfirmOpen(true);
  }

  async function handleConfirm() {
    if (submitting) return;
    const check = validateTeamNameFormat(name);
    if (!check.ok) {
      setConfirmOpen(false);
      setError(check.error);
      return;
    }

    if (previewOnly) {
      setConfirmOpen(false);
      setPreviewConfirmedName(check.normalizedName);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch("/api/team/name", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: check.normalizedName }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!res.ok) {
        setConfirmOpen(false);
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        setSubmitting(false);
        return;
      }

      startNavigationProgress();
      setConfirmOpen(false);
      router.replace("/team");
      router.refresh();
    } catch {
      setConfirmOpen(false);
      setError(UI_TEXT.common.unexpectedError);
      setSubmitting(false);
    }
  }

  const formContent = (
    <>
      <div className="w-full space-y-[var(--space-4)]">
        <Card className="w-full">
          <form onSubmit={handleContinue} className="space-y-[var(--space-4)]">
            <div className="space-y-[var(--space-2)]">
              <Badge variant="muted">{placeholderBadge}</Badge>
              <h1 className="text-[var(--text-xl)] font-semibold leading-[var(--leading-snug)] tracking-[var(--tracking-heading)] text-[var(--color-text-primary)] sm:text-[var(--text-2xl)]">
                Choose your team name
              </h1>
              <p className="text-[var(--text-sm)] text-[var(--color-text-muted)]">
                Enter your official team name before accessing your dashboard.
              </p>
            </div>

            <Input
              id={`team-setup-name-${teamNumber}${inlinePreview ? "-preview" : ""}`}
              label="Team name"
              labelAddon={
                <span
                  aria-live="polite"
                  className={`text-[var(--text-xs)] tabular-nums ${
                    overLimit
                      ? "font-semibold text-[var(--color-danger-border)]"
                      : "text-[var(--color-text-muted)]"
                  }`}
                >
                  {charCount}/{TEAM_NAME_MAX_LENGTH}
                </span>
              }
              dir="auto"
              autoFocus={!previewOnly && !inlinePreview}
              placeholder="e.g. Pioneers"
              value={name}
              disabled={submitting}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              hint="2–30 characters (letters, numbers, spaces, or - _ . ' & !). Cannot be edited once confirmed."
            />

            {error ? <Alert variant="error">{error}</Alert> : null}
            {previewConfirmedName ? (
              <Alert variant="success">
                Preview: &ldquo;<span dir="auto">{previewConfirmedName}</span>&rdquo;
                would be saved and redirect to /team.
              </Alert>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              loading={submitting}
            >
              Continue
            </Button>
          </form>
        </Card>

        {!previewOnly ? (
          <div className="flex justify-center">
            <LogoutButton />
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => {
          if (!submitting) setConfirmOpen(false);
        }}
        onConfirm={handleConfirm}
        title="Confirm team name"
        message={`Your team name will be ${normalized}. Confirm?`}
        cancelLabel="Edit"
        confirmLabel="Confirm"
        loading={submitting}
      />
    </>
  );

  if (inlinePreview) {
    return (
      <PageContainer variant="narrow" className="py-[var(--space-6)]">
        {formContent}
      </PageContainer>
    );
  }

  return <PublicShell>{formContent}</PublicShell>;
}
