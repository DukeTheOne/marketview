import {
  MacroSeriesSnapshotSchema,
  type MacroFrequency,
  type MacroHorizon,
  type MacroIndicatorDefinition,
  type MacroObservation,
  type MacroSeriesSnapshot,
  type MacroTransform,
  type MacroUnit,
} from '../schemas/macro';

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const HORIZON_YEARS: Record<Exclude<MacroHorizon, 'MAX'>, number> = {
  '1Y': 1,
  '5Y': 5,
  '10Y': 10,
};

function parseIsoDateToUtcSeconds(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(ms / 1000);
}

/**
 * Parses a FRED CSV string (legacy `DATE,<ID>` or modern `observation_date,<ID>`)
 * into chronologically ascending, deduplicated logical observations.
 */
export function parseFredCsv(csvText: string): MacroObservation[] {
  const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const byDate = new Map<string, MacroObservation>();

  let skippedHeader = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (!skippedHeader) {
      skippedHeader = true;
      if (!/^\d{4}-\d{2}-\d{2},/.test(line)) {
        continue;
      }
    }

    const commaIndex = line.indexOf(',');
    if (commaIndex === -1) continue;

    const dateStr = line.slice(0, commaIndex).trim();
    const rawValue = line.slice(commaIndex + 1).trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      continue;
    }

    if (!rawValue || rawValue === '.') {
      continue;
    }

    const numericValue = Number(rawValue);
    if (!Number.isFinite(numericValue)) {
      continue;
    }

    const timestamp = parseIsoDateToUtcSeconds(dateStr);
    if (timestamp === null) {
      continue;
    }

    byDate.set(dateStr, {
      date: dateStr,
      timestamp,
      value: numericValue,
    });
  }

  return Array.from(byDate.values()).sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Applies investor-standard derived transformations to raw FRED observations.
 */
export function applyMacroTransform(
  rawPoints: readonly MacroObservation[],
  transform: MacroTransform
): MacroObservation[] {
  const sorted = [...rawPoints].sort((a, b) => a.timestamp - b.timestamp);

  switch (transform) {
    case 'raw':
      return sorted.map((p) => ({ ...p }));

    case 'scale_millions':
      return sorted.map((p) => ({
        date: p.date,
        timestamp: p.timestamp,
        value: Number((p.value / 1000).toFixed(4)),
      }));

    case 'scale_thousands':
      return sorted.map((p) => ({
        date: p.date,
        timestamp: p.timestamp,
        value: Number((p.value / 1000).toFixed(3)),
      }));

    case 'mom_diff': {
      const derived: MacroObservation[] = [];
      for (let i = 1; i < sorted.length; i += 1) {
        const curr = sorted[i];
        const prev = sorted[i - 1];
        if (!curr || !prev) continue;
        derived.push({
          date: curr.date,
          timestamp: curr.timestamp,
          value: Number((curr.value - prev.value).toFixed(6)),
        });
      }
      return derived;
    }

    case 'mom_percent': {
      const derived: MacroObservation[] = [];
      for (let i = 1; i < sorted.length; i += 1) {
        const curr = sorted[i];
        const prev = sorted[i - 1];
        if (!curr || !prev || prev.value <= 0) continue;
        const pct = ((curr.value - prev.value) / prev.value) * 100;
        derived.push({
          date: curr.date,
          timestamp: curr.timestamp,
          value: Number(pct.toFixed(6)),
        });
      }
      return derived;
    }

    case 'yoy_percent': {
      const byYearMonth = new Map<string, number>();
      for (const p of sorted) {
        const ym = p.date.slice(0, 7);
        byYearMonth.set(ym, p.value);
      }

      const yoyPoints: MacroObservation[] = [];
      for (const p of sorted) {
        const year = Number(p.date.slice(0, 4));
        const monthStr = p.date.slice(5, 7);
        const priorKey = `${year - 1}-${monthStr}`;
        const prior = byYearMonth.get(priorKey);
        if (prior !== undefined && prior > 0) {
          const pct = ((p.value - prior) / prior) * 100;
          yoyPoints.push({
            date: p.date,
            timestamp: p.timestamp,
            value: Number(pct.toFixed(6)),
          });
        }
      }
      return yoyPoints;
    }
  }
}

/**
 * Computes relative percentage change between `latestValue` and `previousValue`
 * (`(latest - previous) / |previous| * 100`).
 * Returns `null` when `previousValue` is missing/zero or when values cross zero.
 */
export function computeRelativeGrowthPercent(
  latestValue: number,
  previousValue: number | null
): number | null {
  if (previousValue === null || previousValue === 0) {
    return null;
  }
  if (
    (latestValue > 0 && previousValue < 0) ||
    (latestValue < 0 && previousValue > 0)
  ) {
    return null;
  }
  const pct = Number(
    (((latestValue - previousValue) / Math.abs(previousValue)) * 100).toFixed(2)
  );
  return Object.is(pct, -0) ? 0 : pct;
}

/**
 * Filters chronological observations to the requested horizon while guaranteeing
 * at least the last 2 points when available so charts/sparklines never collapse.
 */
