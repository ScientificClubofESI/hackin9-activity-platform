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

export const ORGANIZER_STORAGE_KEY = "hackin_organizer";

interface OrganizerContextValue {
  organizer: string;
  organizers: string[];
  setOrganizer: (name: string) => void;
}

const OrganizerContext = createContext<OrganizerContextValue | null>(null);

function readClientStoredOrganizer(validNames: string[]): string {
  if (typeof window === "undefined") return "";
  try {
    const saved = window.localStorage.getItem(ORGANIZER_STORAGE_KEY) ?? "";
    return validNames.includes(saved) ? saved : "";
  } catch {
    return "";
  }
}

export function OrganizerProvider({
  organizers,
  initialOrganizer,
  children,
}: {
  organizers: string[];
  initialOrganizer: string;
  children: ReactNode;
}) {
  // Initialize strictly from server-provided `initialOrganizer` so SSR and initial
  // client hydration match identically; restore localStorage only after mount.
  const [organizer, setOrganizerState] = useState<string>(() =>
    initialOrganizer && organizers.includes(initialOrganizer)
      ? initialOrganizer
      : "",
  );

  const persistOrganizer = useCallback((next: string) => {
    try {
      if (next) {
        window.localStorage.setItem(ORGANIZER_STORAGE_KEY, next);
        document.cookie = `${ORGANIZER_STORAGE_KEY}=${encodeURIComponent(
          next,
        )}; path=/; max-age=259200; samesite=lax`;
      } else {
        window.localStorage.removeItem(ORGANIZER_STORAGE_KEY);
        document.cookie = `${ORGANIZER_STORAGE_KEY}=; path=/; max-age=0; samesite=lax`;
      }
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const setOrganizer = useCallback(
    (name: string) => {
      const next = organizers.includes(name) ? name : "";
      setOrganizerState(next);
      persistOrganizer(next);
    },
    [organizers, persistOrganizer],
  );

  useEffect(() => {
    if (organizer) return;
    const saved = readClientStoredOrganizer(organizers);
    if (!saved) return;
    const timer = setTimeout(() => {
      setOrganizerState(saved);
      persistOrganizer(saved);
    }, 0);
    return () => clearTimeout(timer);
  }, [organizer, organizers, persistOrganizer]);

  const value = useMemo(
    () => ({ organizer, organizers, setOrganizer }),
    [organizer, organizers, setOrganizer],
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
      organizers: [],
      setOrganizer: () => undefined,
    };
  }
  return ctx;
}
