"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Disc3,
  Expand,
  Lock,
  Radio,
  Shrink,
  Sparkles,
  Volume2,
  VolumeX,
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
} from "@/components/ui";
import { apiFetch, markLocalMutation } from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";
import { WHEEL_MUTE_STORAGE_KEY, WheelSoundEngine } from "@/lib/wheel/sound";
import {
  computeTargetRotation,
  getSegmentIndexAtAngle,
} from "@/lib/wheel/wheelGeometry";
import type {
  WheelOrderRow,
  WheelSnapshot,
  WheelSpinResult,
} from "@/lib/wheel/wheelState";
import { SpinningWheelSvg } from "./SpinningWheelSvg";
import { WheelConfetti } from "./WheelConfetti";
import {
  WINNER_POPUP_DURATION_MS,
  WINNER_POPUP_EXIT_MS,
  WinnerPopup,
} from "./WinnerPopup";

type SpinPhase = "idle" | "spinning" | "suspense" | "reveal";

export const FULLSCREEN_CONTROLS_IDLE_MS = 3000;
export const AUTO_REVEAL_LAST_TEAM = false;

export interface WheelViewProps {
  initialSnapshot: WheelSnapshot;
  /** @deprecated Kept optional for caller compatibility. */
  eventName?: string;
  initialBigScreen?: boolean;
  previewOnly?: boolean;
}

function subscribeWheelPrefs(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  window.addEventListener("wheel-mute-change", callback);
  window.addEventListener("storage", callback);
  mq.addEventListener("change", callback);
  return () => {
    window.removeEventListener("wheel-mute-change", callback);
    window.removeEventListener("storage", callback);
    mq.removeEventListener("change", callback);
  };
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getMutedSnapshot(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const stored = window.localStorage.getItem(WHEEL_MUTE_STORAGE_KEY);
    if (stored === "1") return true;
    if (stored === "0") return false;
  } catch {
    // Ignore storage restriction
  }
  return getReducedMotionSnapshot();
}

