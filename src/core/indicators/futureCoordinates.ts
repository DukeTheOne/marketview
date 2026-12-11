/**
 * Default number of empty future daily bar slots shown to the right of the
 * latest candle on initial chart launch and explicit timeframe scope focus.
 */
export const DEFAULT_FUTURE_RIGHT_MARGIN_BARS = 10;

/**
 * Canonical daily logical step in seconds (UTC) used to extrapolate future
 * right-margin logical bar indices into persistent Unix timestamps and back.
 */
export const DAILY_BAR_DURATION_SEC = 86_400;

/**
 * Upper safety cap on extrapolated future bar offsets (~1 year ahead) to prevent
 * runaway timestamps from out-of-bounds pointer drags.
 */
export const MAX_FUTURE_EXTRAPOLATION_BARS = 365;

/**
 * Extrapolates a future Unix timestamp (integer seconds UTC) for a logical bar
 * index strictly to the right of the latest candle (`logicalIndex > lastCandleIndex`).
 *
 * Returns `null` if inputs are non-finite, `lastCandleTimestamp <= 0`,
 * `lastCandleIndex < 0`, or `logicalIndex <= lastCandleIndex`.
 * Bar offsets beyond `MAX_FUTURE_EXTRAPOLATION_BARS` are clamped to the cap.
 */
export function extrapolateFutureTimestamp(
  lastCandleTimestamp: number,
  lastCandleIndex: number,
  logicalIndex: number
): number | null {
  if (
    !Number.isFinite(lastCandleTimestamp) ||
    lastCandleTimestamp <= 0 ||
    !Number.isFinite(lastCandleIndex) ||
    lastCandleIndex < 0 ||
    !Number.isFinite(logicalIndex)
  ) {
    return null;
  }

  const rawBarOffset = logicalIndex - lastCandleIndex;
  if (rawBarOffset <= 0) {
    return null;
  }

  const clampedBarOffset = Math.min(rawBarOffset, MAX_FUTURE_EXTRAPOLATION_BARS);
  const extrapolated = Math.round(
    lastCandleTimestamp + clampedBarOffset * DAILY_BAR_DURATION_SEC
  );
  return extrapolated > lastCandleTimestamp ? extrapolated : Math.floor(lastCandleTimestamp) + 1;
}

/**
 * Inverse mapping of `extrapolateFutureTimestamp`: converts a persisted future
 * logical timestamp (`targetTimestamp > lastCandleTimestamp`) back into its
 * floating-point logical bar index beyond `lastCandleIndex` for `timeScale.logicalToCoordinate()`.
 *
 * Returns `null` if inputs are non-finite, `lastCandleTimestamp <= 0`,
 * `lastCandleIndex < 0`, or `targetTimestamp <= lastCandleTimestamp`.
 */
export function computeFutureLogicalIndex(
  lastCandleTimestamp: number,
  lastCandleIndex: number,
  targetTimestamp: number
): number | null {
  if (
    !Number.isFinite(lastCandleTimestamp) ||
    lastCandleTimestamp <= 0 ||
    !Number.isFinite(lastCandleIndex) ||
    lastCandleIndex < 0 ||
    !Number.isFinite(targetTimestamp) ||
    targetTimestamp <= lastCandleTimestamp
  ) {
    return null;
  }

  const barOffset = (targetTimestamp - lastCandleTimestamp) / DAILY_BAR_DURATION_SEC;
  const clampedBarOffset = Math.min(barOffset, MAX_FUTURE_EXTRAPOLATION_BARS);
  return lastCandleIndex + clampedBarOffset;
}
