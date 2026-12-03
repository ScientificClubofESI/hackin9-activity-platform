"use client";

import { ArrowLeft, CheckCircle2 } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";

export interface ConfirmationEntry {
  teamNumber: number;
  teamName: string;
  resultSummary: string;
  statusLabel?: string;
  placeLabel?: string;
  points: number;
}

export interface ConfirmationScreenProps {
  title?: string;
  description?: string;
  resultHeader?: string;
  entries: ConfirmationEntry[];
  currencyShort: string;
  organizerName: string;
  submitting: boolean;
  error: string | null;
  onConfirm: () => void;
  onBack: () => void;
}

export function ConfirmationScreen({
  title = UI_TEXT.tech.activities.confirmScreenTitle,
  description = UI_TEXT.tech.activities.confirmScreenDesc,
  resultHeader = "Result",
  entries,
  currencyShort,
  organizerName,
  submitting,
  error,
  onConfirm,
  onBack,
}: ConfirmationScreenProps) {
  const missingOrganizer = !organizerName.trim();

  const showDetailedStatusAndPlace = entries.some(
    (entry) =>
      entry.statusLabel !== undefined || entry.placeLabel !== undefined,
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          {organizerName ? (
            <Badge variant="blue">
              {`${UI_TEXT.tech.organizerLabel}: ${organizerName}`}
            </Badge>
          ) : null}
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>

      <div className="space-y-4">
        <Table<ConfirmationEntry>
          rows={entries}
          getRowKey={(row) => row.teamNumber}
          caption={title}
          columns={[
            {
              key: "team",
              header: "Team",
              cell: (row) => (
                <span className="font-bold text-[var(--color-text-primary)]">
                  {formatTeamLabel(row.teamNumber, row.teamName)}
                </span>
              ),
            },
            ...(showDetailedStatusAndPlace
              ? [
                  {
                    key: "status",
                    header: "Status",
                    cell: (row: ConfirmationEntry) => (
                      <Badge
                        variant={
                          row.statusLabel === "Absent" ||
                          row.statusLabel === "Upcoming" ||
                          row.statusLabel === "Not arrived"
                            ? "closed"
                            : row.statusLabel === "Incomplete"
                              ? "cyan"
                              : "open"
                        }
                      >
                        {row.statusLabel ?? "—"}
                      </Badge>
                    ),
                  },
                  {
                    key: "place",
                    header: "Place",
                    cell: (row: ConfirmationEntry) =>
                      row.placeLabel && row.placeLabel !== "—" ? (
                        <Badge variant="cyan">{row.placeLabel}</Badge>
                      ) : (
                        <span className="text-[var(--color-text-muted)]">—</span>
                      ),
                  },
                ]
              : [
                  {
                    key: "result",
                    header: resultHeader,
                    cell: (row: ConfirmationEntry) => (
                      <span className="text-[var(--color-text-muted)]">
                        {row.resultSummary}
                      </span>
                    ),
                  },
                ]),
            {
              key: "points",
              header: "Points",
              align: "right",
              cell: (row) => (
                <Badge
                  variant={row.points > 0 ? "open" : "closed"}
                  className="tabular-nums"
                >
                  {`${row.points > 0 ? "+" : ""}${row.points} ${currencyShort}`}
                </Badge>
              ),
            },
          ]}
        />

        {missingOrganizer ? (
          <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
        ) : null}

        {error ? <Alert variant="error">{error}</Alert> : null}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={onBack}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{UI_TEXT.common.back}</span>
          </Button>

          <Button
            type="button"
            variant="primary"
            loading={submitting}
            disabled={submitting || missingOrganizer || entries.length === 0}
            onClick={onConfirm}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>
              {submitting
                ? UI_TEXT.tech.activities.submitting
                : UI_TEXT.tech.activities.confirmSubmit}
            </span>
          </Button>
        </div>
      </div>
    </Card>
  );
}
