"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { Clock, Lock, ShoppingBag, Sparkles } from "lucide-react";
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
  Select,
  Table,
  Tabs,
  type SelectOption,
  type TableColumn,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { apiFetch } from "@/lib/api/client";
import { UI_TEXT } from "@/lib/i18n";
import {
  formatExtraTimeDuration,
  formatSlotStartTime,
} from "@/lib/purchases/formatters";
import type {
  PurchasesSnapshot,
  PurchaseTeamSummary,
  SlotEntry,
} from "@/lib/purchases/purchasesState";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";

export interface PurchasesViewProps {
  initialSnapshot: PurchasesSnapshot;
  currencyShort: string;
  previewOnly?: boolean;
}

export function PurchasesView({
  initialSnapshot,
  currencyShort,
  previewOnly = false,
}: PurchasesViewProps) {
  const { organizer } = useOrganizer();
  const [snapshot, setSnapshot] = useState<PurchasesSnapshot>(initialSnapshot);
  const [activeTab, setActiveTab] = useState<string>("slots");

  // Slots tab form & dialogs
  const [selectedSlotTeam, setSelectedSlotTeam] = useState<string>("");
  const [selectedSlotNumber, setSelectedSlotNumber] = useState<string>("");
  const [slotSubmitting, setSlotSubmitting] = useState(false);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [slotSuccess, setSlotSuccess] = useState<string | null>(null);
  const [closeSlotsOpen, setCloseSlotsOpen] = useState(false);
  const [closingSlots, setClosingSlots] = useState(false);

  // Extra time tab form & dialogs
  const [selectedTimeTeam, setSelectedTimeTeam] = useState<string>("");
  const [selectedTierSeconds, setSelectedTierSeconds] = useState<number | null>(
    null,
  );
  const [timeSubmitting, setTimeSubmitting] = useState(false);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [timeSuccess, setTimeSuccess] = useState<string | null>(null);
  const [closeTimeOpen, setCloseTimeOpen] = useState(false);
  const [closingTime, setClosingTime] = useState(false);

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch("/api/tech/purchases", { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as PurchasesSnapshot;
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

  const slotsOpen = snapshot.slotPurchasesStatus === "open";
  const timeOpen = snapshot.timePurchasesStatus === "open";

  const slotTeamObj = snapshot.teams.find(
    (t) => String(t.teamNumber) === selectedSlotTeam,
  );
  const freeSlots = useMemo(
    () => snapshot.slots.filter((s) => s.teamNumber === null),
    [snapshot.slots],
  );
  const selectedSlotObj = freeSlots.find(
    (s) => String(s.number) === selectedSlotNumber,
  );

  const unslottedTeams = useMemo(
    () => snapshot.teams.filter((t) => t.slotNumber === null),
    [snapshot.teams],
  );

  const timeTeamObj = snapshot.teams.find(
    (t) => String(t.teamNumber) === selectedTimeTeam,
  );
  const selectedTierObj =
    selectedTierSeconds !== null
      ? snapshot.tiers.find((t) => t.addedSeconds === selectedTierSeconds) ??
        null
      : null;

  const upgradeCost =
    timeTeamObj && selectedTierObj
      ? selectedTierObj.totalCost - timeTeamObj.extraTimePaid
      : null;

  const teamsWithExtraTimeCount = snapshot.teams.filter(
    (t) => t.extraSeconds > 0,
  ).length;

  async function handleBuySlot(e: React.FormEvent) {
    e.preventDefault();
    if (!slotsOpen || !slotTeamObj || !selectedSlotObj) return;

    if (previewOnly) {
      setSlotError(null);
      setSnapshot((prev) => ({
        ...prev,
        assignedSlotsCount: prev.assignedSlotsCount + 1,
        teams: prev.teams.map((t) =>
          t.teamNumber === slotTeamObj.teamNumber
            ? {
                ...t,
                balance: t.balance - prev.slotPrice,
                slotNumber: selectedSlotObj.number,
                slotOrigin: "purchase",
              }
            : t,
        ),
        slots: prev.slots.map((s) =>
          s.number === selectedSlotObj.number
            ? {
                ...s,
                teamNumber: slotTeamObj.teamNumber,
                teamName: slotTeamObj.teamName,
                origin: "purchase",
                assignedAt: new Date().toISOString(),
              }
            : s,
        ),
      }));
      setSlotSuccess(
        `${formatTeamLabel(slotTeamObj.teamNumber, slotTeamObj.teamName)} purchased slot #${selectedSlotObj.number}.`,
      );
      setSelectedSlotTeam("");
      setSelectedSlotNumber("");
      return;
    }

    if (!organizer.trim()) {
      setSlotError(UI_TEXT.tech.organizerRequired);
      return;
    }

    setSlotError(null);
    setSlotSuccess(null);
    setSlotSubmitting(true);

    try {
      const res = await apiFetch("/api/tech/purchases/slots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: slotTeamObj.teamNumber,
          slotNumber: selectedSlotObj.number,
          organizer,
        }),
      });
      const data = (await res.json()) as {
        snapshot?: PurchasesSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setSlotError(data.error ?? UI_TEXT.common.unexpectedError);
        await refresh();
        return;
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      setSlotSuccess(
        `${formatTeamLabel(slotTeamObj.teamNumber, slotTeamObj.teamName)} purchased slot #${selectedSlotObj.number} (${selectedSlotObj.startTime}) for ${snapshot.slotPrice} ${currencyShort}.`,
      );
      setSelectedSlotTeam("");
      setSelectedSlotNumber("");
    } catch {
      setSlotError(UI_TEXT.common.unexpectedError);
    } finally {
      setSlotSubmitting(false);
    }
  }

  async function handleCloseSlots() {
    if (previewOnly) {
      setSnapshot((prev) => ({ ...prev, slotPurchasesStatus: "closed" }));
      setCloseSlotsOpen(false);
      return;
    }

    if (!organizer.trim()) {
      setSlotError(UI_TEXT.tech.organizerRequired);
      setCloseSlotsOpen(false);
      return;
    }

    setSlotError(null);
    setClosingSlots(true);
    try {
      const res = await apiFetch("/api/tech/purchases/slots/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer }),
      });
      const data = (await res.json()) as {
        snapshot?: PurchasesSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setSlotError(data.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      setCloseSlotsOpen(false);
    } catch {
      setSlotError(UI_TEXT.common.unexpectedError);
    } finally {
      setClosingSlots(false);
    }
  }

  async function handleBuyExtraTime(e: React.FormEvent) {
    e.preventDefault();
    if (!timeOpen || !timeTeamObj || !selectedTierObj || upgradeCost === null) {
      return;
    }

    if (previewOnly) {
      setTimeError(null);
      setSnapshot((prev) => ({
        ...prev,
        teams: prev.teams.map((t) =>
          t.teamNumber === timeTeamObj.teamNumber
            ? {
                ...t,
                balance: t.balance - upgradeCost,
                extraSeconds: selectedTierObj.addedSeconds,
                extraTimePaid: selectedTierObj.totalCost,
              }
            : t,
        ),
      }));
      setTimeSuccess(
        `${formatTeamLabel(timeTeamObj.teamNumber, timeTeamObj.teamName)} upgraded to ${formatExtraTimeDuration(selectedTierObj.addedSeconds)} for ${upgradeCost} ${currencyShort}.`,
      );
      setSelectedTierSeconds(null);
      return;
    }

    if (!organizer.trim()) {
      setTimeError(UI_TEXT.tech.organizerRequired);
      return;
    }

    setTimeError(null);
    setTimeSuccess(null);
    setTimeSubmitting(true);

    try {
      const res = await apiFetch("/api/tech/purchases/time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: timeTeamObj.teamNumber,
          tierSeconds: selectedTierObj.addedSeconds,
          organizer,
        }),
      });
      const data = (await res.json()) as {
        snapshot?: PurchasesSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setTimeError(data.error ?? UI_TEXT.common.unexpectedError);
        await refresh();
        return;
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      setTimeSuccess(
        `${formatTeamLabel(timeTeamObj.teamNumber, timeTeamObj.teamName)} purchased ${formatExtraTimeDuration(selectedTierObj.addedSeconds)} for ${upgradeCost} ${currencyShort}.`,
      );
      setSelectedTierSeconds(null);
    } catch {
      setTimeError(UI_TEXT.common.unexpectedError);
    } finally {
      setTimeSubmitting(false);
    }
  }

  async function handleCloseTime() {
    if (previewOnly) {
      setSnapshot((prev) => ({ ...prev, timePurchasesStatus: "closed" }));
      setCloseTimeOpen(false);
      return;
    }

    if (!organizer.trim()) {
      setTimeError(UI_TEXT.tech.organizerRequired);
      setCloseTimeOpen(false);
      return;
    }

    setTimeError(null);
    setClosingTime(true);
    try {
      const res = await apiFetch("/api/tech/purchases/time/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer }),
      });
      const data = (await res.json()) as {
        snapshot?: PurchasesSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setTimeError(data.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      setCloseTimeOpen(false);
    } catch {
      setTimeError(UI_TEXT.common.unexpectedError);
    } finally {
      setClosingTime(false);
    }
  }

  const slotTeamOptions: SelectOption[] = snapshot.teams.map((t) => {
    const alreadyServed = t.slotNumber !== null;
    const lowBalance = t.balance < snapshot.slotPrice;
    const suffix = alreadyServed
      ? `Slot #${t.slotNumber}`
      : lowBalance
        ? `Insufficient balance`
        : "Eligible";
    return {
      value: String(t.teamNumber),
      label: `${formatTeamLabel(t.teamNumber, t.teamName)} (${t.balance} ${currencyShort} · ${suffix})`,
      disabled: alreadyServed || lowBalance,
    };
  });

  const freeSlotOptions: SelectOption[] = freeSlots.map((s) => ({
    value: String(s.number),
    label: `Slot #${s.number} · ${formatSlotStartTime(s.startTime)}`,
  }));

  const timeTeamOptions: SelectOption[] = snapshot.teams.map((t) => ({
    value: String(t.teamNumber),
    label: `${formatTeamLabel(t.teamNumber, t.teamName)} (${t.balance} ${currencyShort} · Current: ${formatExtraTimeDuration(t.extraSeconds)})`,
  }));

  const slotColumns: TableColumn<SlotEntry>[] = [
    {
      key: "slot",
      header: "Slot",
      cell: (row) => (
        <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
          {`#${row.number}`}
        </span>
      ),
    },
    {
      key: "time",
      header: "Time",
      cell: (row) => (
        <span className="tabular-nums text-[var(--color-text-primary)]">
          {formatSlotStartTime(row.startTime)}
        </span>
      ),
    },
    {
      key: "team",
      header: "Team",
      cell: (row) =>
        row.teamNumber !== null && row.teamName ? (
          <span className="font-medium text-[var(--color-text-primary)]">
            {formatTeamLabel(row.teamNumber, row.teamName)}
          </span>
        ) : (
          <span className="text-[var(--color-text-muted)]">—</span>
        ),
    },
    {
      key: "origin",
      header: "Origin",
      align: "right",
      cell: (row) => {
        if (row.origin === "purchase") {
          return <Badge variant="open">Purchased</Badge>;
        }
        if (row.origin === "draw") {
          return <Badge variant="cyan">Draw</Badge>;
        }
        return <Badge variant="muted">Free</Badge>;
      },
    },
  ];

  const timeColumns: TableColumn<PurchaseTeamSummary>[] = [
    {
      key: "team",
      header: "Team",
      cell: (row) => (
        <span className="font-medium text-[var(--color-text-primary)]">
          {formatTeamLabel(row.teamNumber, row.teamName)}
        </span>
      ),
    },
    {
      key: "tier",
      header: "Tier",
      cell: (row) =>
        row.extraSeconds > 0 ? (
          <Badge variant="cyan">
            {formatExtraTimeDuration(row.extraSeconds)}
          </Badge>
        ) : (
          <span className="text-[var(--color-text-muted)]">None</span>
        ),
    },
    {
      key: "paid",
      header: "Total paid",
      cell: (row) => (
        <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
          {`${row.extraTimePaid} ${currencyShort}`}
        </span>
      ),
    },
    {
      key: "balance",
      header: "Balance",
      align: "right",
      cell: (row) => (
        <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
          {`${row.balance} ${currencyShort}`}
        </span>
      ),
    },
  ];

  const tierSummaryText = snapshot.tiers
    .map(
      (t) =>
        `${formatExtraTimeDuration(t.addedSeconds)} (${t.totalCost} ${currencyShort})`,
    )
    .join(" · ");

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="mb-0">
          <div className="flex flex-wrap items-center gap-2">
            <ShoppingBag
              className="h-5 w-5 text-[var(--color-brand-cyan)]"
              aria-hidden="true"
            />
            <CardTitle>Purchases</CardTitle>
          </div>
          <CardDescription>
            Manage presentation slot purchases, the random slot draw, and extra
            presentation time tiers.
          </CardDescription>
        </CardHeader>
      </Card>

      {!previewOnly && !organizer.trim() ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      <Tabs
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel="Purchase sections"
        items={[
          {
            id: "slots",
            label: "Slots",
            content: (
              <div className="space-y-5">
                <Card>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[var(--text-base)] font-semibold text-[var(--color-text-primary)]">
                          Presentation Slots
                        </span>
                        <Badge variant={slotsOpen ? "open" : "closed"}>
                          {slotsOpen ? "Open" : "Closed"}
                        </Badge>
                        {snapshot.slotDrawDone ? (
                          <Badge variant="cyan">Draw completed</Badge>
                        ) : null}
                        <Badge variant="cyan" className="tabular-nums">
                          {`${snapshot.assignedSlotsCount}/${snapshot.totalSlotsCount} slots assigned`}
                        </Badge>
                      </div>
                      <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                        {`Price: ${snapshot.slotPrice} ${currencyShort} per slot · 1 slot per team · First purchase wins`}
                      </p>
                    </div>
                  </div>
                </Card>

                {slotError ? <Alert variant="error">{slotError}</Alert> : null}
                {slotSuccess ? (
                  <Alert variant="success">{slotSuccess}</Alert>
                ) : null}

                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
                  <div className="space-y-5 lg:col-span-5">
                    {slotsOpen ? (
                      <Card>
                        <form onSubmit={handleBuySlot} className="space-y-4">
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                        <Select
                          label="Team"
                          placeholder="Select team..."
                          options={slotTeamOptions}
                          value={selectedSlotTeam}
                          disabled={
                            slotSubmitting || (!previewOnly && !organizer.trim())
                          }
                          onChange={(e) => setSelectedSlotTeam(e.target.value)}
                        />
                        <Select
                          label="Free slot"
                          placeholder={
                            freeSlots.length === 0
                              ? "No free slots available"
                              : "Select free slot..."
                          }
                          options={freeSlotOptions}
                          value={selectedSlotNumber}
                          disabled={
                            freeSlots.length === 0 ||
                            slotSubmitting ||
                            (!previewOnly && !organizer.trim())
                          }
                          onChange={(e) => setSelectedSlotNumber(e.target.value)}
                        />
                      </div>

                      {slotTeamObj && selectedSlotObj ? (
                        <Alert variant="info">
                          {`${formatTeamLabel(slotTeamObj.teamNumber, slotTeamObj.teamName)} buys slot ${selectedSlotObj.number} (${selectedSlotObj.startTime}) for ${snapshot.slotPrice} ${currencyShort}. Balance: ${slotTeamObj.balance} -> ${slotTeamObj.balance - snapshot.slotPrice} ${currencyShort}.`}
                        </Alert>
                      ) : null}

                      <div className="flex justify-end">
                        <Button
                          type="submit"
                          variant="primary"
                          size="lg"
                          loading={slotSubmitting}
                          loadingText="Purchasing..."
                          disabled={
                            !slotTeamObj ||
                            !selectedSlotObj ||
                            (!previewOnly && !organizer.trim())
                          }
                        >
                          {`Buy slot (${snapshot.slotPrice} ${currencyShort})`}
                        </Button>
                      </div>
                    </form>
                  </Card>
                ) : null}

                    <Card>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-[var(--text-sm)] font-semibold text-[var(--color-text-primary)]">
                            Close purchases &amp; order wheel
                          </p>
                          <p className="max-w-[var(--layout-prose-max)] text-[var(--text-xs)] text-[var(--color-text-muted)]">
                            {slotsOpen
                              ? "Close slot purchases when sales end, then draw remaining positions on the live wheel."
                              : snapshot.slotDrawDone
                                ? "Slot purchases are closed and the presentation order draw is complete."
                                : `${unslottedTeams.length} team(s) without a slot and ${freeSlots.length} free slot(s) ready for the wheel.`}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="md"
                            disabled={
                              !slotsOpen ||
                              closingSlots ||
                              (!previewOnly && !organizer.trim())
                            }
                            onClick={() => setCloseSlotsOpen(true)}
                          >
                            <Lock className="h-4 w-4" aria-hidden="true" />
                            <span>Close slot purchases</span>
                          </Button>

                          {!slotsOpen ? (
                            <Link
                              href="/tech/evaluations/wheel"
                              className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-5 py-2.5 text-[var(--text-sm)] font-semibold text-[var(--color-text-dark)] transition-colors hover:brightness-95"
                            >
                              <span>Go to the wheel</span>
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    </Card>
                  </div>

                  <Card className="lg:col-span-7">
                    <Table<SlotEntry>
                      rows={snapshot.slots}
                      getRowKey={(row) => row.number}
                      columns={slotColumns}
                      caption="Presentation slots status"
                    />
                  </Card>
                </div>
              </div>
            ),
          },
          {
            id: "time",
            label: "Extra time",
            content: (
              <div className="space-y-5">
                <Card>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Clock
                        className="h-4 w-4 text-[var(--color-brand-cyan)]"
                        aria-hidden="true"
                      />
                      <span className="text-[var(--text-base)] font-semibold text-[var(--color-text-primary)]">
                        Extra Presentation Time
                      </span>
                      <Badge variant={timeOpen ? "open" : "closed"}>
                        {timeOpen ? "Open" : "Closed"}
                      </Badge>
                      <Badge variant="cyan" className="tabular-nums">
                        {`${teamsWithExtraTimeCount}/${snapshot.teams.length} teams upgraded`}
                      </Badge>
                    </div>
                    <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                      {`Tiers: ${tierSummaryText} · Upgrades pay the difference only · No downgrades`}
                    </p>
                  </div>
                </Card>

                {timeError ? <Alert variant="error">{timeError}</Alert> : null}
                {timeSuccess ? (
                  <Alert variant="success">{timeSuccess}</Alert>
                ) : null}

                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
                  <div className="space-y-5 lg:col-span-5">
                    {timeOpen ? (
                      <Card>
                        <form onSubmit={handleBuyExtraTime} className="space-y-4">
                          <Select
                            label="Team"
                            placeholder="Select team..."
                            options={timeTeamOptions}
                            value={selectedTimeTeam}
                            disabled={
                              timeSubmitting || (!previewOnly && !organizer.trim())
                            }
                            onChange={(e) => {
                              setSelectedTimeTeam(e.target.value);
                              setSelectedTierSeconds(null);
                            }}
                          />

                          <div className="space-y-2">
                            <span className="block text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]">
                              Select tier
                            </span>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
                          {snapshot.tiers.map((tier) => {
                            const ineligible =
                              !timeTeamObj ||
                              tier.addedSeconds <= timeTeamObj.extraSeconds;
                            const isSelected =
                              selectedTierSeconds === tier.addedSeconds;
                            return (
                              <Button
                                key={tier.addedSeconds}
                                type="button"
                                variant={isSelected ? "primary" : "secondary"}
                                size="lg"
                                disabled={ineligible || timeSubmitting}
                                onClick={() =>
                                  setSelectedTierSeconds(tier.addedSeconds)
                                }
                              >
                                <Sparkles className="h-4 w-4" aria-hidden="true" />
                                <span>
                                  {`${formatExtraTimeDuration(tier.addedSeconds)} · ${tier.totalCost} ${currencyShort}`}
                                </span>
                              </Button>
                            );
                          })}
                        </div>
                      </div>

                      {timeTeamObj &&
                      selectedTierObj &&
                      upgradeCost !== null ? (
                        <Alert
                          variant={
                            timeTeamObj.balance < upgradeCost
                              ? "warning"
                              : "info"
                          }
                        >
                          {`To pay: ${upgradeCost} ${currencyShort} (${
                            timeTeamObj.extraSeconds > 0
                              ? `upgrade from ${formatExtraTimeDuration(timeTeamObj.extraSeconds)}`
                              : "from None"
                          }). Balance: ${timeTeamObj.balance} -> ${timeTeamObj.balance - upgradeCost} ${currencyShort}${
                            timeTeamObj.balance < upgradeCost
                              ? " (insufficient balance)."
                              : "."
                          }`}
                        </Alert>
                      ) : null}

                      <div className="flex justify-end">
                        <Button
                          type="submit"
                          variant="primary"
                          size="lg"
                          loading={timeSubmitting}
                          loadingText="Purchasing..."
                          disabled={
                            !timeTeamObj ||
                            !selectedTierObj ||
                            upgradeCost === null ||
                            upgradeCost <= 0 ||
                            timeTeamObj.balance < upgradeCost ||
                            (!previewOnly && !organizer.trim())
                          }
                        >
                          {upgradeCost !== null
                            ? `Buy (${upgradeCost} ${currencyShort})`
                            : "Buy"}
                        </Button>
                      </div>
                    </form>
                  </Card>
                ) : null}

                    <Card>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-[var(--text-sm)] font-semibold text-[var(--color-text-primary)]">
                            Close extra time purchases
                          </p>
                          <p className="max-w-[var(--layout-prose-max)] text-[var(--text-xs)] text-[var(--color-text-muted)]">
                            {timeOpen
                              ? "Close extra time purchases before final presentations begin."
                              : "Extra time purchases are closed."}
                          </p>
                        </div>

                        <Button
                          type="button"
                          variant="secondary"
                          size="md"
                          disabled={
                            !timeOpen ||
                            closingTime ||
                            (!previewOnly && !organizer.trim())
                          }
                          onClick={() => setCloseTimeOpen(true)}
                        >
                          <Lock className="h-4 w-4" aria-hidden="true" />
                          <span>Close extra time purchases</span>
                        </Button>
                      </div>
                    </Card>
                  </div>

                  <Card className="lg:col-span-7">
                    <Table<PurchaseTeamSummary>
                      rows={snapshot.teams}
                      getRowKey={(row) => row.teamNumber}
                      columns={timeColumns}
                      caption="Team extra time tiers and balances"
                    />
                  </Card>
                </div>
              </div>
            ),
          },
        ]}
      />

      <ConfirmDialog
        open={closeSlotsOpen}
        onClose={() => {
          if (!closingSlots) setCloseSlotsOpen(false);
        }}
        onConfirm={() => void handleCloseSlots()}
        loading={closingSlots}
        variant="danger"
        title="Close slot purchases?"
        message="Closing slot purchases cannot be undone from the interface. No more slot purchases or slot purchase cancellations will be allowed, and the live order wheel will become available."
        confirmLabel="Close slot purchases"
      />

      <ConfirmDialog
        open={closeTimeOpen}
        onClose={() => {
          if (!closingTime) setCloseTimeOpen(false);
        }}
        onConfirm={() => void handleCloseTime()}
        loading={closingTime}
        variant="danger"
        title="Close extra time purchases?"
        message="Closing extra time purchases prevents further tier upgrades and prevents cancelling existing time purchase movements."
        confirmLabel="Close extra time purchases"
      />
    </div>
  );
}
