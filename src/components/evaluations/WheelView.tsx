"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Disc3,
  Expand,
  Lock,
  Radio,
  Shrink,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import {
  Alert,
  Badge,
  BrandLogo,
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
  WheelTeam,
} from "@/lib/wheel/wheelState";
import { SpinningWheelSvg } from "./SpinningWheelSvg";
import { WheelConfetti } from "./WheelConfetti";

type SpinPhase = "idle" | "spinning" | "suspense" | "reveal";

export interface WheelViewProps {
  initialSnapshot: WheelSnapshot;
  eventName: string;
  initialBigScreen?: boolean;
  previewOnly?: boolean;
}

interface ActiveReveal {
  team: WheelTeam;
  slot: WheelOrderRow;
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
  eventName,
  initialBigScreen = false,
  previewOnly = false,
}: WheelViewProps) {
  const { organizer } = useOrganizer();
  const [snapshot, setSnapshot] = useState<WheelSnapshot>(initialSnapshot);
  const [bigScreen, setBigScreen] = useState(initialBigScreen);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [phase, setPhase] = useState<SpinPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [activeReveal, setActiveReveal] = useState<ActiveReveal | null>(null);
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
  const mountedRef = useRef(true);
  const angleRef = useRef(0);
  const phaseRef = useRef<SpinPhase>("idle");

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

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
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);

    return () => {
      mountedRef.current = false;
      cancelAnimationFrame(rafRef.current);
      if (pointerTimerRef.current) clearTimeout(pointerTimerRef.current);
      for (const timer of phaseTimersRef.current) clearTimeout(timer);
      phaseTimersRef.current = [];
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      engine.close();
      soundRef.current = null;
    };
    // Initial mount creates audio context handle lazily; muted updates sync separately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      // Non-fatal background sync error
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

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  }, []);

  const enterBigScreen = useCallback(() => {
    setBigScreen(true);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/tech/evaluations/wheel?screen=1");
    }
  }, []);

  const exitBigScreen = useCallback(async () => {
    if (typeof document !== "undefined" && document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore fullscreen exit failure
      }
    }
    setBigScreen(false);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/tech/evaluations/wheel");
    }
  }, []);

  const purchasesOpen = snapshot.slotPurchasesStatus === "open";
  const drawComplete =
    snapshot.slotDrawDone ||
    (snapshot.totalSlotsCount > 0 && snapshot.remainingSlotsCount === 0);
  const canSpin =
    phase === "idle" &&
    !purchasesOpen &&
    !drawComplete &&
    snapshot.remainingTeams.length > 0 &&
    (previewOnly || Boolean(organizer.trim()));

  const runPreviewSpin = useCallback(async (): Promise<WheelSpinResult> => {
    await new Promise((r) => setTimeout(r, 250));
    const idx = Math.floor(Math.random() * snapshot.remainingTeams.length);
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
    };
  }, [snapshot]);

  const triggerRevealSequence = useCallback(
    (result: WheelSpinResult) => {
      setWinningTeamNumber(result.team.teamNumber);
      setPhase("suspense");

      scheduleTimer(() => {
        soundRef.current?.playChime();
        setShowConfetti(true);
        setActiveReveal({ team: result.team, slot: result.slot });
        setPhase("reveal");
        setRecentSlotNumber(result.slot.slotNumber);
        setSnapshot(result.snapshot);
        angleRef.current = 0;
        if (wheelRef.current) {
          wheelRef.current.style.transform = "rotate(0deg)";
        }

        scheduleTimer(() => {
          setShowConfetti(false);
          setActiveReveal(null);
          setWinningTeamNumber(null);
          setPhase("idle");
          if (result.snapshot.slotDrawDone) {
            setOrderCompleteCelebrate(true);
            setShowConfetti(true);
            scheduleTimer(() => setShowConfetti(false), 2500);
          }
        }, 2300);
      }, reducedMotion ? 150 : 800);
    },
    [reducedMotion, scheduleTimer],
  );

  const handleSpin = useCallback(async () => {
    if (!canSpin) return;

    const preSpinTeams = snapshot.remainingTeams;
    if (preSpinTeams.length === 0) return;

    clearPhaseTimers();
    setError(null);
    setRecentSlotNumber(null);
    setWinningTeamNumber(null);
    setOrderCompleteCelebrate(false);
    setPhase("spinning");
    soundRef.current?.playWhoosh();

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

    if (reducedMotion) {
      try {
        const result = await spinRequest;
        if (!mountedRef.current) return;
        triggerRevealSequence(result);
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
        // Smooth quartic ease-out with subtle micro-settle near the end.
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
        // Accelerate quickly to smooth cruise speed (~720 deg/s) while waiting for API response.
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

  // Keyboard shortcut: Space or Enter spins when focus is not inside a dialog/control.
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

  const stageContent = (
    <div
      className={
        bigScreen
          ? "wheel-stage-spotlight fixed inset-0 z-50 flex flex-col overflow-y-auto scrollbar-default p-[var(--space-4)] sm:p-[var(--space-6)]"
          : "space-y-[var(--space-5)]"
      }
    >
      <WheelConfetti active={showConfetti} />

      {/* Stage Header Controls */}
      <div
        className={`flex flex-wrap items-center justify-between gap-[var(--space-3)] ${
          bigScreen ? "mx-auto w-full max-w-7xl" : ""
        }`}
      >
        <div className="flex flex-wrap items-center gap-[var(--space-3)]">
          {bigScreen ? <BrandLogo variant="mark" height={42} /> : null}
          <div>
            <div className="flex flex-wrap items-center gap-[var(--space-2)]">
              <h1
                className={
                  bigScreen
                    ? "text-[var(--text-2xl)] font-bold text-[var(--color-text-primary)]"
                    : "text-[var(--text-xl)] font-bold text-[var(--color-text-primary)]"
                }
              >
                {bigScreen ? `${eventName} — Order Wheel` : "Presentation Order Wheel"}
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
              {`Purchased slots stay fixed · Next lowest free slot is assigned on each spin`}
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
                onClick={() => void toggleFullscreen()}
              >
                {isFullscreen ? (
                  <>
                    <Shrink className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Exit fullscreen</span>
                  </>
                ) : (
                  <>
                    <Expand className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Fullscreen</span>
                  </>
                )}
              </Button>

              {bigScreen ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="md"
                  onClick={() => void exitBigScreen()}
                >
                  <span>Exit big screen</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={enterBigScreen}
                >
                  <Expand className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Big screen</span>
                </Button>
              )}

              {!bigScreen ? (
                <Link
                  href="/tech/evaluations"
                  className="inline-flex min-h-11 items-center gap-[var(--space-2)] rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-[var(--space-4)] py-[var(--space-2)] text-[var(--text-sm)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                >
                  <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Evaluations</span>
                </Link>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {!previewOnly && !organizer.trim() ? (
        <div className={bigScreen ? "mx-auto w-full max-w-7xl" : ""}>
          <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
        </div>
      ) : null}

      {error ? (
        <div className={bigScreen ? "mx-auto w-full max-w-7xl" : ""}>
          <Alert variant="error">{error}</Alert>
        </div>
      ) : null}

      {/* Blocking notice if slot purchases are still open */}
      {purchasesOpen ? (
        <div className={bigScreen ? "mx-auto w-full max-w-7xl" : ""}>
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
        </div>
      ) : null}

      {/* Main 2-column Stage: Wheel left/center, Live Order List right */}
      <div
        className={`grid grid-cols-1 items-start gap-[var(--space-5)] lg:grid-cols-[minmax(0,1fr)_380px] ${
          bigScreen ? "mx-auto w-full max-w-7xl flex-1 items-center" : ""
        }`}
      >
        <div
          className={`rounded-[var(--radius-lg)] border border-[var(--color-border-dark)] p-[var(--space-5)] ${
            bigScreen
              ? "wheel-stage-spotlight"
              : "wheel-stage-spotlight bg-[var(--color-surface-dark)]"
          }`}
        >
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
                  <Disc3 className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Spin</span>
                </Button>
                <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                  Press Space or Enter to spin · Committed immediately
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
              <Badge variant={drawComplete ? "open" : "muted"} className="tabular-nums">
                {`${snapshot.totalSlotsCount - snapshot.remainingSlotsCount}/${snapshot.totalSlotsCount}`}
              </Badge>
            </div>
            <CardDescription>
              Ordered by slot start time
            </CardDescription>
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

      {/* Reveal Spotlight Overlay */}
      {phase === "reveal" && activeReveal ? (
        <div
          role="status"
          aria-live="assertive"
          className="wheel-reveal-backdrop fixed inset-0 z-40 flex items-center justify-center p-[var(--space-4)]"
        >
          <div className="wheel-stage-glow max-w-xl rounded-[var(--radius-lg)] border border-[var(--color-brand-cyan)] bg-[var(--color-surface-dark)] p-[var(--space-6)] text-center">
            <p className="text-[var(--text-xs)] font-bold uppercase tracking-widest text-[var(--color-brand-cyan)]">
              {`Position ${activeReveal.slot.position} · ${activeReveal.slot.startTime}`}
            </p>
            <p className="mt-[var(--space-3)] text-[var(--text-big-screen)] font-bold leading-tight text-[var(--color-text-primary)]">
              {formatTeamLabel(
                activeReveal.team.teamNumber,
                activeReveal.team.teamName,
              )}
            </p>
            <p className="mt-[var(--space-2)] text-[var(--text-sm)] text-[var(--color-text-muted)]">
              {`${formatTeamLabel(activeReveal.team.teamNumber, activeReveal.team.teamName)} · Position ${activeReveal.slot.position} · ${activeReveal.slot.startTime}`}
            </p>
          </div>
        </div>
      ) : null}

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

  return stageContent;
}
