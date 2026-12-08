"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  MoreVertical,
  Plus,
  Trash2,
} from "lucide-react";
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
  Input,
  Modal,
} from "@/components/ui";
import {
  ACTION_LABEL_MAX_CHARS,
  ACTION_LABEL_MIN_CHARS,
  ACTIVITY_NAME_MAX_CHARS,
  ACTIVITY_NAME_MIN_CHARS,
  buildCustomActivityDefinition,
  countCodePoints,
  DEFAULT_CUSTOM_ACTION_LABEL,
  hasNonDescendingRankingOrder,
  isActivityHidden,
  isCustomActivityRecord,
  MAX_CUSTOM_POINTS,
  MAX_SIMPLE_MAX_UNITS,
  normalizeActionLabel,
  normalizeActivityNameCompareKey,
  validateActionLabel,
  validateActivityName,
  type CustomActivitySpec,
} from "@/lib/activities/customValidation";
import {
  apiFetch,
  markLocalMutation,
  shouldSkipRealtimeEcho,
} from "@/lib/api/client";
import { UI_TEXT } from "@/lib/i18n";
import { formatActivityScale, RULE_TYPE_LABELS } from "@/lib/rules/format";
import type { CappedCounterParams, RankingParams, RuleType } from "@/lib/rules";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";

export interface HubActivityItem {
  id: string;
  name: string;
  sort_order: number;
  rule_type: RuleType;
  input_mode: string;
  params: Record<string, unknown>;
  min_points: number;
  max_points: number;
  status: "open";
  custom: boolean;
  hidden: boolean;
  hasRecords: boolean;
  recordedCount: number;
  totalTeams: number;
  screenReady: boolean;
}

export interface ActivitiesHubViewProps {
  currencyShort: string;
  initialActivities: HubActivityItem[];
  totalTeams: number;
  previewOnly?: boolean;
  initialModalMode?: "create" | "edit" | null;
}

type FormKind = "ranking" | "simple";

interface FormDraftState {
  name: string;
  kind: FormKind;
  place1: string;
  place2: string;
  place3: string;
  others: string;
  actionLabel: string;
  pointsPerSuccess: string;
  maxSuccesses: string;
}

function createEmptyDraft(): FormDraftState {
  return {
    name: "",
    kind: "ranking",
    place1: "20",
    place2: "15",
    place3: "10",
    others: "5",
    actionLabel: DEFAULT_CUSTOM_ACTION_LABEL,
    pointsPerSuccess: "5",
    maxSuccesses: "1",
  };
}

function draftFromActivity(act: HubActivityItem): FormDraftState {
  if (act.rule_type === "ranking") {
    const p = act.params as Partial<RankingParams>;
    const podium = Array.isArray(p.podium_points) ? p.podium_points : [20, 15, 10];
    return {
      name: act.name,
      kind: "ranking",
      place1: String(podium[0] ?? 20),
      place2: String(podium[1] ?? 15),
      place3: String(podium[2] ?? 10),
      others: String(p.participation_points ?? 5),
      actionLabel: p.action_label?.trim() || DEFAULT_CUSTOM_ACTION_LABEL,
      pointsPerSuccess: "5",
      maxSuccesses: "1",
    };
  }

  const p = act.params as Partial<CappedCounterParams>;
  return {
    name: act.name,
    kind: "simple",
    place1: "20",
    place2: "15",
    place3: "10",
    others: "5",
    actionLabel: DEFAULT_CUSTOM_ACTION_LABEL,
    pointsPerSuccess: String(p.points_per_unit ?? 5),
    maxSuccesses: String(p.max_units ?? 1),
  };
}

function parseIntStrict(raw: string): number | null {
  if (!/^-?\d+$/.test(raw.trim())) return null;
  const num = Number(raw.trim());
  return Number.isSafeInteger(num) ? num : null;
}

