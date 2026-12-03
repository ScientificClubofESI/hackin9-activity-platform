import type { RefObject } from "react";
import { getSegmentTone, type WheelTone } from "@/lib/wheel/wheelGeometry";
import type { WheelTeam } from "@/lib/wheel/wheelState";

export interface SpinningWheelSvgProps {
  teams: WheelTeam[];
  wheelRef: RefObject<HTMLDivElement | null>;
  pointerRef: RefObject<HTMLDivElement | null>;
  winningTeamNumber?: number | null;
  /** Size to fill ~90% of viewport minor axis in full-screen projection mode. */
  fullScreen?: boolean;
}

const TONE_FILL: Record<WheelTone, string> = {
  blue: "var(--color-brand-blue)",
  navy: "var(--color-surface-dark)",
  cyan: "var(--color-brand-cyan)",
};

const TONE_TEXT: Record<WheelTone, string> = {
  blue: "var(--color-brand-white)",
  navy: "var(--color-brand-white)",
  cyan: "var(--color-text-dark)",
};

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  // 0 deg corresponds to 12 o'clock (-90 deg in standard SVG trigonometry).
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildWedgePath(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x.toFixed(3)} ${start.y.toFixed(3)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(3)} ${end.y.toFixed(3)} Z`;
}

function formatWheelLabel(team: WheelTeam, segmentCount: number): string {
  const name = team.teamName.trim();
  const maxLen = segmentCount <= 5 ? 18 : segmentCount <= 9 ? 15 : 12;
  return name.length > maxLen ? `${name.slice(0, maxLen - 1)}…` : name;
}

/**
 * High-contrast SVG wheel displaying team names only, using brand tokens
 * and 60 fps hardware-accelerated CSS transforms.
 */
export function SpinningWheelSvg({
  teams,
  wheelRef,
  pointerRef,
  winningTeamNumber = null,
  fullScreen = false,
}: SpinningWheelSvgProps) {
  const count = teams.length;
  const cx = 250;
  const cy = 250;
  const outerR = 232;
  const labelR = count <= 2 ? 128 : count <= 8 ? 148 : 158;
  const fontSize = count <= 4 ? 19 : count <= 8 ? 16 : count <= 12 ? 13.5 : 11.5;
  const sliceDeg = count > 0 ? 360 / count : 360;

  return (
    <div
      className={`relative mx-auto aspect-square select-none ${
        fullScreen
          ? "h-[min(88vh,88vw)] w-[min(88vh,88vw)]"
          : "w-full max-w-[480px]"
      }`}
    >
      {/* Fixed 12-o'clock pointer that flicks across segment boundaries */}
      <div
        ref={pointerRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-0 z-20 -translate-x-1/2 origin-top will-change-transform"
        style={{ transform: "translateX(-50%) rotate(0deg)" }}
      >
        <svg width="36" height="44" viewBox="0 0 36 44">
          <polygon
            points="18,40 4,6 32,6"
            fill="var(--color-brand-cyan)"
            stroke="var(--color-background)"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <circle
            cx="18"
            cy="9"
            r="4"
            fill="var(--color-background)"
          />
        </svg>
      </div>

      {/* Outer illuminated rim + GPU-rotated wheel disk */}
      <div className="wheel-stage-glow h-full w-full rounded-full p-2">
        <div
          ref={wheelRef}
          className="h-full w-full will-change-transform"
          style={{ transform: "rotate(0deg)" }}
        >
          <svg
            viewBox="0 0 500 500"
            className="h-full w-full"
            role="img"
            aria-label={
              count === 0
                ? "Empty presentation wheel"
                : `Presentation order wheel with ${count} team(s)`
            }
          >
            {/* Outer rim ring */}
            <circle
              cx={cx}
              cy={cy}
              r={outerR + 8}
              fill="var(--color-background)"
              stroke="var(--color-border-strong)"
              strokeWidth="4"
            />

            {count === 0 ? (
              <circle
                cx={cx}
                cy={cy}
                r={outerR}
                fill="var(--color-surface-dark)"
                stroke="var(--color-border-dark)"
                strokeWidth="2"
              />
            ) : count === 1 ? (
              <g>
                <circle
                  cx={cx}
                  cy={cy}
                  r={outerR}
                  fill={TONE_FILL.blue}
                  stroke={
                    winningTeamNumber === teams[0].teamNumber
                      ? "var(--color-brand-white)"
                      : "var(--color-background)"
                  }
                  strokeWidth={
                    winningTeamNumber === teams[0].teamNumber ? "4" : "3"
                  }
                />
                <text
                  x={cx}
                  y={cy - 86}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={TONE_TEXT.blue}
                  fontSize="20"
                  fontWeight="700"
                >
                  {formatWheelLabel(teams[0], 1)}
                </text>
              </g>
            ) : (
              teams.map((team, idx) => {
                const startDeg = idx * sliceDeg;
                const endDeg = (idx + 1) * sliceDeg;
                const midDeg = startDeg + sliceDeg / 2;
                const tone = getSegmentTone(idx, count);
                const isWinner = winningTeamNumber === team.teamNumber;
                const labelPos = polarToCartesian(cx, cy, labelR, midDeg);
                // Flip labels in the left hemisphere slightly so text stays readable.
                const textRot = midDeg > 180 ? midDeg + 90 : midDeg - 90;

                return (
                  <g key={team.teamNumber}>
                    <path
                      d={buildWedgePath(cx, cy, outerR, startDeg, endDeg)}
                      fill={TONE_FILL[tone]}
                      stroke={
                        isWinner
                          ? "var(--color-brand-white)"
                          : "var(--color-background)"
                      }
                      strokeWidth={isWinner ? "4" : "2.5"}
                    />
                    <text
                      x={labelPos.x}
                      y={labelPos.y}
                      fill={TONE_TEXT[tone]}
                      fontSize={fontSize}
                      fontWeight="700"
                      textAnchor="middle"
                      dominantBaseline="central"
                      transform={`rotate(${textRot} ${labelPos.x} ${labelPos.y})`}
                    >
                      {formatWheelLabel(team, count)}
                    </text>
                  </g>
                );
              })
            )}

            {/* Center hub */}
            <circle
              cx={cx}
              cy={cy}
              r="34"
              fill="var(--color-background)"
              stroke="var(--color-brand-cyan)"
              strokeWidth="4"
            />
            <circle cx={cx} cy={cy} r="10" fill="var(--color-brand-cyan)" />
          </svg>
        </div>
      </div>
    </div>
  );
}
