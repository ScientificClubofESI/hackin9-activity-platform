"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  ExternalLink,
  Pencil,
  Search,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  Input,
  LiveConnectionBadge,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import type {
  ManagedTeamMember,
  ManagedTeamRecord,
  TeamsDirectorySnapshot,
} from "@/lib/teams/memberService";
import {
  canonicalMemberNameKey,
  MEMBER_NAME_MAX_LENGTH,
  validateMemberNameFormat,
} from "@/lib/teams/memberValidation";

export interface TeamManagementViewProps {
  initialData: TeamsDirectorySnapshot;
  previewOnly?: boolean;
}

export function TeamManagementView({
  initialData,
  previewOnly = false,
}: TeamManagementViewProps) {
  const [teams, setTeams] = useState<ManagedTeamRecord[]>(initialData.teams);
  const [selectedTeamNumber, setSelectedTeamNumber] = useState<number | null>(
    () => initialData.teams[0]?.number ?? null,
  );
  const [teamQuery, setTeamQuery] = useState("");
  const [memberQuery, setMemberQuery] = useState("");

  const [newMemberName, setNewMemberName] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addingMember, setAddingMember] = useState(false);

  const [editingMemberId, setEditingMemberId] = useState<number | null>(null);
  const [editingMemberName, setEditingMemberName] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmRemoveMember, setConfirmRemoveMember] =
    useState<ManagedTeamMember | null>(null);
  const [removingMember, setRemovingMember] = useState(false);

  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const defaultTemplate = initialData.defaultNameTemplate;

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch("/api/tech/teams", { cache: "no-store" });
      if (!res.ok) return;
      const payload = (await res.json()) as TeamsDirectorySnapshot;
      if (Array.isArray(payload.teams)) {
        setTeams(payload.teams);
      }
    } catch {
      // Silent background refresh fallback
    }
  }, [previewOnly]);

  const connectionState = useRealtimeChannel({
    enabled: !previewOnly,
    events: ["ranking_updated", "activity_state_updated"],
    onEvent: () => {
      void refresh();
    },
    onSync: () => {
      void refresh();
    },
  });

  const normTeamQuery = teamQuery.trim().toLocaleLowerCase("en-US");
  const normMemberQuery = memberQuery.trim().toLocaleLowerCase("en-US");

  const filteredTeams = useMemo(() => {
    return teams.filter((team) => {
      const formatted = formatTeamLabel(
        team.number,
        team.name,
        defaultTemplate,
      ).toLocaleLowerCase("en-US");

      const matchesTeam =
        !normTeamQuery ||
        formatted.includes(normTeamQuery) ||
        team.name.toLocaleLowerCase("en-US").includes(normTeamQuery) ||
        String(team.number).includes(normTeamQuery);

      if (!matchesTeam) return false;

      if (!normMemberQuery) return true;
      return team.members.some((m) =>
        m.name.toLocaleLowerCase("en-US").includes(normMemberQuery),
      );
    });
  }, [defaultTemplate, normMemberQuery, normTeamQuery, teams]);

  const activeTeam = useMemo(() => {
    if (filteredTeams.length === 0) {
      return teams.find((t) => t.number === selectedTeamNumber) ?? null;
    }
    return (
      filteredTeams.find((t) => t.number === selectedTeamNumber) ??
      filteredTeams[0]
    );
  }, [filteredTeams, selectedTeamNumber, teams]);

  const visibleMembers = useMemo(() => {
    if (!activeTeam) return [];
    if (!normMemberQuery) return activeTeam.members;
    return activeTeam.members.filter((m) =>
      m.name.toLocaleLowerCase("en-US").includes(normMemberQuery),
    );
  }, [activeTeam, normMemberQuery]);

  function replaceTeamMembers(teamNumber: number, nextMembers: ManagedTeamMember[]) {
    setTeams((prev) =>
      prev.map((team) =>
        team.number === teamNumber ? { ...team, members: nextMembers } : team,
      ),
    );
  }

  function handleSelectTeam(teamNumber: number) {
    setSelectedTeamNumber(teamNumber);
    setAddError(null);
    setEditingMemberId(null);
    setEditError(null);
    setBannerError(null);
    setBannerSuccess(null);
  }

  async function handleAddMemberSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (previewOnly || addingMember || !activeTeam) return;
    setAddError(null);
    setBannerError(null);
    setBannerSuccess(null);

    const check = validateMemberNameFormat(newMemberName);
    if (!check.ok) {
      setAddError(check.error);
      return;
    }

    const duplicate = activeTeam.members.some(
      (m) =>
        canonicalMemberNameKey(m.name) ===
        canonicalMemberNameKey(check.normalizedName),
    );
    if (duplicate) {
      setAddError("This member is already in the team.");
      return;
    }

    setAddingMember(true);
    try {
      const res = await apiFetch(`/api/tech/teams/${activeTeam.number}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: check.normalizedName }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        member?: ManagedTeamMember;
        members?: ManagedTeamMember[];
      };

      if (!res.ok) {
        setAddError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }

      if (Array.isArray(payload.members)) {
        replaceTeamMembers(activeTeam.number, payload.members);
      } else if (payload.member) {
        replaceTeamMembers(activeTeam.number, [
          ...activeTeam.members,
          payload.member,
        ]);
      }

      const addedName = payload.member?.name ?? check.normalizedName;
      setNewMemberName("");
      setAddError(null);
      setBannerSuccess(
        `Added "${addedName}" to ${formatTeamLabel(
          activeTeam.number,
          activeTeam.name,
          defaultTemplate,
        )}.`,
      );
    } catch {
      setAddError(UI_TEXT.common.unexpectedError);
    } finally {
      setAddingMember(false);
    }
  }

  function startEditingMember(member: ManagedTeamMember) {
    if (savingEdit || removingMember) return;
    setEditingMemberId(member.id);
    setEditingMemberName(member.name);
    setEditError(null);
    setBannerError(null);
    setBannerSuccess(null);
  }

  function cancelEditingMember() {
    if (savingEdit) return;
    setEditingMemberId(null);
    setEditingMemberName("");
    setEditError(null);
  }

  async function handleEditMemberSubmit(
    e: React.FormEvent,
    member: ManagedTeamMember,
  ) {
    e.preventDefault();
    if (previewOnly || savingEdit || !activeTeam) return;
    setEditError(null);
    setBannerError(null);
    setBannerSuccess(null);

    const check = validateMemberNameFormat(editingMemberName);
    if (!check.ok) {
      setEditError(check.error);
      return;
    }

    if (check.normalizedName === member.name) {
      cancelEditingMember();
      return;
    }

    const duplicate = activeTeam.members.some(
      (m) =>
        m.id !== member.id &&
        canonicalMemberNameKey(m.name) ===
          canonicalMemberNameKey(check.normalizedName),
    );
    if (duplicate) {
      setEditError("A member with this name already exists in the team.");
      return;
    }

    setSavingEdit(true);
    try {
      const res = await apiFetch(
        `/api/tech/teams/${activeTeam.number}/members/${member.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: check.normalizedName }),
        },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        member?: ManagedTeamMember;
        members?: ManagedTeamMember[];
      };
      if (!res.ok) {
        setEditError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }

      if (Array.isArray(payload.members)) {
        replaceTeamMembers(activeTeam.number, payload.members);
      } else if (payload.member) {
        replaceTeamMembers(
          activeTeam.number,
          activeTeam.members.map((m) =>
            m.id === member.id ? payload.member! : m,
          ),
        );
      }

      const nextName = payload.member?.name ?? check.normalizedName;
      setEditingMemberId(null);
      setEditingMemberName("");
      setEditError(null);
      setBannerSuccess(`Updated member name to "${nextName}".`);
    } catch {
      setEditError(UI_TEXT.common.unexpectedError);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmRemove() {
    if (previewOnly || removingMember || !activeTeam || !confirmRemoveMember) {
      return;
    }
    const targetMember = confirmRemoveMember;
    setRemovingMember(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await apiFetch(
        `/api/tech/teams/${activeTeam.number}/members/${targetMember.id}`,
        { method: "DELETE" },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        members?: ManagedTeamMember[];
      };

      if (!res.ok) {
        setConfirmRemoveMember(null);
        setBannerError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }

      if (Array.isArray(payload.members)) {
        replaceTeamMembers(activeTeam.number, payload.members);
      } else {
        replaceTeamMembers(
          activeTeam.number,
          activeTeam.members.filter((m) => m.id !== targetMember.id),
        );
      }

      if (editingMemberId === targetMember.id) {
        setEditingMemberId(null);
        setEditingMemberName("");
        setEditError(null);
      }

      setConfirmRemoveMember(null);
      setBannerSuccess(
        `Removed "${targetMember.name}" from ${formatTeamLabel(
          activeTeam.number,
          activeTeam.name,
          defaultTemplate,
        )}.`,
      );
    } catch {
      setConfirmRemoveMember(null);
      setBannerError(UI_TEXT.common.unexpectedError);
    } finally {
      setRemovingMember(false);
    }
  }

  const totalMembersCount = useMemo(
    () => teams.reduce((sum, t) => sum + t.members.length, 0),
    [teams],
  );

  return (
    <div className="space-y-[var(--space-5)]">
      <div className="flex flex-wrap items-start justify-between gap-[var(--space-3)]">
        <div className="space-y-[var(--space-1)]">
          <div className="flex flex-wrap items-center gap-[var(--space-2)]">
            <h1 className="text-[var(--text-2xl)] font-semibold leading-[var(--leading-tight)] tracking-[var(--tracking-tight)] text-[var(--color-text-primary)]">
              Team Management
            </h1>
            <LiveConnectionBadge state={connectionState} />
          </div>
          <p className="max-w-[var(--layout-prose-max)] text-[var(--text-sm)] text-[var(--color-text-muted)]">
            Add, edit, or remove team members directly. Updates persist in the
            database and sync live to organizer and participant screens.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-[var(--space-2)]">
          <Badge variant="muted" className="tabular-nums">
            {`${teams.length} teams`}
          </Badge>
          <Badge variant="cyan" className="tabular-nums">
            {`${totalMembersCount} members`}
          </Badge>
        </div>
      </div>

      {bannerError ? <Alert variant="error">{bannerError}</Alert> : null}
      {bannerSuccess ? <Alert variant="success">{bannerSuccess}</Alert> : null}

      <Card>
        <div className="grid grid-cols-1 gap-[var(--space-3)] sm:grid-cols-2">
          <div className="relative">
            <Input
              label="Search teams"
              placeholder="Filter by team name or number..."
              dir="auto"
              value={teamQuery}
              onChange={(e) => setTeamQuery(e.target.value)}
            />
          </div>
          <div className="relative">
            <Input
              label="Search members"
              placeholder="Find member across teams..."
              dir="auto"
              value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)}
            />
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-[var(--space-5)] lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Search
                  className="h-4 w-4 text-[var(--color-brand-cyan)]"
                  aria-hidden="true"
                />
                <CardTitle>Teams</CardTitle>
              </div>
              <Badge variant="muted" className="tabular-nums">
                {`${filteredTeams.length} shown`}
              </Badge>
            </div>
            <CardDescription>
              Select a team to view and manage its assigned members.
            </CardDescription>
          </CardHeader>

          {filteredTeams.length === 0 ? (
            <EmptyState
              icon={<Users className="h-7 w-7" aria-hidden="true" />}
              title="No matching teams found"
              description="Try clearing the team or member search filter."
            />
          ) : (
            <ul className="space-y-[var(--space-2)]">
              {filteredTeams.map((team) => {
                const isSelected = activeTeam?.number === team.number;
                const label = formatTeamLabel(
                  team.number,
                  team.name,
                  defaultTemplate,
                );
                const matchingNames = normMemberQuery
                  ? team.members
                      .filter((m) =>
                        m.name
                          .toLocaleLowerCase("en-US")
                          .includes(normMemberQuery),
                      )
                      .map((m) => m.name)
                  : [];

                return (
                  <li key={team.number}>
                    <button
                      type="button"
                      onClick={() => handleSelectTeam(team.number)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`flex min-h-11 w-full items-center justify-between gap-[var(--space-3)] rounded-[var(--radius-control)] border px-[var(--space-3)] py-[var(--space-2)] text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)] text-[var(--color-text-primary)]"
                          : "border-[var(--color-border-dark)] bg-[var(--color-background)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p dir="auto" className="truncate text-[var(--text-sm)] font-medium">
                          {label}
                        </p>
                        {matchingNames.length > 0 ? (
                          <p
                            dir="auto"
                            className="truncate text-[var(--text-xs)] text-[var(--color-brand-cyan)]"
                          >
                            {`Matches: ${matchingNames.join(", ")}`}
                          </p>
                        ) : null}
                      </div>

                      <Badge
                        variant={isSelected ? "cyan" : "muted"}
                        className="shrink-0 tabular-nums"
                      >
                        {`${team.members.length} ${team.members.length === 1 ? "member" : "members"}`}
                      </Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-7">
          {!activeTeam ? (
            <EmptyState
              icon={<Users className="h-7 w-7" aria-hidden="true" />}
              title="No team selected"
              description="Choose a team from the list to manage its members."
            />
          ) : (
            <div className="space-y-[var(--space-5)]">
              <CardHeader className="mb-0">
                <div className="flex flex-wrap items-center justify-between gap-[var(--space-2)]">
                  <div className="flex flex-wrap items-center gap-[var(--space-2)]">
                    <CardTitle dir="auto">
                      {formatTeamLabel(
                        activeTeam.number,
                        activeTeam.name,
                        defaultTemplate,
                      )}
                    </CardTitle>
                    <Badge variant="cyan" className="tabular-nums">
                      {`${activeTeam.members.length} ${activeTeam.members.length === 1 ? "member" : "members"}`}
                    </Badge>
                  </div>

                  <Link
                    href={`/tech/teams/${activeTeam.number}`}
                    className="inline-flex min-h-10 items-center gap-[var(--space-2)] rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-[var(--space-3)] py-[var(--space-1)] text-[var(--text-xs)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>View team details</span>
                  </Link>
                </div>
                <CardDescription>
                  Add new participants or update existing member names for this
                  team.
                </CardDescription>
              </CardHeader>

              <form
                onSubmit={(e) => void handleAddMemberSubmit(e)}
                className="flex flex-col gap-[var(--space-3)] sm:flex-row sm:items-end"
              >
                <div className="min-w-0 flex-1">
                  <Input
                    label="Add team member"
                    placeholder="Enter member's full name"
                    dir="auto"
                    maxLength={MEMBER_NAME_MAX_LENGTH}
                    value={newMemberName}
                    disabled={addingMember || previewOnly}
                    onChange={(e) => {
                      setNewMemberName(e.target.value);
                      if (addError) setAddError(null);
                    }}
                    error={addError ?? undefined}
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  loading={addingMember}
                  disabled={previewOnly}
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span>Add member</span>
                </Button>
              </form>

              {normMemberQuery &&
              visibleMembers.length < activeTeam.members.length ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-background)] px-3 py-2 text-[var(--text-xs)] text-[var(--color-text-muted)]">
                  <span>
                    {`Showing ${visibleMembers.length} of ${activeTeam.members.length} members matching "${memberQuery.trim()}".`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMemberQuery("")}
                    className="font-medium text-[var(--color-brand-cyan)] hover:underline cursor-pointer"
                  >
                    Show all members
                  </button>
                </div>
              ) : null}

              {activeTeam.members.length === 0 ? (
                <EmptyState
                  icon={<Users className="h-7 w-7" aria-hidden="true" />}
                  title="No members assigned yet"
                  description="Enter a member's full name above and click Add member."
                />
              ) : visibleMembers.length === 0 ? (
                <EmptyState
                  icon={<Search className="h-7 w-7" aria-hidden="true" />}
                  title="No matching members in this team"
                  description="Adjust your member search query to see other teammates."
                />
              ) : (
                <ul className="space-y-[var(--space-2)]">
                  {visibleMembers.map((member) => {
                    const isEditing = editingMemberId === member.id;

                    return (
                      <li
                        key={member.id}
                        className="rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] px-[var(--space-3)] py-[var(--space-2)]"
                      >
                        {isEditing ? (
                          <form
                            onSubmit={(e) => void handleEditMemberSubmit(e, member)}
                            className="space-y-[var(--space-2)]"
                          >
                            <Input
                              label="Edit member name"
                              dir="auto"
                              autoFocus
                              maxLength={MEMBER_NAME_MAX_LENGTH}
                              value={editingMemberName}
                              disabled={savingEdit}
                              onChange={(e) => {
                                setEditingMemberName(e.target.value);
                                if (editError) setEditError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  cancelEditingMember();
                                }
                              }}
                              error={editError ?? undefined}
                            />
                            <div className="flex flex-wrap items-center gap-[var(--space-2)]">
                              <Button
                                type="submit"
                                variant="primary"
                                size="sm"
                                loading={savingEdit}
                              >
                                {UI_TEXT.common.save}
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={savingEdit}
                                onClick={cancelEditingMember}
                              >
                                {UI_TEXT.common.cancel}
                              </Button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-[var(--space-2)]">
                            <span
                              dir="auto"
                              className="min-w-0 flex-1 text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]"
                            >
                              {member.name}
                            </span>

                            <div className="flex shrink-0 items-center gap-[var(--space-2)]">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={previewOnly || removingMember}
                                onClick={() => startEditingMember(member)}
                              >
                                <Pencil
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>Edit</span>
                              </Button>
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                disabled={previewOnly || savingEdit}
                                onClick={() => setConfirmRemoveMember(member)}
                              >
                                <Trash2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>Remove</span>
                              </Button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmRemoveMember !== null}
        onClose={() => {
          if (!removingMember) setConfirmRemoveMember(null);
        }}
        onConfirm={() => void handleConfirmRemove()}
        title="Remove team member?"
        message={
          confirmRemoveMember && activeTeam
            ? `Remove "${confirmRemoveMember.name}" from ${formatTeamLabel(
                activeTeam.number,
                activeTeam.name,
                defaultTemplate,
              )}? Any On-Time Check-in validation linked to this member will also be removed.`
            : ""
        }
        confirmLabel="Remove member"
        cancelLabel={UI_TEXT.common.cancel}
        variant="danger"
        loading={removingMember}
      />
    </div>
  );
}