export function filterMacroPointsByHorizon(
  points: readonly MacroObservation[],
  horizon: MacroHorizon
): MacroObservation[] {
  if (points.length === 0) return [];
  if (horizon === 'MAX') {
    return [...points];
  }

  const latest = points[points.length - 1];
  if (!latest) return [];

  const years = HORIZON_YEARS[horizon];
  const cutoff = latest.timestamp - years * 366 * 86400;
  const filtered = points.filter((p) => p.timestamp >= cutoff);

  if (filtered.length < 2 && points.length >= 2) {
    return points.slice(-2);
  }
  return filtered;
}

/**
 * Builds and Zod-validates a MacroSeriesSnapshot from raw parsed points.
 */
export function buildMacroSeriesSnapshot(
  definition: MacroIndicatorDefinition,
  rawPoints: readonly MacroObservation[],
  source: 'fred' | 'demo',
  fetchedAt?: number
): MacroSeriesSnapshot {
  const derived = applyMacroTransform(rawPoints, definition.transform);
  if (derived.length === 0) {
    throw new Error(
      `No derived observations available for ${definition.id} (${definition.fredSeriesId})`
    );
  }

  const latest = derived[derived.length - 1]!;
  const previous =
    derived.length >= 2 ? (derived[derived.length - 2] ?? null) : null;
  const delta =
    previous !== null ? Number((latest.value - previous.value).toFixed(6)) : null;
  const relativeChangePercent = computeRelativeGrowthPercent(
    latest.value,
    previous?.value ?? null
  );

  return MacroSeriesSnapshotSchema.parse({
    indicatorId: definition.id,
    fredSeriesId: definition.fredSeriesId,
    source,
    isEstimated: source === 'demo',
    fetchedAt: fetchedAt ?? Math.floor(Date.now() / 1000),
    latest,
    previous,
    delta,
    relativeChangePercent,
    points: derived,
  });
}

function getDefaultDecimals(unit: MacroUnit): number {
  switch (unit) {
    case 'percent':
      return 1;
    case 'percentage_points':
      return 2;
    case 'thousands':
    case 'thousands_count':
      return 0;
    case 'index':
      return 1;
    case 'millions':
      return 2;
  }
}

function formatNormalizedSignedNumber(
  value: number,
  decimals: number,
  signed: boolean
): string {
  const fixed = value.toFixed(decimals);
  const numericRounded = Number(fixed);
  if (numericRounded === 0 || Object.is(numericRounded, -0)) {
    return (0).toFixed(decimals);
  }
  if (signed && numericRounded > 0) {
    return `+${fixed}`;
  }
  return fixed;
}

/**
 * Formats a derived macro observation value according to its canonical unit.
 */
export function formatMacroValue(
  value: number,
  unit: MacroUnit,
  decimals?: number,
  options?: { signed?: boolean }
): string {
  const resolvedDecimals = decimals ?? getDefaultDecimals(unit);
  const signed =
    options?.signed ?? (unit === 'percentage_points' || unit === 'thousands');

  const formattedNum = formatNormalizedSignedNumber(
    value,
    resolvedDecimals,
    signed
  );

  switch (unit) {
    case 'percent':
    case 'percentage_points':
      return `${formattedNum}%`;
    case 'thousands':
    case 'thousands_count':
      return `${formattedNum}K`;
    case 'index':
      return formattedNum;
    case 'millions':
      return `${formattedNum}M`;
  }
}

/**
 * Formats a period-over-period delta in derived macro units.
 */
export function formatMacroDelta(
  delta: number,
  unit: MacroUnit,
  decimals?: number
): string {
  const resolvedDecimals = decimals ?? getDefaultDecimals(unit);
  const formattedNum = formatNormalizedSignedNumber(
    delta,
    resolvedDecimals,
    true
  );

  switch (unit) {
    case 'percent':
    case 'percentage_points':
      return `${formattedNum} pp`;
    case 'thousands':
    case 'thousands_count':
      return `${formattedNum}K`;
    case 'index':
      return `${formattedNum} pts`;
    case 'millions':
      return `${formattedNum}M`;
  }
}

/**
 * Formats relative growth percentage as a zero-normalized signed 1-decimal string.
 */
export function formatRelativeGrowthPercent(pct: number): string {
  return `${formatNormalizedSignedNumber(pct, 1, true)}%`;
}

/**
 * Formats an ISO calendar date (`YYYY-MM-DD`) according to official release frequency.
 */
export function formatMacroPeriod(
  dateStr: string,
  frequency: MacroFrequency
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;

  const year = match[1]!;
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthLabel = MONTH_NAMES[monthIdx] ?? match[2]!;

  if (frequency === 'quarterly') {
    const quarter = Math.floor(monthIdx / 3) + 1;
    return `Q${quarter} ${year}`;
  }

  if (frequency === 'daily' || frequency === 'weekly') {
    return `${monthLabel} ${day}, ${year}`;
  }

  return `${monthLabel} ${year}`;
}
