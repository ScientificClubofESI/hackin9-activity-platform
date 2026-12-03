/**
 * Pure angle and pointer calculations for the presentation order wheel.
 * Coordinates use degrees clockwise from 12 o'clock (top pointer = 0 deg).
 */

/** Normalizes any angle in degrees into [0, 360). */
export function normalizeAngle(angleDeg: number): number {
  const mod = angleDeg % 360;
  return mod < 0 ? mod + 360 : mod;
}

/**
 * Returns the 0-based segment index currently aligned under the top pointer (0 deg)
 * when the wheel SVG has CSS rotation `rotationDeg` clockwise.
 */
export function getSegmentIndexAtAngle(
  rotationDeg: number,
  segmentCount: number,
): number {
  if (segmentCount <= 0) return 0;
  if (segmentCount === 1) return 0;
  const sliceAngle = 360 / segmentCount;
  // A wheel rotated clockwise by R puts local angle ((360 - norm(R)) mod 360) at 12 o'clock.
  const localUnderPointer = normalizeAngle(360 - normalizeAngle(rotationDeg));
  return Math.floor(localUnderPointer / sliceAngle) % segmentCount;
}

/**
 * Computes the wheel rotation angle in [0, 360) that places the center of `winnerIndex`
 * directly under the fixed top pointer (0 deg).
 */
export function getCenteredModAngle(
  segmentCount: number,
  winnerIndex: number,
): number {
  if (segmentCount <= 1) return 0;
  const safeIndex =
    ((winnerIndex % segmentCount) + segmentCount) % segmentCount;
  const sliceAngle = 360 / segmentCount;
  const centerLocalAngle = (safeIndex + 0.5) * sliceAngle;
  return normalizeAngle(360 - centerLocalAngle);
}

/**
 * Computes a monotonically forward target rotation >= `currentRotationDeg + extraTurns * 360`
 * that stops with `winnerIndex` centered cleanly under the top pointer.
 */
export function computeTargetRotation(
  currentRotationDeg: number,
  segmentCount: number,
  winnerIndex: number,
  extraTurns = 6,
): number {
  const turns = Math.max(1, Math.floor(extraTurns));
  const targetMod = getCenteredModAngle(segmentCount, winnerIndex);
  const currentMod = normalizeAngle(currentRotationDeg);
  let deltaMod = targetMod - currentMod;
  if (deltaMod < 0) {
    deltaMod += 360;
  }
  return currentRotationDeg + turns * 360 + deltaMod;
}

export type WheelTone = "navy" | "blue" | "cyan";

/**
 * Assigns alternating brand tones (navy / blue / cyan) to wheel slices while avoiding
 * adjacent matching colors when `segmentCount > 1`.
 */
export function getSegmentTone(index: number, segmentCount: number): WheelTone {
  const cycle: WheelTone[] = ["blue", "navy", "cyan"];
  if (segmentCount <= 1) return "blue";
  // When count % 3 === 1, slice (N - 1) would share "blue" with slice 0 unless shifted to "navy".
  if (index === segmentCount - 1 && segmentCount % 3 === 1) {
    return "navy";
  }
  return cycle[index % 3];
}
