type LoadingListener = (activeCount: number) => void;

const listeners = new Set<LoadingListener>();
let activeTaskCount = 0;

const lastMutationByScope = new Map<string, number>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener(activeTaskCount);
  }
}

export function getActiveLoadingTasks(): number {
  return activeTaskCount;
}

export function subscribeLoadingTasks(listener: LoadingListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function startLoadingTask(): void {
  activeTaskCount += 1;
  notifyListeners();
}

export function finishLoadingTask(): void {
  activeTaskCount = Math.max(0, activeTaskCount - 1);
  notifyListeners();
}

export function resetLoadingTasksForTest(): void {
  activeTaskCount = 0;
  lastMutationByScope.clear();
  notifyListeners();
}

export type ClientOrganizerKind = "listed" | "other";

let activeOrganizerKind: ClientOrganizerKind = "listed";

export function setActiveOrganizerKind(kind: ClientOrganizerKind): void {
  activeOrganizerKind = kind;
}

export function getActiveOrganizerKind(): ClientOrganizerKind {
  return activeOrganizerKind;
}

/**
 * Shared client fetch wrapper for user-triggered actions.
 * Ref-counts overlapping requests so the thin top progress bar shows
 * consistently across the entire app without duplicate button spinners,
 * and automatically propagates `organizerKind: "other"` when a free organizer
 * name is active in the tech top bar.
 */
export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Response> {
  let effectiveInit = init;
  if (activeOrganizerKind === "other") {
    const headers = new Headers(init?.headers);
    if (!headers.has("x-organizer-kind")) {
      headers.set("x-organizer-kind", "other");
    }
    let nextBody = init?.body;
    if (typeof init?.body === "string") {
      try {
        const parsed: unknown = JSON.parse(init.body);
        if (
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed) &&
          typeof (parsed as { organizer?: unknown }).organizer === "string" &&
          !("organizerKind" in parsed)
        ) {
          nextBody = JSON.stringify({
            ...(parsed as Record<string, unknown>),
            organizerKind: "other",
          });
        }
      } catch {
        // Non-JSON string body stays unchanged
      }
    }
    effectiveInit = {
      ...init,
      headers,
      ...(nextBody !== undefined ? { body: nextBody } : {}),
    };
  }

  startLoadingTask();
  try {
    return await fetchImpl(input, effectiveInit);
  } finally {
    finishLoadingTask();
  }
}

/**
 * Records a recent local mutation for `scope` so the Realtime broadcast echo
 * emitted by that same action does not trigger a redundant client refetch.
 */
export function markLocalMutation(scope: string, nowMs = Date.now()): void {
  lastMutationByScope.set(scope, nowMs);
}

export function shouldSkipRealtimeEcho(
  scope: string,
  windowMs = 1_500,
  nowMs = Date.now(),
): boolean {
  const last = lastMutationByScope.get(scope);
  if (last === undefined) return false;
  if (nowMs - last <= windowMs) {
    lastMutationByScope.delete(scope);
    return true;
  }
  lastMutationByScope.delete(scope);
  return false;
}