function parseFormSpec(draft: FormDraftState): {
  spec: CustomActivitySpec;
  error: string | null;
} {
  if (draft.kind === "ranking") {
    const p1 = parseIntStrict(draft.place1);
    const p2 = parseIntStrict(draft.place2);
    const p3 = parseIntStrict(draft.place3);
    const others = parseIntStrict(draft.others);
    const nums = [p1, p2, p3, others];
    if (
      nums.some((n) => n === null || n < 0 || n > MAX_CUSTOM_POINTS)
    ) {
      return {
        spec: {
          kind: "ranking",
          place1: p1 ?? 0,
          place2: p2 ?? 0,
          place3: p3 ?? 0,
          others: others ?? 0,
          actionLabel: draft.actionLabel,
        },
        error: `Ranking points must be integers between 0 and ${MAX_CUSTOM_POINTS}.`,
      };
    }
    const labelCheck = validateActionLabel(draft.actionLabel);
    if (!labelCheck.ok) {
      return {
        spec: {
          kind: "ranking",
          place1: p1!,
          place2: p2!,
          place3: p3!,
          others: others!,
          actionLabel: draft.actionLabel,
        },
        error: labelCheck.error,
      };
    }
    return {
      spec: {
        kind: "ranking",
        place1: p1!,
        place2: p2!,
        place3: p3!,
        others: others!,
        actionLabel: labelCheck.normalized,
      },
      error: null,
    };
  }

  const perSuccess = parseIntStrict(draft.pointsPerSuccess);
  const maxSucc = parseIntStrict(draft.maxSuccesses);
  if (
    perSuccess === null ||
    perSuccess < 1 ||
    perSuccess > MAX_CUSTOM_POINTS
  ) {
    return {
      spec: {
        kind: "simple",
        pointsPerSuccess: perSuccess ?? 1,
        maxSuccesses: maxSucc ?? 1,
      },
      error: `Points per success must be an integer between 1 and ${MAX_CUSTOM_POINTS}.`,
    };
  }
  if (maxSucc === null || maxSucc < 1 || maxSucc > MAX_SIMPLE_MAX_UNITS) {
    return {
      spec: {
        kind: "simple",
        pointsPerSuccess: perSuccess,
        maxSuccesses: maxSucc ?? 1,
      },
      error: `Maximum successes per team must be an integer between 1 and ${MAX_SIMPLE_MAX_UNITS}.`,
    };
  }
  return {
    spec: {
      kind: "simple",
      pointsPerSuccess: perSuccess,
      maxSuccesses: maxSucc,
    },
    error: null,
  };
}