export function WheelView({
  initialSnapshot,
  initialBigScreen = false,
  previewOnly = false,
}: WheelViewProps) {
  const { organizer } = useOrganizer();
  const [snapshot, setSnapshot] = useState<WheelSnapshot>(initialSnapshot);
  const [fullScreenStage, setFullScreenStage] = useState(initialBigScreen);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [phase, setPhase] = useState<SpinPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [pendingResult, setPendingResult] = useState<WheelSpinResult | null>(
    null,
  );
  const [popupClosing, setPopupClosing] = useState(false);
  const [recentSlotNumber, setRecentSlotNumber] = useState<number | null>(null);
  const [winningTeamNumber, setWinningTeamNumber] = useState<number | null>(
    null,
  );
  const [showConfetti, setShowConfetti] = useState(false);
  const [orderCompleteCelebrate, setOrderCompleteCelebrate] = useState(false);

  const [closeOpen, setCloseOpen] = useState(false);
  const [closingPurchases, setClosingPurchases] = useState(false);
  const reducedMotion = useSyncExternalStore(
    subscribeWheelPrefs,
    getReducedMotionSnapshot,
    () => false,
  );
  const muted = useSyncExternalStore(
    subscribeWheelPrefs,
    getMutedSnapshot,
    () => true,
  );

  const wheelRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<HTMLDivElement | null>(null);
  const soundRef = useRef<WheelSoundEngine | null>(null);
  const rafRef = useRef<number>(0);
  const pointerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const angleRef = useRef(0);
  const phaseRef = useRef<SpinPhase>("idle");
  const pendingResultRef = useRef<WheelSpinResult | null>(null);
  const popupClosingRef = useRef(false);
  const enteredViaFullscreenApiRef = useRef(false);
  const autoRevealedLastRef = useRef(false);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    pendingResultRef.current = pendingResult;
  }, [pendingResult]);

  useEffect(() => {
    soundRef.current?.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    mountedRef.current = true;
    const engine = new WheelSoundEngine(muted);
    soundRef.current = engine;

    if (typeof window === "undefined") {
      return () => {
        mountedRef.current = false;
        engine.close();
        soundRef.current = null;
      };
    }

    const onFullscreenChange = () => {
      if (!document.fullscreenElement && enteredViaFullscreenApiRef.current) {
        enteredViaFullscreenApiRef.current = false;
        setFullScreenStage(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);

    return () => {
      mountedRef.current = false;
      cancelAnimationFrame(rafRef.current);
      if (pointerTimerRef.current) clearTimeout(pointerTimerRef.current);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      for (const timer of phaseTimersRef.current) clearTimeout(timer);
      phaseTimersRef.current = [];
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      engine.close();
      soundRef.current = null;
    };
    // Audio engine initialized once; muted state updates sync in separate effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Full-screen floating controls fade out after 3s without mouse/key activity and return on movement.
  useEffect(() => {
    if (!fullScreenStage || typeof window === "undefined") return;

    const resetIdleTimer = () => {
      setControlsVisible(true);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setControlsVisible(false);
        }
      }, FULLSCREEN_CONTROLS_IDLE_MS);
    };

    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        setControlsVisible(false);
      }
    }, FULLSCREEN_CONTROLS_IDLE_MS);

    window.addEventListener("mousemove", resetIdleTimer);
    window.addEventListener("pointermove", resetIdleTimer);
    window.addEventListener("keydown", resetIdleTimer);
    window.addEventListener("touchstart", resetIdleTimer);

    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      window.removeEventListener("mousemove", resetIdleTimer);
      window.removeEventListener("pointermove", resetIdleTimer);
      window.removeEventListener("keydown", resetIdleTimer);
      window.removeEventListener("touchstart", resetIdleTimer);
    };
  }, [fullScreenStage]);

  const refresh = useCallback(async () => {
    if (previewOnly || phaseRef.current !== "idle") return;
    try {
      const res = await fetch("/api/tech/wheel", { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as WheelSnapshot;
      if (mountedRef.current && phaseRef.current === "idle") {
        setSnapshot(next);
        angleRef.current = 0;
        if (wheelRef.current) {
          wheelRef.current.style.transform = "rotate(0deg)";
        }
      }
    } catch {
      // Ignore background refresh error
    }
  }, [previewOnly]);

  useEffect(() => {
    if (previewOnly) return;
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "ranking_updated" }, () => {
        void refresh();
      })
      .on("broadcast", { event: "activity_state_updated" }, () => {
        void refresh();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [previewOnly, refresh]);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      if (mountedRef.current) fn();
    }, ms);
    phaseTimersRef.current.push(id);
    return id;
  }, []);

  const clearPhaseTimers = useCallback(() => {
    for (const id of phaseTimersRef.current) clearTimeout(id);
    phaseTimersRef.current = [];
  }, []);

  const finalizeWinnerCollapse = useCallback(() => {
    const resolved = pendingResultRef.current;
    if (!resolved) {
      setPopupClosing(false);
      popupClosingRef.current = false;
      setWinningTeamNumber(null);
      setPhase("idle");
      return;
    }

    pendingResultRef.current = null;
    setPendingResult(null);
    setPopupClosing(false);
    popupClosingRef.current = false;
    setWinningTeamNumber(null);
    setRecentSlotNumber(resolved.slot.slotNumber);
    setSnapshot(resolved.snapshot);
    angleRef.current = 0;
    if (wheelRef.current) {
      wheelRef.current.style.transform = "rotate(0deg)";
    }
    setPhase("idle");

    if (resolved.snapshot.slotDrawDone) {
      setOrderCompleteCelebrate(true);
      if (!reducedMotion) {
        setShowConfetti(true);
        scheduleTimer(() => setShowConfetti(false), 2500);
      }
    }
  }, [reducedMotion, scheduleTimer]);

  const dismissPopup = useCallback(() => {
    if (phaseRef.current !== "reveal" || popupClosingRef.current) return;
    clearPhaseTimers();
    setShowConfetti(false);
    popupClosingRef.current = true;
    setPopupClosing(true);

    const exitDelay = reducedMotion ? 160 : WINNER_POPUP_EXIT_MS;
    scheduleTimer(() => {
      finalizeWinnerCollapse();
    }, exitDelay);
  }, [clearPhaseTimers, finalizeWinnerCollapse, reducedMotion, scheduleTimer]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    soundRef.current?.setMuted(next);
    try {
      window.localStorage.setItem(WHEEL_MUTE_STORAGE_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event("wheel-mute-change"));
    } catch {
      // Ignore storage error
    }
  }, [muted]);

  const flickPointer = useCallback((speedRatio: number) => {
    if (!pointerRef.current) return;
    const angle = -Math.round(12 + speedRatio * 14);
    pointerRef.current.style.transform = `translateX(-50%) rotate(${angle}deg)`;
    if (pointerTimerRef.current) clearTimeout(pointerTimerRef.current);
    pointerTimerRef.current = setTimeout(() => {
      if (pointerRef.current) {
        pointerRef.current.style.transform = "translateX(-50%) rotate(0deg)";
      }
    }, 55);
  }, []);

  const enterFullScreen = useCallback(async () => {
    setControlsVisible(true);
    setFullScreenStage(true);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/tech/evaluations/wheel?screen=1");
    }
    if (
      typeof document !== "undefined" &&
      !document.fullscreenElement &&
      document.documentElement.requestFullscreen
    ) {
      try {
        enteredViaFullscreenApiRef.current = true;
        await document.documentElement.requestFullscreen();
      } catch {
        enteredViaFullscreenApiRef.current = false;
      }
    }
  }, []);

  const exitFullScreen = useCallback(async () => {
    enteredViaFullscreenApiRef.current = false;
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      document.exitFullscreen
    ) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore fullscreen exit failure
      }
    }
    setFullScreenStage(false);
    setControlsVisible(true);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/tech/evaluations/wheel");
    }
  }, []);

  const purchasesOpen = snapshot.slotPurchasesStatus === "open";
  const drawComplete =
    snapshot.slotDrawDone ||
    (snapshot.totalSlotsCount > 0 && snapshot.remainingSlotsCount === 0);
  const isLastTeam =
    !purchasesOpen && !drawComplete && snapshot.remainingTeams.length === 1;
  const actionLabel = isLastTeam ? "Reveal last team" : "Spin";
  const canSpin =
    phase === "idle" &&
    !purchasesOpen &&
    !drawComplete &&
    snapshot.remainingTeams.length > 0 &&
    (previewOnly || Boolean(organizer.trim()));

  const runPreviewSpin = useCallback(async (): Promise<WheelSpinResult> => {
    const isLast = snapshot.remainingTeams.length === 1;
    await new Promise((r) => setTimeout(r, isLast ? 80 : 250));
    const idx = isLast
      ? 0
      : Math.floor(Math.random() * snapshot.remainingTeams.length);
    const chosen = snapshot.remainingTeams[idx];
    const nextSlot = snapshot.slots.find((s) => s.teamNumber === null)!;
    const updatedSlot: WheelOrderRow = {
      ...nextSlot,
      teamNumber: chosen.teamNumber,
      teamName: chosen.teamName,
      origin: "draw",
      assignedAt: new Date().toISOString(),
    };
    const nextSlots = snapshot.slots.map((s) =>
      s.slotNumber === updatedSlot.slotNumber ? updatedSlot : s,
    );
    const nextTeams = snapshot.remainingTeams.filter(
      (t) => t.teamNumber !== chosen.teamNumber,
    );
    const nextFreeSlots = nextSlots.filter((s) => s.teamNumber === null);
    const nextSnapshot: WheelSnapshot = {
      ...snapshot,
      slots: nextSlots,
      remainingTeams: nextTeams,
      remainingSlotsCount: nextFreeSlots.length,
      slotDrawDone: nextFreeSlots.length === 0,
    };
    return {
      team: chosen,
      slot: updatedSlot,
      remainingTeams: nextTeams,
      remainingSlots: nextFreeSlots,
      snapshot: nextSnapshot,
      lastRemaining: isLast,
    };
  }, [snapshot]);

  const triggerRevealSequence = useCallback(
    (result: WheelSpinResult, immediate = false) => {
      pendingResultRef.current = result;
      setPendingResult(result);
      setWinningTeamNumber(result.team.teamNumber);

      const openPopup = () => {
        soundRef.current?.playChime();
        setPopupClosing(false);
        popupClosingRef.current = false;
        setPhase("reveal");
        if (!reducedMotion) {
          setShowConfetti(true);
        }

        scheduleTimer(() => {
          dismissPopup();
        }, WINNER_POPUP_DURATION_MS);
      };

      if (immediate) {
        openPopup();
        return;
      }

      setPhase("suspense");
      scheduleTimer(openPopup, reducedMotion ? 120 : 800);
    },
    [dismissPopup, reducedMotion, scheduleTimer],
  );

  const handleSpin = useCallback(async () => {
    if (!canSpin) return;

    const preSpinTeams = snapshot.remainingTeams;
    if (preSpinTeams.length === 0) return;

    const isLastTeamSpin = preSpinTeams.length === 1;
    clearPhaseTimers();
    setError(null);
    setRecentSlotNumber(null);
    setWinningTeamNumber(null);
    setPendingResult(null);
    pendingResultRef.current = null;
    setOrderCompleteCelebrate(false);
    setPhase("spinning");
    if (!isLastTeamSpin) {
      soundRef.current?.playWhoosh();
    }

    let spinRequest: Promise<WheelSpinResult>;
    if (previewOnly) {
      spinRequest = runPreviewSpin();
    } else {
      markLocalMutation("wheel");
      spinRequest = apiFetch("/api/tech/wheel/spin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer }),
      }).then(async (res) => {
        const data = (await res.json()) as Partial<WheelSpinResult> & {
          error?: string;
        };
        if (!res.ok || !data.team || !data.slot || !data.snapshot) {
          throw new Error(data.error ?? UI_TEXT.common.unexpectedError);
        }
        return data as WheelSpinResult;
      });
    }

    if (isLastTeamSpin || reducedMotion) {
      try {
        const result = await spinRequest;
        if (!mountedRef.current) return;
        triggerRevealSequence(result, isLastTeamSpin);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error ? err.message : UI_TEXT.common.unexpectedError,
        );
        setPhase("idle");
      }
      return;
    }

    let resolvedResult: WheelSpinResult | null = null;
    let requestFailed = false;
    let decelStartMs: number | null = null;
    let decelStartAngle = angleRef.current;
    let decelTargetAngle = angleRef.current;
    const decelDurationMs = 5800;
    const accelStartMs = performance.now();
    let lastFrameMs = accelStartMs;
    let lastSegIndex = getSegmentIndexAtAngle(
      angleRef.current,
      preSpinTeams.length,
    );

    const frame = (now: number) => {
      if (!mountedRef.current || requestFailed) return;
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;

      let speedRatio = 1;

      if (resolvedResult && decelStartMs === null) {
        const winnerIndex = preSpinTeams.findIndex(
          (t) => t.teamNumber === resolvedResult!.team.teamNumber,
        );
        const safeWinnerIdx = winnerIndex >= 0 ? winnerIndex : 0;
        decelStartMs = now;
        decelStartAngle = angleRef.current;
        decelTargetAngle = computeTargetRotation(
          decelStartAngle,
          preSpinTeams.length,
          safeWinnerIdx,
          6,
        );
      }

      if (decelStartMs !== null && resolvedResult) {
        const t = Math.min(1, (now - decelStartMs) / decelDurationMs);
        const eased = 1 - Math.pow(1 - t, 4);
        const wobble =
          t > 0.92 && t < 1
            ? Math.sin(((t - 0.92) / 0.08) * Math.PI) * 1.1
            : 0;
        angleRef.current =
          decelStartAngle + (decelTargetAngle - decelStartAngle) * eased + wobble;
        speedRatio = Math.pow(1 - t, 2);

        if (wheelRef.current) {
          wheelRef.current.style.transform = `rotate(${angleRef.current.toFixed(2)}deg)`;
        }

        const segIdx = getSegmentIndexAtAngle(
          angleRef.current,
          preSpinTeams.length,
        );
        if (segIdx !== lastSegIndex) {
          lastSegIndex = segIdx;
          flickPointer(speedRatio);
          soundRef.current?.playTick(speedRatio);
        }

        if (t >= 1) {
          angleRef.current = decelTargetAngle;
          if (wheelRef.current) {
            wheelRef.current.style.transform = `rotate(${decelTargetAngle.toFixed(2)}deg)`;
          }
          triggerRevealSequence(resolvedResult);
          return;
        }
      } else {
        const elapsedSec = (now - accelStartMs) / 1000;
        const speedDegPerSec = Math.min(720, 180 + elapsedSec * 900);
        speedRatio = speedDegPerSec / 720;
        angleRef.current += speedDegPerSec * dtSec;

        if (wheelRef.current) {
          wheelRef.current.style.transform = `rotate(${angleRef.current.toFixed(2)}deg)`;
        }

        const segIdx = getSegmentIndexAtAngle(
          angleRef.current,
          preSpinTeams.length,
        );
        if (segIdx !== lastSegIndex) {
          lastSegIndex = segIdx;
          flickPointer(speedRatio);
          soundRef.current?.playTick(speedRatio);
        }
      }

      rafRef.current = requestAnimationFrame(frame);
    };

    rafRef.current = requestAnimationFrame(frame);

    try {
      resolvedResult = await spinRequest;
    } catch (err) {
      requestFailed = true;
      cancelAnimationFrame(rafRef.current);
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : UI_TEXT.common.unexpectedError,
        );
        setPhase("idle");
      }
    }
  }, [
    canSpin,
    clearPhaseTimers,
    flickPointer,
    organizer,
    previewOnly,
    reducedMotion,
    runPreviewSpin,
    snapshot.remainingTeams,
    triggerRevealSequence,
  ]);

  // Keyboard shortcut: Space or Enter starts spin when idle and no popup/dialog is open.
  useEffect(() => {
    if (previewOnly || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (closeOpen || phaseRef.current !== "idle") return;
      if (e.key !== " " && e.key !== "Enter") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(target.tagName)
      ) {
        return;
      }
      if (canSpin) {
        e.preventDefault();
        void handleSpin();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canSpin, closeOpen, handleSpin, previewOnly]);

  useEffect(() => {
    if (snapshot.remainingTeams.length > 1) {
      autoRevealedLastRef.current = false;
    }
  }, [snapshot.remainingTeams.length]);

  useEffect(() => {
    if (
      !AUTO_REVEAL_LAST_TEAM ||
      phase !== "idle" ||
      !isLastTeam ||
      !canSpin ||
      autoRevealedLastRef.current
    ) {
      return;
    }
    autoRevealedLastRef.current = true;
    scheduleTimer(() => {
      void handleSpin();
    }, 50);
  }, [canSpin, handleSpin, isLastTeam, phase, scheduleTimer]);

  async function handleConfirmClosePurchases() {
    if (previewOnly) {
      setSnapshot((prev) => ({ ...prev, slotPurchasesStatus: "closed" }));
      setCloseOpen(false);
      return;
    }
    if (!organizer.trim()) {
      setError(UI_TEXT.tech.organizerRequired);
      setCloseOpen(false);
      return;
    }
    setClosingPurchases(true);
    setError(null);
    try {
      const res = await apiFetch("/api/tech/purchases/slots/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizer }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        setCloseOpen(false);
        return;
      }
      await refresh();
      setCloseOpen(false);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
      setCloseOpen(false);
    } finally {
      setClosingPurchases(false);
    }
  }

  const winnerPopupNode =
    phase === "reveal" && pendingResult ? (
      <WinnerPopup
        teamName={pendingResult.team.teamName}
        closing={popupClosing}
        reducedMotion={reducedMotion}
        onDismiss={dismissPopup}
      />
    ) : null;

  // Full-screen projection layout: ONLY the wheel + discreet bottom floating controls (fade after 3s idle).
  if (fullScreenStage) {
    return (
      <div className="wheel-stage-spotlight fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden p-[var(--space-4)]">
        <WheelConfetti active={showConfetti} />

        {drawComplete && phase !== "reveal" ? (
          <div className="flex flex-col items-center space-y-[var(--space-5)] text-center">
            <h1 className="text-[var(--text-big-screen)] font-bold text-[var(--color-text-primary)]">
              Draw complete
            </h1>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => void exitFullScreen()}
            >
              <Shrink className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Exit</span>
            </Button>
          </div>
        ) : purchasesOpen ? (
          <div className="flex flex-col items-center space-y-[var(--space-4)] text-center">
            <p className="text-[var(--text-xl)] font-bold text-[var(--color-text-primary)]">
              Close slot purchases before drawing
            </p>
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => void exitFullScreen()}
            >
              <Shrink className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Exit</span>
            </Button>
          </div>
        ) : (
          <SpinningWheelSvg
            teams={snapshot.remainingTeams}
            wheelRef={wheelRef}
            pointerRef={pointerRef}
            winningTeamNumber={winningTeamNumber}
            fullScreen
          />
        )}

        {error ? (
          <div className="fixed left-1/2 top-[var(--space-4)] z-40 w-full max-w-md -translate-x-1/2 px-[var(--space-4)]">
            <Alert variant="error">{error}</Alert>
          </div>
        ) : null}

        {!(drawComplete && phase !== "reveal") && !purchasesOpen ? (
          <div
            data-testid="wheel-fullscreen-controls"
            className={`fixed bottom-[var(--space-5)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-[var(--space-2)] rounded-[var(--radius-pill)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] px-[var(--space-3)] py-[var(--space-2)] transition-opacity duration-300 ${
              controlsVisible
                ? "opacity-100"
                : "pointer-events-none opacity-0"
            }`}
          >
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={!canSpin}
              loading={phase !== "idle"}
              onClick={() => void handleSpin()}
            >
              {isLastTeam ? (
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Disc3 className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{actionLabel}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={toggleMute}
              aria-label={muted ? "Unmute wheel sound" : "Mute wheel sound"}
            >
              {muted ? (
                <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="sr-only">
                {muted ? "Unmute wheel sound" : "Mute wheel sound"}
              </span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => void exitFullScreen()}
            >
              <Shrink className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Exit</span>
            </Button>
          </div>
        ) : null}

        {winnerPopupNode}
      </div>
    );
  }

  // Normal layout: wheel left/center + live order list right
  return (
    <div className="space-y-[var(--space-5)]">
      <WheelConfetti active={showConfetti} />

      <div className="flex flex-wrap items-center justify-between gap-[var(--space-3)]">
        <div className="flex flex-wrap items-center gap-[var(--space-3)]">
          <div>
            <div className="flex flex-wrap items-center gap-[var(--space-2)]">
              <h1 className="text-[var(--text-xl)] font-bold text-[var(--color-text-primary)]">
                Presentation Order Wheel
              </h1>
              <Badge variant={drawComplete ? "open" : "cyan"}>
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {drawComplete
                    ? "Draw complete"
                    : `${snapshot.remainingTeams.length} remaining`}
                </span>
              </Badge>
            </div>
            <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
              Purchased slots stay fixed · Next lowest free slot is assigned on each spin
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-[var(--space-2)]">
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={toggleMute}
            aria-label={muted ? "Unmute wheel sound" : "Mute wheel sound"}
          >
            {muted ? (
              <>
                <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Muted</span>
              </>
            ) : (
              <>
                <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sound on</span>
              </>
            )}
          </Button>

          {!previewOnly ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => void enterFullScreen()}
              >
                <Expand className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Fullscreen</span>
              </Button>

              <Link
                href="/tech/evaluations"
                className="inline-flex min-h-11 items-center gap-[var(--space-2)] rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-[var(--space-4)] py-[var(--space-2)] text-[var(--text-sm)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Evaluations</span>
              </Link>
            </>
          ) : null}
        </div>
      </div>

      {!previewOnly && !organizer.trim() ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      {error ? <Alert variant="error">{error}</Alert> : null}

      {purchasesOpen ? (
        <Card>
          <CardHeader>
            <CardTitle>Close slot purchases before drawing</CardTitle>
            <CardDescription>
              Teams may still buy presentation positions while slot purchases are open. Close slot purchases first so the wheel contains only unslotted teams.
            </CardDescription>
          </CardHeader>
          <div className="flex flex-wrap items-center gap-[var(--space-3)]">
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={(!previewOnly && !organizer.trim()) || closingPurchases}
              onClick={() => setCloseOpen(true)}
            >
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Close slot purchases</span>
            </Button>
            {!previewOnly ? (
              <Link
                href="/tech/purchases"
                className="inline-flex min-h-11 items-center rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-[var(--space-4)] py-[var(--space-2)] text-[var(--text-sm)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
              >
                Go to Purchases
              </Link>
            ) : null}
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-[var(--space-5)] lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="wheel-stage-spotlight rounded-[var(--radius-lg)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] p-[var(--space-5)]">
          {drawComplete ? (
            <div className="flex flex-col items-center justify-center space-y-[var(--space-4)] py-[var(--space-6)] text-center">
              <CheckCircle2
                className={`h-14 w-14 text-[var(--color-brand-cyan)] ${
                  orderCompleteCelebrate ? "wheel-slot-highlight" : ""
                }`}
                aria-hidden="true"
              />
              <div className="space-y-[var(--space-2)]">
                <h2 className="text-[var(--text-2xl)] font-bold text-[var(--color-text-primary)]">
                  Order complete
                </h2>
                <p className="text-[var(--text-sm)] text-[var(--color-text-muted)]">
                  Every team now has a confirmed presentation position.
                </p>
              </div>
              {!previewOnly ? (
                <Link
                  href="/tech/evaluations"
                  className="inline-flex min-h-12 items-center gap-[var(--space-2)] rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-[var(--space-6)] py-[var(--space-3)] text-[var(--text-base)] font-bold text-[var(--color-text-dark)] hover:brightness-95"
                >
                  <span>Back to Evaluations</span>
                </Link>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col items-center space-y-[var(--space-5)]">
              <SpinningWheelSvg
                teams={snapshot.remainingTeams}
                wheelRef={wheelRef}
                pointerRef={pointerRef}
                winningTeamNumber={winningTeamNumber}
              />

              <div className="flex flex-col items-center gap-[var(--space-2)]">
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  disabled={!canSpin}
                  loading={phase !== "idle"}
                  onClick={() => void handleSpin()}
                  className="min-w-[200px]"
                >
                  {isLastTeam ? (
                    <Sparkles className="h-5 w-5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Disc3 className="h-5 w-5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{actionLabel}</span>
                </Button>
                <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                  {isLastTeam
                    ? "Press Space or Enter to reveal last team · No spin needed"
                    : "Press Space or Enter to spin · Committed immediately"}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Live Presentation Order List */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-[var(--space-2)]">
              <CardTitle>Presentation Order</CardTitle>
              <Badge
                variant={drawComplete ? "open" : "muted"}
                className="tabular-nums"
              >
                {`${snapshot.totalSlotsCount - snapshot.remainingSlotsCount}/${snapshot.totalSlotsCount}`}
              </Badge>
            </div>
            <CardDescription>Ordered by slot start time</CardDescription>
          </CardHeader>

          <ul className="space-y-[var(--space-2)]">
            {snapshot.slots.map((slot) => {
              const isRecent = recentSlotNumber === slot.slotNumber;
              return (
                <li
                  key={slot.slotNumber}
                  className={`flex items-center justify-between gap-[var(--space-3)] rounded-[var(--radius-control)] border px-[var(--space-3)] py-[var(--space-2)] transition-colors ${
                    isRecent
                      ? "wheel-slot-highlight border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)]"
                      : slot.teamNumber !== null
                        ? "border-[var(--color-border-dark)] bg-[var(--color-background)]"
                        : "border-[var(--color-border-dark)] bg-[var(--color-background)] opacity-75"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-[var(--space-3)]">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] text-[var(--text-xs)] font-bold tabular-nums text-[var(--color-text-primary)]">
                      {slot.position}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                        {slot.teamNumber !== null && slot.teamName
                          ? formatTeamLabel(slot.teamNumber, slot.teamName)
                          : "?"}
                      </p>
                      <p className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
                        {`${slot.startTime} · ${slot.grantedTimeLabel}`}
                      </p>
                    </div>
                  </div>

                  {slot.origin === "purchase" ? (
                    <Badge variant="blue">Purchased</Badge>
                  ) : slot.origin === "draw" ? (
                    <Badge variant="cyan">Drawn</Badge>
                  ) : (
                    <Badge variant="muted">?</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      {winnerPopupNode}

      <ConfirmDialog
        open={closeOpen}
        onClose={() => {
          if (!closingPurchases) setCloseOpen(false);
        }}
        onConfirm={() => void handleConfirmClosePurchases()}
        loading={closingPurchases}
        variant="danger"
        title="Close slot purchases?"
        message="Closing slot purchases cannot be undone from the interface. Once closed, you can spin the wheel for all remaining teams."
        confirmLabel="Close slot purchases"
      />
    </div>
  );
}
