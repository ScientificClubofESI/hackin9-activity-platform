"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Expand,
  Shrink,
} from "lucide-react";
import {
  Badge,
  BrandLogo,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageContainer,
} from "@/components/ui";
import type { JurorTeamPresentation } from "@/lib/evaluations/service";
import { formatTeamLabel } from "@/lib/formatters";
import { EvaluationsNav } from "./EvaluationsNav";

export interface JurorPresentViewProps {
  eventName: string;
  scale: { min: number; max: number };
  teams: JurorTeamPresentation[];
}

export function JurorPresentView({
  eventName,
  scale,
  teams,
}: JurorPresentViewProps) {
  const [index, setIndex] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    function onFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, []);

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen unavailable or rejected
    }
  }

  const safeIndex = teams.length > 0 ? Math.min(index, teams.length - 1) : 0;
  const currentTeam = teams[safeIndex] ?? null;

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 overflow-y-auto scrollbar-default bg-[var(--color-background)] p-6 sm:p-10"
          : "space-y-5"
      }
    >
      <PageContainer
        variant="fluid"
        withGutter={false}
        className={isFullscreen ? "space-y-6" : "space-y-5"}
      >
        {!isFullscreen ? <EvaluationsNav /> : null}

        <Card>
          <CardHeader className="mb-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <BrandLogo variant="mark" height={36} />
                <div>
                  <CardTitle>{`${eventName} — Juror Review`}</CardTitle>
                  <CardDescription>
                    Finished teams only · Hidden justifications excluded · Fixed
                    anonymous shuffle
                  </CardDescription>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void toggleFullscreen()}
                >
                  {isFullscreen ? (
                    <>
                      <Shrink className="h-4 w-4" aria-hidden="true" />
                      <span>Exit fullscreen</span>
                    </>
                  ) : (
                    <>
                      <Expand className="h-4 w-4" aria-hidden="true" />
                      <span>Fullscreen</span>
                    </>
                  )}
                </Button>

                {!isFullscreen ? (
                  <Link
                    href="/tech/evaluations/live"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-3 py-1.5 text-[var(--text-xs)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back</span>
                  </Link>
                ) : null}
              </div>
            </div>
          </CardHeader>
        </Card>

        {teams.length === 0 || !currentTeam ? (
          <Card>
            <EmptyState
              title="No finished presentations yet"
              description="Teams appear here once their presentation is marked Finished in Presentation Control."
            />
          </Card>
        ) : (
          <div className="space-y-5">
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Badge variant="cyan" className="tabular-nums">
                      {`Team ${safeIndex + 1} of ${teams.length}`}
                    </Badge>
                    <h2 className="text-[var(--text-2xl)] font-semibold leading-[var(--leading-tight)] tracking-[var(--tracking-tight)] text-[var(--color-text-primary)] sm:text-[var(--text-big-screen)]">
                      {formatTeamLabel(
                        currentTeam.teamNumber,
                        currentTeam.teamName,
                      )}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="open" className="tabular-nums">
                      {currentTeam.stats.averageScore !== null
                        ? `Average: ${currentTeam.stats.averageScore}/${scale.max}`
                        : "Average: —"}
                    </Badge>
                    <Badge variant="muted" className="tabular-nums">
                      {`${currentTeam.stats.totalCount} total score(s) · ${currentTeam.cards.length} visible comment(s)`}
                    </Badge>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    disabled={safeIndex === 0}
                    onClick={() => setIndex((i) => Math.max(0, i - 1))}
                  >
                    <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                    <span>Previous team</span>
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    disabled={safeIndex >= teams.length - 1}
                    onClick={() =>
                      setIndex((i) => Math.min(teams.length - 1, i + 1))
                    }
                  >
                    <span>Next team</span>
                    <ChevronRight className="h-5 w-5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </Card>

            {currentTeam.cards.length === 0 ? (
              <Card>
                <EmptyState
                  title="No visible justifications"
                  description="All justifications for this team are hidden or none were submitted."
                />
              </Card>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {currentTeam.cards.map((card) => (
                  <Card key={card.key}>
                    <div className="flex items-start gap-4">
                      <Badge
                        variant="cyan"
                        className="shrink-0 px-3.5 py-2 text-[var(--text-lg)] font-bold tabular-nums"
                      >
                        {`${card.score}/${scale.max}`}
                      </Badge>
                      <p
                        dir="auto"
                        className="max-w-[var(--layout-prose-max)] min-w-0 flex-1 text-[var(--text-xl)] font-normal leading-[var(--leading-relaxed)] text-[var(--color-text-primary)] sm:text-[var(--text-2xl)]"
                      >
                        {card.justification}
                      </p>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}
      </PageContainer>
    </div>
  );
}
