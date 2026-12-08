"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Ban, Lock } from "lucide-react";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Counter,
  EmptyState,
  Select,
  Switch,
  Table,
  type SelectOption,
  type TableColumn,
} from "@/components/ui";
import { formatAlgiersTime, formatTeamLabel } from "@/lib/formatters";
import { apiFetch } from "@/lib/api/client";
import { UI_TEXT } from "@/lib/i18n";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import type {
  TransferHistoryItem,
  TransfersSnapshot,
} from "@/lib/transfers/transfersState";

export interface TransfersViewProps {
  initialSnapshot: TransfersSnapshot;
  currencyShort: string;
  previewOnly?: boolean;
}

export function TransfersView({
  initialSnapshot,
  currencyShort,
  previewOnly = false,
}: TransfersViewProps) {
  const { organizer } = useOrganizer();
  const previewSeqRef = useRef(1);
  const [snapshot, setSnapshot] = useState<TransfersSnapshot>(initialSnapshot);

  const [buyerTeam, setBuyerTeam] = useState<string>("");
  const [sellerTeam, setSellerTeam] = useState<string>("");
  const [amount, setAmount] = useState<number>(initialSnapshot.config.minAmount);
  const [digitPosition, setDigitPosition] = useState<number | null>(
    initialSnapshot.config.digitPositions[0] ?? 1,
  );
  const [digitVerified, setDigitVerified] = useState<boolean>(false);

  const [confirmOpen, setConfirmOpen] = useState<boolean>(false);
  const [duplicateConfirmOpen, setDuplicateConfirmOpen] =
    useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<TransferHistoryItem | null>(
    null,
  );
  const [cancelling, setCancelling] = useState<boolean>(false);

  const cfg = snapshot.config;
  const effectiveOrganizer = previewOnly
    ? organizer || "Organizer Preview"
    : organizer;

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch("/api/tech/transfers", { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as TransfersSnapshot;
      setSnapshot(next);
    } catch {
      // Non-fatal background refresh error
    }
  }, [previewOnly]);

  useRealtimeChannel({
    enabled: !previewOnly,
    events: ["ranking_updated"],
    onEvent: () => {
      void refresh();
    },
    onSync: () => {
      void refresh();
    },
  });

  const buyerObj = snapshot.teams.find(
    (t) => String(t.teamNumber) === buyerTeam,
  );
  const sellerObj = snapshot.teams.find(
    (t) => String(t.teamNumber) === sellerTeam,
  );

  const buyerOptions: SelectOption[] = useMemo(
    () =>
      snapshot.teams.map((t) => ({
        value: String(t.teamNumber),
        label: `${formatTeamLabel(t.teamNumber, t.teamName)} (${t.balance} ${currencyShort})`,
      })),
    [currencyShort, snapshot.teams],
  );

  const sellerOptions: SelectOption[] = useMemo(
    () =>
      snapshot.teams
        .filter((t) => String(t.teamNumber) !== buyerTeam)
        .map((t) => ({
          value: String(t.teamNumber),
          label: `${formatTeamLabel(t.teamNumber, t.teamName)} (${t.balance} ${currencyShort})`,
        })),
    [buyerTeam, currencyShort, snapshot.teams],
  );

  const hasValidAmount = Number.isInteger(amount) && amount >= cfg.minAmount;
  const hasSufficientBalance = Boolean(buyerObj && buyerObj.balance >= amount);
  const canRecord =
    cfg.enabled &&
    Boolean(buyerObj) &&
    Boolean(sellerObj) &&
    buyerObj?.teamNumber !== sellerObj?.teamNumber &&
    hasValidAmount &&
    hasSufficientBalance &&
    digitPosition !== null &&
    cfg.digitPositions.includes(digitPosition) &&
    digitVerified &&
    (previewOnly || Boolean(organizer.trim()));

  async function submitTransfer(confirmDuplicate: boolean) {
    if (!buyerObj || !sellerObj || digitPosition === null) return;

    if (previewOnly) {
      const hasDuplicate = snapshot.transfers.some(
        (t) =>
          t.status === "active" &&
          t.buyerTeam === buyerObj.teamNumber &&
          t.sellerTeam === sellerObj.teamNumber &&
          t.digitPosition === digitPosition,
      );
      if (hasDuplicate && !confirmDuplicate) {
        setConfirmOpen(false);
        setDuplicateConfirmOpen(true);
        return;
      }

      const now = new Date().toISOString();
      const nextId = previewSeqRef.current++;
      setSnapshot((prev) => ({
        ...prev,
        teams: prev.teams.map((t) => {
          if (t.teamNumber === buyerObj.teamNumber) {
            return { ...t, balance: t.balance - amount };
          }
          if (t.teamNumber === sellerObj.teamNumber) {
            return { ...t, balance: t.balance + amount };
          }
          return t;
        }),
        transfers: [
          {
            transferId: `preview-${nextId}`,
            movementId: nextId,
            createdAt: now,
            buyerTeam: buyerObj.teamNumber,
            buyerName: buyerObj.teamName,
            sellerTeam: sellerObj.teamNumber,
            sellerName: sellerObj.teamName,
            amount,
            digitPosition,
            organizer: effectiveOrganizer,
            status: "active",
            cancelledBy: null,
            cancelledAt: null,
          },
          ...prev.transfers,
        ],
      }));
      setConfirmOpen(false);
      setDuplicateConfirmOpen(false);
      setSuccess(
        `Recorded exchange: ${formatTeamLabel(buyerObj.teamNumber, buyerObj.teamName)} paid ${amount} ${currencyShort} to ${formatTeamLabel(sellerObj.teamNumber, sellerObj.teamName)} for digit #${digitPosition}.`,
      );
      setBuyerTeam("");
      setSellerTeam("");
      setAmount(cfg.minAmount);
      setDigitVerified(false);
      return;
    }

    if (!organizer.trim()) {
      setError(UI_TEXT.tech.organizerRequired);
      setConfirmOpen(false);
      setDuplicateConfirmOpen(false);
      return;
    }

    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await apiFetch("/api/tech/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buyerTeam: buyerObj.teamNumber,
          sellerTeam: sellerObj.teamNumber,
          amount,
          digitPosition,
          digitVerified,
          organizer,
          confirmDuplicate,
        }),
      });
      const data = (await res.json()) as {
        created?: boolean;
        duplicateWarning?: boolean;
        snapshot?: TransfersSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        setConfirmOpen(false);
        setDuplicateConfirmOpen(false);
        await refresh();
        return;
      }

      if (!data.created && data.duplicateWarning) {
        setConfirmOpen(false);
        setDuplicateConfirmOpen(true);
        return;
      }

      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      setConfirmOpen(false);
      setDuplicateConfirmOpen(false);
      setSuccess(
        `Recorded exchange: ${formatTeamLabel(buyerObj.teamNumber, buyerObj.teamName)} paid ${amount} ${currencyShort} to ${formatTeamLabel(sellerObj.teamNumber, sellerObj.teamName)} for digit #${digitPosition}.`,
      );
      setBuyerTeam("");
      setSellerTeam("");
      setAmount(cfg.minAmount);
      setDigitVerified(false);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
      setConfirmOpen(false);
      setDuplicateConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;

    if (previewOnly) {
      const buyerBal =
        snapshot.teams.find((t) => t.teamNumber === cancelTarget.buyerTeam)
          ?.balance ?? 0;
      const sellerBal =
        snapshot.teams.find((t) => t.teamNumber === cancelTarget.sellerTeam)
          ?.balance ?? 0;
      if (sellerBal - cancelTarget.amount < 0 || buyerBal + cancelTarget.amount < 0) {
        setError(
          "This change would make the team total negative. Correct the related spending first.",
        );
        setCancelTarget(null);
        return;
      }

      const now = new Date().toISOString();
      setSnapshot((prev) => ({
        ...prev,
        teams: prev.teams.map((t) => {
          if (t.teamNumber === cancelTarget.buyerTeam) {
            return { ...t, balance: t.balance + cancelTarget.amount };
          }
          if (t.teamNumber === cancelTarget.sellerTeam) {
            return { ...t, balance: t.balance - cancelTarget.amount };
          }
          return t;
        }),
        transfers: prev.transfers.map((tr) =>
          tr.transferId === cancelTarget.transferId
            ? {
                ...tr,
                status: "cancelled",
                cancelledBy: effectiveOrganizer,
                cancelledAt: now,
              }
            : tr,
        ),
      }));
      setCancelTarget(null);
      return;
    }

    if (!organizer.trim()) {
      setError(UI_TEXT.tech.organizerRequired);
      setCancelTarget(null);
      return;
    }

    setError(null);
    setSuccess(null);
    setCancelling(true);
    try {
      const res = await apiFetch("/api/tech/transfers/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          movementId: cancelTarget.movementId,
          organizer,
        }),
      });
      const data = (await res.json()) as {
        snapshot?: TransfersSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        await refresh();
        setCancelTarget(null);
        return;
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      setSuccess("Transfer cancelled on both sides.");
      setCancelTarget(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  }

  const columns: TableColumn<TransferHistoryItem>[] = [
    {
      key: "time",
      header: "Time",
      cell: (row) => (
        <span
          className={`tabular-nums ${
            row.status === "cancelled"
              ? "line-through text-[var(--color-text-muted)]"
              : "text-[var(--color-text-muted)]"
          }`}
        >
          {formatAlgiersTime(row.createdAt)}
        </span>
      ),
    },
    {
      key: "buyer",
      header: "Buyer",
      cell: (row) => (
        <span
          className={`font-medium ${
            row.status === "cancelled"
              ? "line-through text-[var(--color-text-muted)]"
              : "text-[var(--color-text-primary)]"
          }`}
        >
          {formatTeamLabel(row.buyerTeam, row.buyerName)}
        </span>
      ),
    },
    {
      key: "seller",
      header: "Seller",
      cell: (row) => (
        <span
          className={`font-medium ${
            row.status === "cancelled"
              ? "line-through text-[var(--color-text-muted)]"
              : "text-[var(--color-text-primary)]"
          }`}
        >
          {formatTeamLabel(row.sellerTeam, row.sellerName)}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      cell: (row) => (
        <Badge
          variant={row.status === "cancelled" ? "muted" : "open"}
          className="tabular-nums"
        >
          {`${row.amount} ${currencyShort}`}
        </Badge>
      ),
    },
    {
      key: "digit",
      header: "Digit position",
      cell: (row) => (
        <Badge variant={row.status === "cancelled" ? "muted" : "cyan"}>
          {`Digit ${row.digitPosition}`}
        </Badge>
      ),
    },
    {
      key: "organizer",
      header: "Organizer",
      cell: (row) => (
        <div className="space-y-0.5 text-[var(--text-xs)]">
          <p className="text-[var(--color-text-primary)]">{row.organizer}</p>
          {row.status === "cancelled" ? (
            <p className="text-[var(--color-danger-border)]">
              {`Cancelled by ${row.cancelledBy ?? "—"} at ${formatAlgiersTime(row.cancelledAt)}`}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "cancel",
      header: "Cancel",
      align: "right",
      cell: (row) =>
        row.status === "active" ? (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={cancelling || (!previewOnly && !organizer.trim())}
            onClick={() => setCancelTarget(row)}
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cancel</span>
          </Button>
        ) : (
          <Badge variant="danger">Cancelled</Badge>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="mb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ArrowLeftRight
                className="h-5 w-5 text-[var(--color-brand-cyan)]"
                aria-hidden="true"
              />
              <CardTitle>HP Transfers</CardTitle>
              <Badge variant={cfg.enabled ? "open" : "closed"}>
                {cfg.enabled ? "Enabled" : "Disabled"}
              </Badge>
            </div>
          </div>
          <CardDescription>
            Record negotiated HP exchanges between two teams for one Secret Card
            digit position.
          </CardDescription>
        </CardHeader>
      </Card>

      {!previewOnly && cfg.enabled && !organizer.trim() ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      {error ? <Alert variant="error">{error}</Alert> : null}
      {success ? <Alert variant="success">{success}</Alert> : null}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {!cfg.enabled ? (
          <Card className="lg:col-span-5">
            <EmptyState
              icon={<Lock className="h-7 w-7" aria-hidden="true" />}
              title="Transfers are disabled"
              description="HP transfers are turned off in event configuration. No new exchanges can be recorded."
            />
          </Card>
        ) : (
          <Card className="lg:col-span-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!canRecord) return;
                setError(null);
                setSuccess(null);
                setConfirmOpen(true);
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <Select
                label="Buyer"
                placeholder="Select buyer team..."
                options={buyerOptions}
                value={buyerTeam}
                disabled={submitting || (!previewOnly && !organizer.trim())}
                onChange={(e) => {
                  const nextBuyer = e.target.value;
                  setBuyerTeam(nextBuyer);
                  if (sellerTeam === nextBuyer) {
                    setSellerTeam("");
                  }
                }}
              />

              <Select
                label="Seller"
                placeholder="Select seller team..."
                options={sellerOptions}
                value={sellerTeam}
                disabled={submitting || (!previewOnly && !organizer.trim())}
                onChange={(e) => setSellerTeam(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <Counter
                label={`Amount (${currencyShort})`}
                value={amount}
                min={cfg.minAmount}
                disabled={submitting || (!previewOnly && !organizer.trim())}
                onChange={setAmount}
              />

              <div className="space-y-1.5">
                <span className="block text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]">
                  Digit position
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {cfg.digitPositions.map((pos) => (
                    <Button
                      key={pos}
                      type="button"
                      size="md"
                      variant={digitPosition === pos ? "primary" : "secondary"}
                      disabled={submitting}
                      onClick={() => setDigitPosition(pos)}
                    >
                      {pos}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            <Switch
              label="Digit verified"
              description="Check the digit in the secret config file before ticking"
              checked={digitVerified}
              disabled={submitting || (!previewOnly && !organizer.trim())}
              onChange={setDigitVerified}
            />

            {buyerObj && sellerObj && hasValidAmount ? (
              <Alert variant={hasSufficientBalance ? "info" : "warning"}>
                {`Buyer ${buyerObj.teamNumber} (${buyerObj.teamName}) pays ${amount} ${currencyShort} to seller ${sellerObj.teamNumber} (${sellerObj.teamName}). Buyer balance: ${buyerObj.balance} -> ${buyerObj.balance - amount}. Seller balance: ${sellerObj.balance} -> ${sellerObj.balance + amount}.${
                  !hasSufficientBalance ? " Insufficient buyer balance." : ""
                }`}
              </Alert>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
                loadingText="Recording..."
                disabled={!canRecord}
              >
                Record transfer
              </Button>
            </div>
            </form>
          </Card>
        )}

        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Recorded Transfers</CardTitle>
            <CardDescription>
              Each row represents both paired movements (buyer debit and seller
              credit). Cancelling cancels both sides together.
            </CardDescription>
          </CardHeader>

          {snapshot.transfers.length === 0 ? (
            <EmptyState
              title="No transfers recorded yet"
              description="Completed HP exchanges will appear here."
            />
          ) : (
            <Table<TransferHistoryItem>
              rows={snapshot.transfers}
              getRowKey={(row) => row.transferId}
              columns={columns}
              caption="Recorded HP transfers"
            />
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => {
          if (!submitting) setConfirmOpen(false);
        }}
        onConfirm={() => void submitTransfer(false)}
        loading={submitting}
        variant="primary"
        title="Confirm HP transfer?"
        message={
          buyerObj && sellerObj && digitPosition !== null
            ? `Buyer ${formatTeamLabel(buyerObj.teamNumber, buyerObj.teamName)} pays ${amount} ${currencyShort} to seller ${formatTeamLabel(sellerObj.teamNumber, sellerObj.teamName)} for digit position ${digitPosition}.`
            : "Confirm this transfer?"
        }
        confirmLabel="Confirm transfer"
      />

      <ConfirmDialog
        open={duplicateConfirmOpen}
        onClose={() => {
          if (!submitting) setDuplicateConfirmOpen(false);
        }}
        onConfirm={() => void submitTransfer(true)}
        loading={submitting}
        variant="danger"
        title="Duplicate digit exchange warning"
        message={
          buyerObj && sellerObj && digitPosition !== null
            ? `${formatTeamLabel(buyerObj.teamNumber, buyerObj.teamName)} already has an active transfer for digit ${digitPosition} from ${formatTeamLabel(sellerObj.teamNumber, sellerObj.teamName)}. Record this exchange anyway?`
            : "A duplicate exchange exists. Record anyway?"
        }
        confirmLabel="Yes, record anyway"
      />

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => {
          if (!cancelling) setCancelTarget(null);
        }}
        onConfirm={() => void handleConfirmCancel()}
        loading={cancelling}
        variant="danger"
        title="Cancel paired transfer?"
        message={
          cancelTarget
            ? `This cancels both movements (${cancelTarget.amount} ${currencyShort} between ${formatTeamLabel(cancelTarget.buyerTeam, cancelTarget.buyerName)} and ${formatTeamLabel(cancelTarget.sellerTeam, cancelTarget.sellerName)}). Cancelled transfers remain blocked if the seller's total would go negative.`
            : ""
        }
        confirmLabel="Cancel transfer"
      />
    </div>
  );
}
