"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SelectOtherValue } from "@/components/ui";
import { validateFreeOrganizerName } from "@/lib/activities/organizerValidation";
import { apiFetch, setActiveOrganizerKind } from "@/lib/api/client";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

export const ORGANIZER_STORAGE_KEY = "hackin_organizer";
export const ORGANIZER_KIND_STORAGE_KEY = "hackin_organizer_kind";

export type OrganizerSelectionKind = "listed" | "other";

export interface OrganizerFeedback {
  variant: "success" | "error";
  message: string;
}

interface SaveOrganizerResponse {
  organizer: string;
  created: boolean;
  organizers: string[];
}

export interface OrganizerContextValue {
  organizer: string;
  organizerKind: OrganizerSelectionKind;
  organizers: string[];
  selectValue: SelectOtherValue;
  savingOrganizer: boolean;
  feedback: OrganizerFeedback | null;
  clearFeedback: () => void;
  setOrganizer: (name: string) => void;
  setOrganizerSelection: (selection: SelectOtherValue) => void;
}

const OrganizerContext = createContext<OrganizerContextValue | null>(null);

function resolveInitialSelection(
  organizers: string[],
  rawName: string,
  rawKind: OrganizerSelectionKind,
): { name: string; kind: OrganizerSelectionKind } {
  if (!rawName) return { name: "", kind: "listed" };
  if (rawKind === "other") {
    const check = validateFreeOrganizerName(rawName);
    return check.ok
      ? { name: check.normalized, kind: "other" }
      : { name: "", kind: "listed" };
  }
  return organizers.includes(rawName)
    ? { name: rawName, kind: "listed" }
    : { name: "", kind: "listed" };
}

function readClientStoredOrganizer(validNames: string[]): {
  name: string;
  kind: OrganizerSelectionKind;
} {
  if (typeof window === "undefined") return { name: "", kind: "listed" };
  try {
    const savedName = window.localStorage.getItem(ORGANIZER_STORAGE_KEY) ?? "";
    const rawKind =
      window.localStorage.getItem(ORGANIZER_KIND_STORAGE_KEY) === "other"
        ? "other"
        : "listed";
    return resolveInitialSelection(validNames, savedName, rawKind);
  } catch {
    return { name: "", kind: "listed" };
  }
}

