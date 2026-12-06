"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { SelectOtherValue } from "@/components/ui";
import { validateFreeOrganizerName } from "@/lib/activities/organizerValidation";
import { setActiveOrganizerKind } from "@/lib/api/client";

export const ORGANIZER_STORAGE_KEY = "hackin_organizer";
export const ORGANIZER_KIND_STORAGE_KEY = "hackin_organizer_kind";

export type OrganizerSelectionKind = "listed" | "other";

interface OrganizerContextValue {
  organizer: string;
  organizerKind: OrganizerSelectionKind;
  organizers: string[];
  selectValue: SelectOtherValue;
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
  children,
}: {
  organizers: string[];
  initialOrganizer: string;
  initialOrganizerKind?: OrganizerSelectionKind;
  children: ReactNode;
}) {
  const resolvedInit = resolveInitialSelection(
    organizers,
    initialOrganizer,
    initialOrganizerKind,
  );
  // Initialize strictly from server-provided `initialOrganizer` so SSR and initial
  // client hydration match identically; restore localStorage only after mount.
  const [organizer, setOrganizerState] = useState<string>(resolvedInit.name);
  const [organizerKind, setOrganizerKindState] =
    useState<OrganizerSelectionKind>(resolvedInit.kind);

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
    setActiveOrganizerKind(organizer && organizerKind === "other" ? "other" : "listed");
  }, [organizer, organizerKind]);

  const setOrganizerSelection = useCallback(
    (selection: SelectOtherValue) => {
      if (selection.kind === "other") {
        const check = validateFreeOrganizerName(selection.text);
        if (!check.ok) {
          setOrganizerState("");
          setOrganizerKindState("other");
          setActiveOrganizerKind("other");
          persistOrganizer("", "listed");
          return;
        }
        setOrganizerState(check.normalized);
        setOrganizerKindState("other");
        setActiveOrganizerKind("other");
        persistOrganizer(check.normalized, "other");
        return;
      }

      const next = organizers.includes(selection.value) ? selection.value : "";
      setOrganizerState(next);
      setOrganizerKindState("listed");
      setActiveOrganizerKind("listed");
      persistOrganizer(next, "listed");
    },
    [organizers, persistOrganizer],
  );

  const setOrganizer = useCallback(
    (name: string) => {
      setOrganizerSelection({ kind: "option", value: name });
    },
    [setOrganizerSelection],
  );

  useEffect(() => {
    if (organizer) return;
    const saved = readClientStoredOrganizer(organizers);
    if (!saved.name) return;
    const timer = setTimeout(() => {
      setOrganizerState(saved.name);
      setOrganizerKindState(saved.kind);
      setActiveOrganizerKind(saved.kind);
      persistOrganizer(saved.name, saved.kind);
    }, 0);
    return () => clearTimeout(timer);
  }, [organizer, organizers, persistOrganizer]);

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
      organizers,
      selectValue,
      setOrganizer,
      setOrganizerSelection,
    }),
    [
      organizer,
      organizerKind,
      organizers,
      selectValue,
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
      setOrganizer: () => undefined,
      setOrganizerSelection: () => undefined,
    };
  }
  return ctx;
}