export function ActivitiesHubView({
  currencyShort,
  initialActivities,
  totalTeams: initialTotalTeams,
  previewOnly = false,
  initialModalMode = null,
}: ActivitiesHubViewProps) {
  const { organizer } = useOrganizer();
  const [activities, setActivities] =
    useState<HubActivityItem[]>(initialActivities);
  const [totalTeams, setTotalTeams] = useState(initialTotalTeams);
  const [error, setError] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(
    initialModalMode,
  );
  const [editingActivity, setEditingActivity] =
    useState<HubActivityItem | null>(null);
  const [draft, setDraft] = useState<FormDraftState>(() => createEmptyDraft());
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<HubActivityItem | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuId) return;
    function onPointerDown(e: MouseEvent) {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuId(null);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpenMenuId(null);
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = window.setTimeout(() => {
      setHighlightedId(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch("/api/tech/activities", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        activities?: HubActivityItem[];
        totalTeams?: number;
      };
      if (Array.isArray(data.activities)) {
        setActivities(data.activities);
      }
      if (typeof data.totalTeams === "number") {
        setTotalTeams(data.totalTeams);
      }
    } catch {
      // Transient refresh error is non-fatal
    }
  }, [previewOnly]);

  useRealtimeChannel({
    enabled: !previewOnly,
    events: ["activity_state_updated", "ranking_updated"],
    onEvent: () => {
      if (shouldSkipRealtimeEcho("activities-hub")) return;
      void refresh();
    },
    onSync: () => {
      void refresh();
    },
  });

  const visibleActivities = useMemo(
    () => activities.filter((a) => !a.hidden),
    [activities],
  );
  const hiddenActivities = useMemo(
    () => activities.filter((a) => a.hidden),
    [activities],
  );

  const visibleMaxTotal = useMemo(
    () => visibleActivities.reduce((sum, a) => sum + a.max_points, 0),
    [visibleActivities],
  );

  const previewInfo = useMemo(() => {
    const parsed = parseFormSpec(draft);
    const previewOrganizer = organizer.trim() || "Tech";
    try {
      const built = buildCustomActivityDefinition({
        spec: parsed.spec,
        organizer: previewOrganizer,
      });
      const sentence = formatActivityScale(
        built.ruleType,
        built.params,
        currencyShort,
      );
      const baseSum = editingActivity
        ? visibleActivities
            .filter((a) => a.id !== editingActivity.id)
            .reduce((sum, a) => sum + a.max_points, 0) +
          (editingActivity.hidden ? 0 : built.bounds.max_points)
        : visibleMaxTotal + built.bounds.max_points;

      const rankingOrderWarning =
        draft.kind === "ranking" &&
        !parsed.error &&
        !hasNonDescendingRankingOrder(
          parsed.spec as Extract<CustomActivitySpec, { kind: "ranking" }>,
        );

      return {
        valid: !parsed.error,
        sentence,
        maxPoints: built.bounds.max_points,
        sumOfMaxes: baseSum,
        rankingOrderWarning,
      };
    } catch {
      return {
        valid: false,
        sentence: "Adjust the fields above to preview the scale.",
        maxPoints: 0,
        sumOfMaxes: visibleMaxTotal,
        rankingOrderWarning: false,
      };
    }
  }, [
    currencyShort,
    draft,
    editingActivity,
    organizer,
    visibleActivities,
    visibleMaxTotal,
  ]);

  function openCreateModal() {
    setError(null);
    setFormError(null);
    setOpenMenuId(null);
    setEditingActivity(null);
    setDraft(createEmptyDraft());
    setModalMode("create");
  }

  function openEditModal(act: HubActivityItem) {
    setError(null);
    setFormError(null);
    setOpenMenuId(null);
    setEditingActivity(act);
    setDraft(draftFromActivity(act));
    setModalMode("edit");
  }

  function closeModal() {
    if (saving) return;
    setModalMode(null);
    setEditingActivity(null);
    setFormError(null);
  }

  async function handleSubmitForm(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    const nameCheck = validateActivityName(draft.name);
    if (!nameCheck.ok) {
      setFormError(nameCheck.error);
      return;
    }
    const nameKey = normalizeActivityNameCompareKey(nameCheck.normalized);
    const duplicate = activities.find(
      (a) =>
        a.id !== editingActivity?.id &&
        normalizeActivityNameCompareKey(a.name) === nameKey,
    );
    if (duplicate) {
      setFormError("An activity with this name already exists.");
      return;
    }

    const { spec, error: specError } = parseFormSpec(draft);
    if (specError) {
      setFormError(specError);
      return;
    }

    if (previewOnly) {
      const built = buildCustomActivityDefinition({
        spec,
        organizer: organizer.trim() || "Hamza",
      });
      if (modalMode === "create") {
        const previewItem: HubActivityItem = {
          id: `custom_preview_${Date.now()}`,
          name: nameCheck.normalized,
          sort_order:
            activities.reduce((m, a) => Math.max(m, a.sort_order), 0) + 1,
          rule_type: built.ruleType,
          input_mode: built.inputMode,
          params: built.params as unknown as Record<string, unknown>,
          min_points: built.bounds.min_points,
          max_points: built.bounds.max_points,
          status: "open",
          custom: true,
          hidden: false,
          hasRecords: false,
          recordedCount: 0,
          totalTeams,
          screenReady: true,
        };
        setActivities((prev) => [...prev, previewItem]);
        setHighlightedId(previewItem.id);
      } else if (modalMode === "edit" && editingActivity) {
        setActivities((prev) =>
          prev.map((a) =>
            a.id === editingActivity.id
              ? {
                  ...a,
                  name: nameCheck.normalized,
                  params: {
                    ...(built.params as unknown as Record<string, unknown>),
                    hidden: a.hidden,
                  },
                  min_points: built.bounds.min_points,
                  max_points: built.bounds.max_points,
                }
              : a,
          ),
        );
      }
      closeModal();
      return;
    }

    if (!organizer.trim()) {
      setFormError(UI_TEXT.tech.organizerRequired);
      return;
    }

    setFormError(null);
    setSaving(true);
    try {
      markLocalMutation("activities-hub");
      if (modalMode === "create") {
        const res = await apiFetch("/api/tech/activities", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizer,
            name: nameCheck.normalized,
            spec,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          activity?: {
            id: string;
            name: string;
            sort_order: number;
            rule_type: RuleType;
            input_mode: string;
            params: Record<string, unknown>;
            min_points: number;
            max_points: number;
          };
          error?: string;
        };
        if (!res.ok || !data.activity) {
          setFormError(data.error ?? UI_TEXT.common.unexpectedError);
          return;
        }
        const created: HubActivityItem = {
          ...data.activity,
          status: "open",
          custom: isCustomActivityRecord(data.activity.id, data.activity.params),
          hidden: isActivityHidden(data.activity.params),
          hasRecords: false,
          recordedCount: 0,
          totalTeams,
          screenReady: true,
        };
        setActivities((prev) => [...prev, created]);
        setHighlightedId(created.id);
        setModalMode(null);
        setEditingActivity(null);
        await refresh();
      } else if (modalMode === "edit" && editingActivity) {
        const res = await apiFetch(
          `/api/tech/activities/${editingActivity.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizer,
              name: nameCheck.normalized,
              spec,
            }),
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          activity?: {
            id: string;
            name: string;
            sort_order: number;
            rule_type: RuleType;
            input_mode: string;
            params: Record<string, unknown>;
            min_points: number;
            max_points: number;
          };
          error?: string;
        };
        if (!res.ok || !data.activity) {
          setFormError(data.error ?? UI_TEXT.common.unexpectedError);
          return;
        }
        setModalMode(null);
        setEditingActivity(null);
        await refresh();
      }
    } catch {
      setFormError(UI_TEXT.common.unexpectedError);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleHidden(act: HubActivityItem, hidden: boolean) {
    setOpenMenuId(null);
    setError(null);

    if (previewOnly) {
      setActivities((prev) =>
        prev.map((item) =>
          item.id === act.id
            ? { ...item, hidden, params: { ...item.params, hidden } }
            : item,
        ),
      );
      return;
    }

    if (!organizer.trim()) {
      setError(UI_TEXT.tech.organizerRequired);
      return;
    }

    try {
      markLocalMutation("activities-hub");
      const res = await apiFetch(`/api/tech/activities/${act.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer, hidden }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      await refresh();
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setError(null);

    if (previewOnly) {
      setActivities((prev) => prev.filter((a) => a.id !== deleteTarget.id));
      setDeleteTarget(null);
      return;
    }

    if (!organizer.trim()) {
      setError(UI_TEXT.tech.organizerRequired);
      setDeleteTarget(null);
      return;
    }

    setDeleting(true);
    try {
      markLocalMutation("activities-hub");
      const res = await apiFetch(`/api/tech/activities/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        setDeleteTarget(null);
        return;
      }
      setDeleteTarget(null);
      await refresh();
    } catch {
      setError(UI_TEXT.common.unexpectedError);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const nameCount = countCodePoints(draft.name.trim());
  const actionLabelCount = countCodePoints(
    normalizeActionLabel(draft.actionLabel),
  );

  function renderActivityCard(act: HubActivityItem, inHiddenSection = false) {
    const ruleLabel = RULE_TYPE_LABELS[act.rule_type] ?? act.rule_type;
    const progressText = `${act.recordedCount}/${totalTeams} teams scored`;
    const isHighlighted = highlightedId === act.id;
    const isMenuOpen = openMenuId === act.id;

    return (
      <div
        key={act.id}
        className={`relative flex flex-col justify-between gap-4 rounded-[var(--radius-md)] border p-4 transition-colors ${
          isHighlighted
            ? "border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)]"
            : "border-[var(--color-border-dark)] bg-[var(--color-background)]"
        }`}
      >
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="text-[var(--text-base)] font-semibold leading-[var(--leading-snug)] text-[var(--color-text-primary)]">
                {`${act.sort_order}. ${act.name}`}
              </h3>
              {act.custom ? <Badge variant="blue">Custom</Badge> : null}
            </div>

            {act.custom && !inHiddenSection ? (
              <div
                className="relative shrink-0"
                ref={isMenuOpen ? menuContainerRef : undefined}
              >
                <button
                  type="button"
                  aria-label={`Actions for ${act.name}`}
                  aria-haspopup="menu"
                  aria-expanded={isMenuOpen}
                  onClick={() =>
                    setOpenMenuId((prev) => (prev === act.id ? null : act.id))
                  }
                  className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] cursor-pointer"
                >
                  <MoreVertical className="h-4 w-4" aria-hidden="true" />
                </button>

                {isMenuOpen ? (
                  <div
                    role="menu"
                    className="absolute right-0 top-11 z-20 min-w-[160px] rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] p-1.5"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => openEditModal(act)}
                      className="flex min-h-10 w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[var(--text-sm)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] cursor-pointer"
                    >
                      <Edit3 className="h-4 w-4" aria-hidden="true" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleToggleHidden(act, true)}
                      className="flex min-h-10 w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[var(--text-sm)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] cursor-pointer"
                    >
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                      <span>Hide</span>
                    </button>

                    {!act.hasRecords ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenuId(null);
                          setDeleteTarget(act);
                        }}
                        className="flex min-h-10 w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[var(--text-sm)] font-medium text-[var(--color-danger)] hover:bg-[var(--color-danger-tint)] cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
            {ruleLabel}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="cyan" className="tabular-nums">
              {progressText}
            </Badge>
            <Badge variant="neutral" className="tabular-nums">
              {`Max ${act.max_points} ${currencyShort}`}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {act.screenReady ? (
            previewOnly ? (
              <span className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-4 py-2 text-[var(--text-sm)] font-semibold text-[var(--color-text-dark)]">
                <span>{UI_TEXT.tech.activities.openActivity}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </span>
            ) : (
              <Link
                href={`/tech/activities/${act.id}`}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-4 py-2 text-[var(--text-sm)] font-semibold text-[var(--color-text-dark)] hover:brightness-95"
              >
                <span>{UI_TEXT.tech.activities.openActivity}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            )
          ) : (
            <div className="inline-flex min-h-11 flex-1 items-center justify-between gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-medium text-[var(--color-text-muted)] opacity-75">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{UI_TEXT.tech.activities.comingSoonBadge}</span>
              </span>
              <span>{UI_TEXT.tech.activities.comingSoonNote}</span>
            </div>
          )}

          {inHiddenSection ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => void handleToggleHidden(act, false)}
              >
                <Eye className="h-4 w-4" aria-hidden="true" />
                <span>Unhide</span>
              </Button>
              {!act.hasRecords ? (
                <Button
                  type="button"
                  variant="danger"
                  size="md"
                  onClick={() => setDeleteTarget(act)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Delete</span>
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle>{UI_TEXT.tech.activities.hubTitle}</CardTitle>
              <CardDescription>
                {UI_TEXT.tech.activities.hubSubtitle}
              </CardDescription>
            </div>

            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={openCreateModal}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add activity</span>
            </Button>
          </div>
        </CardHeader>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(320px,1fr))]">
          {visibleActivities.map((act) => renderActivityCard(act, false))}
        </div>
      </Card>

      {hiddenActivities.length > 0 ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="secondary"
              size="md"
              aria-expanded={showHidden}
              onClick={() => setShowHidden((prev) => !prev)}
            >
              {showHidden ? (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{`Hidden activities (${hiddenActivities.length})`}</span>
            </Button>
            <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
              Hidden activities stay out of the main hub and manual add list while keeping full team history.
            </p>
          </div>

          {showHidden ? (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(320px,1fr))]">
              {hiddenActivities.map((act) => renderActivityCard(act, true))}
            </div>
          ) : null}
        </Card>
      ) : null}

      <Modal
        open={modalMode !== null}
        onClose={closeModal}
        title={
          modalMode === "edit" ? "Edit custom activity" : "Add custom activity"
        }
        description={
          modalMode === "edit"
            ? "Update this custom activity's name or scoring scale."
            : "Create a custom activity for live scoring alongside the event schedule."
        }
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={closeModal}
              disabled={saving}
            >
              {UI_TEXT.common.cancel}
            </Button>
            <Button
              type="submit"
              form="custom-activity-form"
              variant="primary"
              loading={saving}
            >
              {modalMode === "edit" ? "Save changes" : "Create activity"}
            </Button>
          </>
        }
      >
        <form
          id="custom-activity-form"
          onSubmit={(e) => void handleSubmitForm(e)}
          className="space-y-4"
        >
          {modalMode === "edit" ? (
            <Alert variant="info">
              Changing points affects only future entries; existing movements keep their stored value and snapshot.
            </Alert>
          ) : null}

          {!previewOnly && !organizer.trim() ? (
            <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
          ) : null}

          <Input
            label="Activity name"
            labelAddon={`${nameCount}/${ACTIVITY_NAME_MAX_CHARS}`}
            dir="auto"
            placeholder="e.g. Lightning Quiz"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            hint={`${ACTIVITY_NAME_MIN_CHARS} to ${ACTIVITY_NAME_MAX_CHARS} characters (letters, digits, spaces, and - _ . ' & !)`}
            required
          />

          {modalMode === "create" ? (
            <div className="space-y-2">
              <p className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                Type
              </p>
              <div
                role="radiogroup"
                aria-label="Activity type"
                className="grid gap-3 sm:grid-cols-2"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={draft.kind === "ranking"}
                  onClick={() => setDraft({ ...draft, kind: "ranking" })}
                  className={`flex min-h-11 flex-col items-start gap-1 rounded-[var(--radius-md)] border p-3.5 text-left transition-colors cursor-pointer ${
                    draft.kind === "ranking"
                      ? "border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)] text-[var(--color-text-primary)]"
                      : "border-[var(--color-border-dark)] bg-[var(--color-background)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)]"
                  }`}
                >
                  <span className="text-[var(--text-sm)] font-semibold text-[var(--color-text-primary)]">
                    Ranking
                  </span>
                  <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    1st, 2nd, 3rd place + participating teams
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={draft.kind === "simple"}
                  onClick={() => setDraft({ ...draft, kind: "simple" })}
                  className={`flex min-h-11 flex-col items-start gap-1 rounded-[var(--radius-md)] border p-3.5 text-left transition-colors cursor-pointer ${
                    draft.kind === "simple"
                      ? "border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)] text-[var(--color-text-primary)]"
                      : "border-[var(--color-border-dark)] bg-[var(--color-background)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)]"
                  }`}
                >
                  <span className="text-[var(--text-sm)] font-semibold text-[var(--color-text-primary)]">
                    Simple points
                  </span>
                  <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    Done toggle or success counter per team
                  </span>
                </button>
              </div>
            </div>
          ) : null}

          {draft.kind === "ranking" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="1st place"
                  type="number"
                  min={0}
                  max={MAX_CUSTOM_POINTS}
                  step={1}
                  value={draft.place1}
                  onChange={(e) =>
                    setDraft({ ...draft, place1: e.target.value })
                  }
                  required
                />
                <Input
                  label="2nd place"
                  type="number"
                  min={0}
                  max={MAX_CUSTOM_POINTS}
                  step={1}
                  value={draft.place2}
                  onChange={(e) =>
                    setDraft({ ...draft, place2: e.target.value })
                  }
                  required
                />
                <Input
                  label="3rd place"
                  type="number"
                  min={0}
                  max={MAX_CUSTOM_POINTS}
                  step={1}
                  value={draft.place3}
                  onChange={(e) =>
                    setDraft({ ...draft, place3: e.target.value })
                  }
                  required
                />
                <Input
                  label="Other participating teams"
                  type="number"
                  min={0}
                  max={MAX_CUSTOM_POINTS}
                  step={1}
                  value={draft.others}
                  onChange={(e) =>
                    setDraft({ ...draft, others: e.target.value })
                  }
                  required
                />
              </div>

              <Input
                label="Action label"
                labelAddon={`${actionLabelCount}/${ACTION_LABEL_MAX_CHARS}`}
                dir="auto"
                placeholder={DEFAULT_CUSTOM_ACTION_LABEL}
                value={draft.actionLabel}
                onChange={(e) =>
                  setDraft({ ...draft, actionLabel: e.target.value })
                }
                hint={`${ACTION_LABEL_MIN_CHARS} to ${ACTION_LABEL_MAX_CHARS} characters (default "${DEFAULT_CUSTOM_ACTION_LABEL}"). Teams that did not take part earn 0 ${currencyShort}.`}
              />

              {previewInfo.rankingOrderWarning ? (
                <Alert variant="warning">
                  Recommended order: 1st place points ≥ 2nd place ≥ 3rd place.
                </Alert>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Points per success"
                type="number"
                min={1}
                max={MAX_CUSTOM_POINTS}
                step={1}
                value={draft.pointsPerSuccess}
                onChange={(e) =>
                  setDraft({ ...draft, pointsPerSuccess: e.target.value })
                }
                required
              />
              <Input
                label="Maximum per team"
                type="number"
                min={1}
                max={MAX_SIMPLE_MAX_UNITS}
                step={1}
                value={draft.maxSuccesses}
                onChange={(e) =>
                  setDraft({ ...draft, maxSuccesses: e.target.value })
                }
                hint={`Max 1 shows a "Done" toggle; 2–${MAX_SIMPLE_MAX_UNITS} shows a counter.`}
                required
              />
            </div>
          )}

          <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                Live preview
              </span>
              <Badge variant="muted" className="tabular-nums">
                {`Max ${previewInfo.maxPoints} ${currencyShort}`}
              </Badge>
            </div>
            <p className="text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]">
              {previewInfo.sentence}
            </p>
            <p className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
              {`The sum of the maximums of all activities is now ${previewInfo.sumOfMaxes} ${currencyShort}`}
            </p>
          </div>

          {formError ? <Alert variant="error">{formError}</Alert> : null}
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
        variant="danger"
        loading={deleting}
        title="Delete custom activity?"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}"? This cannot be undone.`
            : ""
        }
        confirmLabel="Delete activity"
      />
    </div>
  );
}