export function OrganizerProvider({
  organizers,
  initialOrganizer,
  initialOrganizerKind = "listed",
  onOrganizersUpdated,
  children,
}: {
  organizers: string[];
  initialOrganizer: string;
  initialOrganizerKind?: OrganizerSelectionKind;
  onOrganizersUpdated?: (nextOrganizers: string[]) => void;
  children: ReactNode;
}) {
  const [syncedOrganizers, setSyncedOrganizers] = useState<string[] | null>(
    null,
  );
  const activeOrganizers = useMemo(
    () => syncedOrganizers ?? organizers,
    [syncedOrganizers, organizers],
  );

  const resolvedInit = resolveInitialSelection(
    activeOrganizers,
    initialOrganizer,
    initialOrganizerKind,
  );
  // Initialize strictly from server-provided `initialOrganizer` so SSR and initial
  // client hydration match identically; restore localStorage only after mount.
  const [organizer, setOrganizerState] = useState<string>(resolvedInit.name);
  const [organizerKind, setOrganizerKindState] =
    useState<OrganizerSelectionKind>(resolvedInit.kind);
  const [savingOrganizer, setSavingOrganizer] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<OrganizerFeedback | null>(null);
  const inFlightSaveRef = useRef<Promise<void> | null>(null);

  const clearFeedback = useCallback(() => {
    setFeedback(null);
  }, []);

  const persistOrganizer = useCallback(
    (next: string, kind: OrganizerSelectionKind) => {
      try {
        if (next) {
          window.localStorage.setItem(ORGANIZER_STORAGE_KEY, next);
          window.localStorage.setItem(ORGANIZER_KIND_STORAGE_KEY, kind);
          document.cookie = `${ORGANIZER_STORAGE_KEY}=${encodeURIComponent(
            next,
          )}; path=/; max-age=259200; samesite=lax`;
          document.cookie = `${ORGANIZER_KIND_STORAGE_KEY}=${kind}; path=/; max-age=259200; samesite=lax`;
        } else {
          window.localStorage.removeItem(ORGANIZER_STORAGE_KEY);
          window.localStorage.removeItem(ORGANIZER_KIND_STORAGE_KEY);
          document.cookie = `${ORGANIZER_STORAGE_KEY}=; path=/; max-age=0; samesite=lax`;
          document.cookie = `${ORGANIZER_KIND_STORAGE_KEY}=; path=/; max-age=0; samesite=lax`;
        }
      } catch {
        // Ignore storage restrictions
      }
    },
    [],
  );

  useEffect(() => {
    setActiveOrganizerKind(
      organizer && organizerKind === "other" ? "other" : "listed",
    );
  }, [organizer, organizerKind]);

  // Listen for shared organizer additions from other sessions/browsers in real time
  useEffect(() => {
    let cancelled = false;
    let client: ReturnType<typeof getSupabaseBrowserClient> | null = null;
    let channel: ReturnType<
      ReturnType<typeof getSupabaseBrowserClient>["channel"]
    > | null = null;

    try {
      client = getSupabaseBrowserClient();
      channel = client
        .channel(REALTIME_CHANNEL)
        .on("broadcast", { event: "organizers_updated" }, async () => {
          try {
            const res = await fetch("/api/tech/organizers", {
              cache: "no-store",
            });
            if (!res.ok || cancelled) return;
            const data = (await res.json()) as { organizers?: string[] };
            if (!cancelled && Array.isArray(data.organizers)) {
              setSyncedOrganizers(data.organizers);
            }
          } catch {
            // Silent background refresh fallback
          }
        })
        .subscribe();
    } catch {
      // Realtime unavailable in isolated tests or offline environments
    }

    return () => {
      cancelled = true;
      if (client && channel) {
        try {
          client.removeChannel(channel);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  const setOrganizerSelection = useCallback(
    (selection: SelectOtherValue) => {
      if (selection.kind === "other") {
        // Empty "other" text happens when switching into input mode before submit
        if (!selection.text.trim()) {
          setFeedback(null);
          setOrganizerState("");
          setOrganizerKindState("other");
          setActiveOrganizerKind("other");
          persistOrganizer("", "listed");
          return;
        }

        const check = validateFreeOrganizerName(selection.text);
        if (!check.ok) {
          setFeedback({ variant: "error", message: check.error });
          setOrganizerState("");
          setOrganizerKindState("listed");
          setActiveOrganizerKind("listed");
          persistOrganizer("", "listed");
          return;
        }

        // Guard against duplicate concurrent submissions (e.g. Enter + blur race)
        if (inFlightSaveRef.current) {
          return;
        }

        const savePromise = (async () => {
          setSavingOrganizer(true);
          setFeedback(null);
          try {
            const response = await apiFetch("/api/tech/organizers", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name: check.normalized }),
            });
            const data = (await response
              .json()
              .catch(() => ({}))) as Partial<SaveOrganizerResponse> & {
              error?: string;
            };
            if (!response.ok || !data.organizer) {
              throw new Error(
                data.error || "Could not save organizer. Please try again.",
              );
            }

            const savedName = data.organizer;
            const nextList = Array.isArray(data.organizers)
              ? data.organizers
              : activeOrganizers.includes(savedName)
                ? activeOrganizers
                : [...activeOrganizers, savedName].sort((a, b) =>
                    a.localeCompare(b),
                  );

            setSyncedOrganizers(nextList);
            setOrganizerState(savedName);
            setOrganizerKindState("listed");
            setActiveOrganizerKind("listed");
            persistOrganizer(savedName, "listed");
            setFeedback({
              variant: "success",
              message: data.created
                ? `Added "${savedName}" to the shared organizers list.`
                : `Selected existing organizer "${savedName}".`,
            });
            onOrganizersUpdated?.(nextList);
          } catch (err) {
            const message =
              err instanceof Error && err.message
                ? err.message
                : "Could not save organizer. Please try again.";
            setOrganizerState("");
            setOrganizerKindState("listed");
            setActiveOrganizerKind("listed");
            persistOrganizer("", "listed");
            setFeedback({ variant: "error", message });
          } finally {
            inFlightSaveRef.current = null;
            setSavingOrganizer(false);
          }
        })();

        inFlightSaveRef.current = savePromise;
        return;
      }

      setFeedback(null);
      const next = activeOrganizers.includes(selection.value)
        ? selection.value
        : "";
      setOrganizerState(next);
      setOrganizerKindState("listed");
      setActiveOrganizerKind("listed");
      persistOrganizer(next, "listed");
    },
    [activeOrganizers, onOrganizersUpdated, persistOrganizer],
  );

  const setOrganizer = useCallback(
    (name: string) => {
      setOrganizerSelection({ kind: "option", value: name });
    },
    [setOrganizerSelection],
  );

  useEffect(() => {
    if (organizer) return;
    const saved = readClientStoredOrganizer(activeOrganizers);
    if (!saved.name) return;
    const timer = setTimeout(() => {
      setOrganizerState(saved.name);
      setOrganizerKindState(saved.kind);
      setActiveOrganizerKind(saved.kind);
      persistOrganizer(saved.name, saved.kind);
    }, 0);
    return () => clearTimeout(timer);
  }, [organizer, activeOrganizers, persistOrganizer]);

  const selectValue: SelectOtherValue = useMemo(
    () =>
      organizer && organizerKind === "other"
        ? { kind: "other", text: organizer }
        : { kind: "option", value: organizer },
    [organizer, organizerKind],
  );

  const value = useMemo(
    () => ({
      organizer,
      organizerKind,
      organizers: activeOrganizers,
      selectValue,
      savingOrganizer,
      feedback,
      clearFeedback,
      setOrganizer,
      setOrganizerSelection,
    }),
    [
      organizer,
      organizerKind,
      activeOrganizers,
      selectValue,
      savingOrganizer,
      feedback,
      clearFeedback,
      setOrganizer,
      setOrganizerSelection,
    ],
  );

  return (
    <OrganizerContext.Provider value={value}>
      {children}
    </OrganizerContext.Provider>
  );
}

export function useOrganizer(): OrganizerContextValue {
  const ctx = useContext(OrganizerContext);
  if (!ctx) {
    return {
      organizer: "",
      organizerKind: "listed",
      organizers: [],
      selectValue: { kind: "option", value: "" },
      savingOrganizer: false,
      feedback: null,
      clearFeedback: () => undefined,
      setOrganizer: () => undefined,
      setOrganizerSelection: () => undefined,
    };
  }
  return ctx;
}
