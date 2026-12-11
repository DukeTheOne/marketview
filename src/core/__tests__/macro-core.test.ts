import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeMacroPulseSummary,
  evaluateMacroIndicator,
} from '../analytics/macroEvaluation';
import {
  applyMacroTransform,
  buildMacroSeriesSnapshot,
  computeRelativeGrowthPercent,
  filterMacroPointsByHorizon,
  formatMacroDelta,
  formatMacroPeriod,
  formatMacroValue,
  formatRelativeGrowthPercent,
  parseFredCsv,
} from '../analytics/macroMetrics';
import { CachedMacroDataProvider } from '../providers/CachedMacroDataProvider';
import { DeterministicDemoMacroProvider } from '../providers/DeterministicDemoMacroProvider';
import {
  FRED_PROXY_TIMEOUT_MS,
  FredMacroProvider,
  resetMacroProxyState,
} from '../providers/FredMacroProvider';
import type { MacroDataProvider } from '../providers/MacroDataProvider';
import { ResilientMacroDataProvider } from '../providers/ResilientMacroDataProvider';
import {
  ALLOWED_FRED_SERIES_IDS,
  MACRO_INDICATOR_BY_ID,
  MACRO_INDICATOR_CATALOG,
  MacroIndicatorEvaluationSchema,
  MacroPulseSummarySchema,
  type MacroCategory,
  type MacroIndicatorId,
  type MacroSeriesSnapshot,
} from '../schemas/macro';
import { createMacroStore } from '../stores/macroStore';

function buildMonthlyCsv(
  headerCol1: string,
  seriesId: string,
  rows: Array<[string, string | number]>
): string {
  return [
    `${headerCol1},${seriesId}`,
    ...rows.map(([date, val]) => `${date},${val}`),
  ].join('\r\n');
}

function makeRawSnapshot(
  id: MacroIndicatorId,
  values: number[],
  startYear = 2024
): MacroSeriesSnapshot {
  const def = MACRO_INDICATOR_BY_ID[id];
  const rawPoints = values.map((value, idx) => {
    const d = new Date(Date.UTC(startYear, idx, 1));
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
      2,
      '0'
    )}-01`;
    return {
      date,
      timestamp: Math.floor(d.getTime() / 1000),
      value,
    };
  });
  return buildMacroSeriesSnapshot(
    { ...def, transform: 'raw' },
    rawPoints,
    'demo',
    1740787200
  );
}

describe('Milestone 23: Headless Macro Scorecard & Deterministic Signal Core', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetMacroProxyState();
  });

  describe('1. Balanced 3 × 4 Catalog & Weight Integrity', () => {
    it('defines exactly 12 curated indicators (3 per category, weight 5 per category, total weight 20)', () => {
      expect(MACRO_INDICATOR_CATALOG).toHaveLength(12);
      expect(ALLOWED_FRED_SERIES_IDS.size).toBe(12);
      expect(MACRO_INDICATOR_CATALOG[0]?.id).toBe('TREASURY_10Y');
      expect(MACRO_INDICATOR_CATALOG[0]?.frequency).toBe('daily');
      expect(MACRO_INDICATOR_CATALOG[1]?.id).toBe('YIELD_SPREAD_10Y2Y');
      expect(MACRO_INDICATOR_CATALOG[1]?.frequency).toBe('daily');

      const categories: MacroCategory[] = [
        'inflation',
        'labor',
        'rates',
        'growth',
      ];
      let totalWeight = 0;

      for (const category of categories) {
        const items = MACRO_INDICATOR_CATALOG.filter(
          (d) => d.category === category
        );
        expect(items).toHaveLength(3);
        const catWeight = items.reduce((sum, d) => sum + d.pulseWeight, 0);
        expect(catWeight).toBe(5);
        totalWeight += catWeight;
      }

      expect(totalWeight).toBe(20);

      for (const def of MACRO_INDICATOR_CATALOG) {
        expect(MACRO_INDICATOR_BY_ID[def.id]).toBe(def);
        expect(ALLOWED_FRED_SERIES_IDS.has(def.fredSeriesId)).toBe(true);
      }
    });
  });

  describe('2. FRED CSV Parsing, Transforms & Relative Growth %', () => {
    it('parses both legacy DATE and modern observation_date headers, skips missing ".", empty rows, and sorts UTC ascending', () => {
      const legacyCsv = [
        'DATE,CPIAUCSL',
        '2025-02-01,319.100',
        '',
        '2025-01-01,.',
        '2024-12-01,316.000',
        '2025-02-01,319.500',
      ].join('\r\n');

      const legacyPts = parseFredCsv(legacyCsv);
      expect(legacyPts).toHaveLength(2);
      expect(legacyPts[0]).toEqual({
        date: '2024-12-01',
        timestamp: Math.floor(Date.UTC(2024, 11, 1) / 1000),
        value: 316,
      });
      expect(legacyPts[1]).toEqual({
        date: '2025-02-01',
        timestamp: Math.floor(Date.UTC(2025, 1, 1) / 1000),
        value: 319.5,
      });

      const modernCsv = [
        'observation_date,UNRATE',
        '2025-01-01,4.0',
        '2025-02-01,4.1',
        '2025-03-01,.',
      ].join('\n');

      const modernPts = parseFredCsv(modernCsv);
      expect(modernPts).toHaveLength(2);
      expect(modernPts[0]?.value).toBe(4.0);
      expect(modernPts[1]?.value).toBe(4.1);
    });

    it('computes exact yoy_percent, mom_diff, mom_percent (RSAFS), scale_thousands (ICSA), scale_millions, and raw transforms', () => {
      const cpiRaw = parseFredCsv(
        buildMonthlyCsv('observation_date', 'CPIAUCSL', [
          ['2024-01-01', 300.0],
          ['2024-02-01', 301.0],
          ['2025-01-01', 309.0],
          ['2025-02-01', 310.03],
        ])
      );
      const cpiDerived = applyMacroTransform(cpiRaw, 'yoy_percent');
      expect(cpiDerived).toHaveLength(2);
      expect(cpiDerived[0]?.value).toBeCloseTo(3.0, 4);
      expect(cpiDerived[1]?.value).toBeCloseTo(3.0, 4);

      const payrollRaw = parseFredCsv(
        buildMonthlyCsv('DATE', 'PAYEMS', [
          ['2025-01-01', 158000],
          ['2025-02-01', 158225],
          ['2025-03-01', 158180],
        ])
      );
      const payrollDerived = applyMacroTransform(payrollRaw, 'mom_diff');
      expect(payrollDerived[0]?.value).toBe(225);
      expect(payrollDerived[1]?.value).toBe(-45);

      const retailRaw = parseFredCsv(
        buildMonthlyCsv('DATE', 'RSAFS', [
          ['2025-01-01', 700000],
          ['2025-02-01', 703500],
          ['2025-03-01', 701389.5],
        ])
      );
      const retailDerived = applyMacroTransform(retailRaw, 'mom_percent');
      expect(retailDerived).toHaveLength(2);
      expect(retailDerived[0]?.value).toBeCloseTo(0.5, 4);
      expect(retailDerived[1]?.value).toBeCloseTo(-0.3, 4);

      const claimsRaw = parseFredCsv(
        buildMonthlyCsv('DATE', 'ICSA', [
          ['2025-03-08', 231000],
          ['2025-03-15', 223000],
        ])
      );
      const claimsDerived = applyMacroTransform(claimsRaw, 'scale_thousands');
      expect(claimsDerived[0]?.value).toBe(231);
      expect(claimsDerived[1]?.value).toBe(223);

      const millionsDerived = applyMacroTransform(
        [{ date: '2025-01-01', timestamp: 1735689600, value: 168500 }],
        'scale_millions'
      );
      expect(millionsDerived[0]?.value).toBe(168.5);

      const unrateRaw = parseFredCsv(
        buildMonthlyCsv('DATE', 'UNRATE', [['2025-01-01', 4.1]])
      );
      const unrateDerived = applyMacroTransform(unrateRaw, 'raw');
      expect(unrateDerived[0]?.value).toBe(4.1);
    });

    it('computes relative growth % accurately and returns null on zero prior or sign-crossing', () => {
      expect(computeRelativeGrowthPercent(2.9, 2.7)).toBeCloseTo(7.41, 2);
      expect(computeRelativeGrowthPercent(215, 223)).toBeCloseTo(-3.59, 2);
      expect(computeRelativeGrowthPercent(-0.2, -0.4)).toBeCloseTo(50, 2);
      expect(computeRelativeGrowthPercent(2.5, 2.5)).toBe(0);

      expect(computeRelativeGrowthPercent(2.5, null)).toBeNull();
      expect(computeRelativeGrowthPercent(1.2, 0)).toBeNull();
      expect(computeRelativeGrowthPercent(0.1, -0.1)).toBeNull();
      expect(computeRelativeGrowthPercent(-0.1, 0.1)).toBeNull();

      const snap = makeRawSnapshot('TREASURY_10Y', [4.0, 4.3]);
      expect(snap.delta).toBeCloseTo(0.3, 4);
      expect(snap.relativeChangePercent).toBeCloseTo(7.5, 2);

      const crossed = makeRawSnapshot('YIELD_SPREAD_10Y2Y', [-0.1, 0.1]);
      expect(crossed.delta).toBeCloseTo(0.2, 4);
      expect(crossed.relativeChangePercent).toBeNull();
    });

    it('slices points accurately by horizon (1Y, 5Y, 10Y, MAX) and keeps at least 2 points', () => {
      const points = Array.from({ length: 180 }, (_, idx) => {
        const d = new Date(Date.UTC(2010, idx, 1));
        const date = `${d.getUTCFullYear()}-${String(
          d.getUTCMonth() + 1
        ).padStart(2, '0')}-01`;
        return {
          date,
          timestamp: Math.floor(d.getTime() / 1000),
          value: idx + 1,
        };
      });

      const h1y = filterMacroPointsByHorizon(points, '1Y');
      const h5y = filterMacroPointsByHorizon(points, '5Y');
      const h10y = filterMacroPointsByHorizon(points, '10Y');
      const hMax = filterMacroPointsByHorizon(points, 'MAX');

      expect(h1y.length).toBeGreaterThanOrEqual(12);
      expect(h1y.length).toBeLessThan(h5y.length);
      expect(h5y.length).toBeLessThan(h10y.length);
      expect(h10y.length).toBeLessThan(hMax.length);
      expect(hMax).toHaveLength(180);

      const sparse = [points[0]!, points[points.length - 1]!];
      expect(filterMacroPointsByHorizon(sparse, '1Y')).toHaveLength(2);
    });
  });

  describe('3. Formatting Helpers', () => {
    it('formats values, deltas, relative growth %, and periods consistently including thousands_count, index, and weekly', () => {
      expect(formatMacroValue(2.74, 'percent', 1)).toBe('2.7%');
      expect(formatMacroValue(2.4, 'percent', 1, { signed: true })).toBe(
        '+2.4%'
      );
      expect(formatMacroValue(0.24, 'percentage_points', 2)).toBe('+0.24%');
      expect(formatMacroValue(-0.35, 'percentage_points', 2)).toBe('-0.35%');
      expect(formatMacroValue(227, 'thousands', 0)).toBe('+227K');
      expect(formatMacroValue(-45, 'thousands', 0)).toBe('-45K');
      expect(formatMacroValue(223, 'thousands_count', 0)).toBe('223K');
      expect(formatMacroValue(71.6, 'index', 1)).toBe('71.6');
      expect(formatMacroValue(168.5, 'millions', 2)).toBe('168.50M');

      expect(formatMacroDelta(0.1, 'percent', 1)).toBe('+0.1 pp');
      expect(formatMacroDelta(-0.2, 'percent', 1)).toBe('-0.2 pp');
      expect(formatMacroDelta(0, 'percent', 1)).toBe('0.0 pp');
      expect(formatMacroDelta(18, 'thousands', 0)).toBe('+18K');
      expect(formatMacroDelta(-8, 'thousands_count', 0)).toBe('-8K');
      expect(formatMacroDelta(2.4, 'index', 1)).toBe('+2.4 pts');
      expect(formatMacroDelta(-1.8, 'index', 1)).toBe('-1.8 pts');
      expect(formatMacroDelta(0.32, 'millions', 2)).toBe('+0.32M');

      expect(formatRelativeGrowthPercent(7.44)).toBe('+7.4%');
      expect(formatRelativeGrowthPercent(-3.21)).toBe('-3.2%');
      expect(formatRelativeGrowthPercent(-0.01)).toBe('0.0%');

      expect(formatMacroPeriod('2025-03-01', 'monthly')).toBe('Mar 2025');
      expect(formatMacroPeriod('2025-01-01', 'quarterly')).toBe('Q1 2025');
      expect(formatMacroPeriod('2025-10-01', 'quarterly')).toBe('Q4 2025');
      expect(formatMacroPeriod('2025-03-14', 'daily')).toBe('Mar 14, 2025');
      expect(formatMacroPeriod('2025-03-14', 'weekly')).toBe('Mar 14, 2025');
    });
  });

  describe('4. Deterministic Signal Engine & Macro Pulse Aggregation', () => {
    it('evaluates inflation, labor, rates, and growth conditional branches and noise deadbands accurately', () => {
      // Inflation branches
      const cpiReaccel = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.CPI_YOY,
        makeRawSnapshot('CPI_YOY', [2.8, 3.0])
      );
      expect(cpiReaccel.regimeLabel).toBe('Re-accelerating');
      expect(cpiReaccel.direction).toBe('rising');
      expect(cpiReaccel.impacts).toEqual({
        stocks: 'headwind',
        usd: 'tailwind',
        bonds: 'headwind',
      });
      expect(cpiReaccel.ruleTrace).toContain('3.0%');
      expect(cpiReaccel.ruleTrace).toContain('Re-accelerating');
      expect(
        MacroIndicatorEvaluationSchema.safeParse(cpiReaccel).success
      ).toBe(true);

      const cpiDisinflation = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.CPI_YOY,
        makeRawSnapshot('CPI_YOY', [2.9, 2.7])
      );
      expect(cpiDisinflation.regimeLabel).toBe('Disinflation');
      expect(cpiDisinflation.impacts).toEqual({
        stocks: 'tailwind',
        usd: 'headwind',
        bonds: 'tailwind',
      });

      const pceSticky = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.CORE_PCE_YOY,
        makeRawSnapshot('CORE_PCE_YOY', [2.6, 2.65])
      );
      expect(pceSticky.direction).toBe('flat');
      expect(pceSticky.regimeLabel).toBe('Sticky Above 2%');

      const ppiNearTarget = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.PPI_YOY,
        makeRawSnapshot('PPI_YOY', [2.0, 1.95])
      );
      expect(ppiNearTarget.regimeLabel).toBe('Near Target');

      // Labor branches
      const unrateSoft = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.UNEMPLOYMENT_RATE,
        makeRawSnapshot('UNEMPLOYMENT_RATE', [4.2, 4.4])
      );
      expect(unrateSoft.regimeLabel).toBe('Labor Softening');
      expect(unrateSoft.impacts.stocks).toBe('headwind');
      expect(unrateSoft.impacts.bonds).toBe('tailwind');

      const payrollLosses = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.NONFARM_PAYROLLS_MOM,
        makeRawSnapshot('NONFARM_PAYROLLS_MOM', [120, -25])
      );
      expect(payrollLosses.regimeLabel).toBe('Job Losses');

      const payrollHot = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.NONFARM_PAYROLLS_MOM,
        makeRawSnapshot('NONFARM_PAYROLLS_MOM', [210, 290])
      );
      expect(payrollHot.regimeLabel).toBe('Hot Hiring');
      expect(payrollHot.impacts.stocks).toBe('neutral');
      expect(payrollHot.impacts.usd).toBe('tailwind');

      const claimsSpike = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.INITIAL_JOBLESS_CLAIMS,
        makeRawSnapshot('INITIAL_JOBLESS_CLAIMS', [240, 265])
      );
      expect(claimsSpike.regimeLabel).toBe('Layoff Spike');

      const claimsLow = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.INITIAL_JOBLESS_CLAIMS,
        makeRawSnapshot('INITIAL_JOBLESS_CLAIMS', [228, 215])
      );
      expect(claimsLow.regimeLabel).toBe('Low Layoffs');
      expect(claimsLow.impacts.stocks).toBe('tailwind');

      // Rates branches + deadband check
      const fedHike = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.FED_FUNDS_RATE,
        makeRawSnapshot('FED_FUNDS_RATE', [4.33, 4.58])
      );
      expect(fedHike.regimeLabel).toBe('Rate Hike');

      const fedCut = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.FED_FUNDS_RATE,
        makeRawSnapshot('FED_FUNDS_RATE', [4.58, 4.33])
      );
      expect(fedCut.regimeLabel).toBe('Rate Cut');

      const fedRestrictiveHold = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.FED_FUNDS_RATE,
        makeRawSnapshot('FED_FUNDS_RATE', [4.33, 4.33])
      );
      expect(fedRestrictiveHold.regimeLabel).toBe('Restrictive Hold');

      const dgs10DeadbandFlat = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.TREASURY_10Y,
        makeRawSnapshot('TREASURY_10Y', [4.2, 4.22])
      );
      expect(dgs10DeadbandFlat.direction).toBe('flat');
      expect(dgs10DeadbandFlat.regimeLabel).toBe('Stable Yield');

      const dgs10Elevated = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.TREASURY_10Y,
        makeRawSnapshot('TREASURY_10Y', [4.52, 4.54])
      );
      expect(dgs10Elevated.direction).toBe('flat');
      expect(dgs10Elevated.regimeLabel).toBe('Elevated Yield');

      const curveInverted = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.YIELD_SPREAD_10Y2Y,
        makeRawSnapshot('YIELD_SPREAD_10Y2Y', [-0.2, -0.35])
      );
      expect(curveInverted.regimeLabel).toBe('Deepening Inversion');

      const curveUninvert = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.YIELD_SPREAD_10Y2Y,
        makeRawSnapshot('YIELD_SPREAD_10Y2Y', [-0.08, 0.06])
      );
      expect(curveUninvert.regimeLabel).toBe('Un-inverting');

      // Growth branches
      const gdpContraction = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.REAL_GDP_GROWTH,
        makeRawSnapshot('REAL_GDP_GROWTH', [1.2, -0.5])
      );
      expect(gdpContraction.regimeLabel).toBe('Contraction');

      const gdpExpansion = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.REAL_GDP_GROWTH,
        makeRawSnapshot('REAL_GDP_GROWTH', [2.1, 2.8])
      );
      expect(gdpExpansion.regimeLabel).toBe('Expansion');

      const retailDrop = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.RETAIL_SALES_MOM,
        makeRawSnapshot('RETAIL_SALES_MOM', [0.3, -0.4])
      );
      expect(retailDrop.regimeLabel).toBe('Spending Drop');

      const retailStrong = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.RETAIL_SALES_MOM,
        makeRawSnapshot('RETAIL_SALES_MOM', [0.3, 0.6])
      );
      expect(retailStrong.regimeLabel).toBe('Strong Consumer');

      const sentimentFading = evaluateMacroIndicator(
        MACRO_INDICATOR_BY_ID.CONSUMER_SENTIMENT,
        makeRawSnapshot('CONSUMER_SENTIMENT', [74.0, 70.5])
      );
      expect(sentimentFading.regimeLabel).toBe('Fading Mood');
    });

    it('computes weighted MacroPulseSummary across all 5 stance bands and handles empty snapshots', async () => {
      // Empty snapshots
      const emptyPulse = computeMacroPulseSummary({});
      expect(emptyPulse.evaluatedCount).toBe(0);
      expect(emptyPulse.totalWeight).toBe(0);
      expect(emptyPulse.pillars.stocks.stance).toBe('Mixed');
      expect(emptyPulse.pillars.stocks.driverSummary).toBe(
        'Awaiting macro releases'
      );

      // Full 12-series demo snapshot check
      const demo = new DeterministicDemoMacroProvider();
      const allDemo = await demo.getAllSeries();
      const demoPulse = computeMacroPulseSummary(allDemo);
      expect(MacroPulseSummarySchema.safeParse(demoPulse).success).toBe(true);
      expect(demoPulse.evaluatedCount).toBe(12);
      expect(demoPulse.totalWeight).toBe(20);
      for (const key of ['stocks', 'usd', 'bonds'] as const) {
        const pillar = demoPulse.pillars[key];
        expect(
          pillar.tailwindCount + pillar.neutralCount + pillar.headwindCount
        ).toBe(12);
        expect(pillar.maxWeight).toBe(20);
        expect(pillar.driverSummary.length).toBeGreaterThan(0);
      }

      // Strong Tailwind for Stocks (ratio >= 0.35), Headwind for USD (ratio <= -0.35)
      const bullishStocksSet: Partial<
        Record<MacroIndicatorId, MacroSeriesSnapshot>
      > = {
        CPI_YOY: makeRawSnapshot('CPI_YOY', [3.2, 2.7]), // Disinflation: stocks +2, usd -2, bonds +2
        CORE_PCE_YOY: makeRawSnapshot('CORE_PCE_YOY', [3.0, 2.6]), // Disinflation: stocks +2, usd -2, bonds +2
        FED_FUNDS_RATE: makeRawSnapshot('FED_FUNDS_RATE', [4.5, 4.25]), // Rate Cut: stocks +2, usd -2, bonds +2
        TREASURY_10Y: makeRawSnapshot('TREASURY_10Y', [4.4, 4.1]), // Yields Easing: stocks +2, usd -2, bonds +2
      };
      const bullishPulse = computeMacroPulseSummary(bullishStocksSet);
      expect(bullishPulse.totalWeight).toBe(8);
      expect(bullishPulse.pillars.stocks.weightedScore).toBe(8);
      expect(bullishPulse.pillars.stocks.stance).toBe('Tailwind');
      expect(bullishPulse.pillars.usd.weightedScore).toBe(-8);
      expect(bullishPulse.pillars.usd.stance).toBe('Headwind');
      expect(bullishPulse.pillars.stocks.driverSummary).toContain('Led by');

      // Mild Tailwind (ratio = 0.25 -> >= 0.12 and < 0.35) & Mild Headwind (ratio = -0.25)
      const mildSet: Partial<Record<MacroIndicatorId, MacroSeriesSnapshot>> = {
        CPI_YOY: makeRawSnapshot('CPI_YOY', [3.2, 2.7]), // stocks +2, usd -2
        CORE_PCE_YOY: makeRawSnapshot('CORE_PCE_YOY', [3.0, 2.6]), // stocks +2, usd -2
        FED_FUNDS_RATE: makeRawSnapshot('FED_FUNDS_RATE', [4.5, 4.5]), // Restrictive Hold: stocks -2, usd +2
        TREASURY_10Y: makeRawSnapshot('TREASURY_10Y', [4.1, 4.1]), // Stable Yield: stocks 0, usd 0
      };
      const mildPulse = computeMacroPulseSummary(mildSet);
      expect(mildPulse.pillars.stocks.weightedScore).toBe(2);
      expect(mildPulse.pillars.stocks.maxWeight).toBe(8);
      expect(mildPulse.pillars.stocks.stance).toBe('Mild Tailwind');
      expect(mildPulse.pillars.stocks.driverSummary).toContain('offset by');
      expect(mildPulse.pillars.usd.weightedScore).toBe(-2);
      expect(mildPulse.pillars.usd.stance).toBe('Mild Headwind');

      // Mixed (ratio = 0)
      const mixedSet: Partial<Record<MacroIndicatorId, MacroSeriesSnapshot>> = {
        CPI_YOY: makeRawSnapshot('CPI_YOY', [3.2, 2.7]), // stocks +2
        FED_FUNDS_RATE: makeRawSnapshot('FED_FUNDS_RATE', [4.5, 4.5]), // stocks -2
      };
      const mixedPulse = computeMacroPulseSummary(mixedSet);
      expect(mixedPulse.pillars.stocks.stance).toBe('Mixed');
      expect(mixedPulse.pillars.stocks.driverSummary).toContain(
        'balanced by headwinds'
      );
    });
  });

  describe('5. Providers, Resilience & Caching', () => {
    it('DeterministicDemoMacroProvider returns valid estimated snapshots for all 12 indicators and anchors to current date outside test env', async () => {
      const demo = new DeterministicDemoMacroProvider();
      const all = await demo.getAllSeries();

      expect(Object.keys(all)).toHaveLength(12);
      for (const def of MACRO_INDICATOR_CATALOG) {
        const snap = all[def.id];
        expect(snap.indicatorId).toBe(def.id);
        expect(snap.fredSeriesId).toBe(def.fredSeriesId);
        expect(snap.source).toBe('demo');
        expect(snap.isEstimated).toBe(true);
        expect(snap.points.length).toBeGreaterThanOrEqual(50);
      }

      // In non-test browser/runtime usage, anchor dynamically to current UTC date instead of 2025
      vi.stubEnv('NODE_ENV', 'production');
      vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 11, 12, 0, 0));
      try {
        const liveDemo = new DeterministicDemoMacroProvider();
        const cpi = await liveDemo.getSeries('CPI_YOY');
        const treasury = await liveDemo.getSeries('TREASURY_10Y');
        expect(cpi.latest.date).toBe('2026-12-01');
        expect(treasury.latest.date).toBe('2026-12-11');
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('FredMacroProvider parses CSV to source=fred, isEstimated=false, and only latches disabled on 404/HTML', async () => {
      expect(FRED_PROXY_TIMEOUT_MS).toBe(25_000);
      resetMacroProxyState();

      const validCsv = buildMonthlyCsv('observation_date', 'UNRATE', [
        ['2025-01-01', '4.0'],
        ['2025-02-01', '4.1'],
      ]);

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          headers: new Headers({ 'content-type': 'application/json' }),
        } as unknown as Response)
        .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/csv; charset=utf-8' }),
          text: async () => validCsv,
        } as unknown as Response);

      const fred = new FredMacroProvider();
      await expect(fred.getSeries('UNEMPLOYMENT_RATE')).rejects.toThrow(
        'HTTP 502'
      );
      await expect(fred.getSeries('UNEMPLOYMENT_RATE')).rejects.toThrow(
        'Aborted'
      );

      const recovered = await fred.getSeries('UNEMPLOYMENT_RATE');
      expect(recovered.source).toBe('fred');
      expect(recovered.isEstimated).toBe(false);
      expect(recovered.latest.value).toBe(4.1);
      expect(recovered.delta).toBeCloseTo(0.1, 4);
      expect(recovered.relativeChangePercent).toBeCloseTo(2.5, 2);
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      fetchSpy.mockResolvedValueOnce({
        ok: false,
        status: 404,
        headers: new Headers({ 'content-type': 'text/plain' }),
      } as unknown as Response);

      await expect(fred.getSeries('UNEMPLOYMENT_RATE')).rejects.toThrow(
        'HTTP 404'
      );
      await expect(fred.getSeries('UNEMPLOYMENT_RATE')).rejects.toThrow(
        'FRED local proxy (/api/macro) is disabled or unavailable.'
      );
      expect(fetchSpy).toHaveBeenCalledTimes(4);

      resetMacroProxyState();
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        text: async () => '<html><body>SPA</body></html>',
      } as unknown as Response);

      await expect(fred.getSeries('UNEMPLOYMENT_RATE')).rejects.toThrow(
        'HTML response received'
      );
      await expect(fred.getSeries('UNEMPLOYMENT_RATE')).rejects.toThrow(
        'FRED local proxy (/api/macro) is disabled or unavailable.'
      );
      expect(fetchSpy).toHaveBeenCalledTimes(5);
    });

    it('ResilientMacroDataProvider serves live FRED for healthy series and demo fallback for failed series', async () => {
      const demo = new DeterministicDemoMacroProvider();
      const liveSnapshot = buildMacroSeriesSnapshot(
        MACRO_INDICATOR_BY_ID.UNEMPLOYMENT_RATE,
        [
          {
            date: '2025-01-01',
            timestamp: Math.floor(Date.UTC(2025, 0, 1) / 1000),
            value: 4.0,
          },
          {
            date: '2025-02-01',
            timestamp: Math.floor(Date.UTC(2025, 1, 1) / 1000),
            value: 4.2,
          },
        ],
        'fred',
        1740873600
      );

      const flakyPrimary: MacroDataProvider = {
        id: 'flaky-fred',
        getSeries: async (id) => {
          if (id === 'CPI_YOY') {
            throw new Error('Upstream timeout for CPIAUCSL');
          }
          if (id === 'UNEMPLOYMENT_RATE') {
            return liveSnapshot;
          }
          const demoSnap = await demo.getSeries(id);
          return { ...demoSnap, source: 'fred', isEstimated: false };
        },
        getAllSeries: async () => {
          throw new Error('Should use per-series getSeries');
        },
      };

      const resilient = new ResilientMacroDataProvider(flakyPrimary, demo);
      const all = await resilient.getAllSeries();

      expect(all.CPI_YOY.source).toBe('demo');
      expect(all.CPI_YOY.isEstimated).toBe(true);
      expect(all.UNEMPLOYMENT_RATE.source).toBe('fred');
      expect(all.UNEMPLOYMENT_RATE.isEstimated).toBe(false);
      expect(all.UNEMPLOYMENT_RATE.latest.value).toBe(4.2);
    });

    it('CachedMacroDataProvider deduplicates concurrent calls, serves TTL hits, and re-fetches after clearCache()', async () => {
      let currentTime = 1_000_000;
      const demo = new DeterministicDemoMacroProvider();
      const getAllSpy = vi.fn(() => demo.getAllSeries());
      const getSeriesSpy = vi.fn((id: MacroIndicatorId) => demo.getSeries(id));

      const inner: MacroDataProvider = {
        id: 'spy-provider',
        getSeries: getSeriesSpy,
        getAllSeries: getAllSpy,
      };

      const cached = new CachedMacroDataProvider(inner, {
        seriesTtlMs: 3_600_000,
        now: () => currentTime,
      });

      const [res1, res2] = await Promise.all([
        cached.getAllSeries(),
        cached.getAllSeries(),
      ]);
      expect(getAllSpy).toHaveBeenCalledTimes(1);
      expect(res1.CPI_YOY).toEqual(res2.CPI_YOY);

      await cached.getAllSeries();
      await cached.getSeries('CPI_YOY');
      expect(getAllSpy).toHaveBeenCalledTimes(1);
      expect(getSeriesSpy).toHaveBeenCalledTimes(0);

      cached.clearCache();
      await cached.getAllSeries();
      expect(getAllSpy).toHaveBeenCalledTimes(2);

      currentTime += 3_600_001;
      await cached.getAllSeries();
      expect(getAllSpy).toHaveBeenCalledTimes(3);
    });

    it('CachedMacroDataProvider uses shorter fallbackTtlMs for demo snapshots and macroStore recovers to live FRED', async () => {
      let currentTime = 1_000_000;
      let serveLive = false;
      const demo = new DeterministicDemoMacroProvider(
        Math.floor(Date.UTC(2026, 11, 11) / 1000)
      );
      const demoAll = await demo.getAllSeries();
      const fredAll = Object.fromEntries(
        Object.entries(demoAll).map(([k, v]) => [
          k,
          { ...v, source: 'fred' as const, isEstimated: false },
        ])
      ) as Record<MacroIndicatorId, MacroSeriesSnapshot>;

      const getAllSpy = vi.fn(async () => (serveLive ? fredAll : demoAll));
      const inner: MacroDataProvider = {
        id: 'fred+deterministic-demo-macro',
        getSeries: async (id) => (serveLive ? fredAll[id] : demoAll[id]),
        getAllSeries: getAllSpy,
      };

      const cached = new CachedMacroDataProvider(inner, {
        seriesTtlMs: 3_600_000,
        fallbackTtlMs: 60_000,
        now: () => currentTime,
      });

      const store = createMacroStore(cached);
      await store.getState().loadAll();
      expect(getAllSpy).toHaveBeenCalledTimes(1);
      expect(store.getState().seriesById.CPI_YOY?.source).toBe('demo');

      // Within fallbackTtlMs, cached demo is returned without hitting upstream again
      currentTime += 30_000;
      await store.getState().loadAll();
      expect(getAllSpy).toHaveBeenCalledTimes(1);

      // Once fallbackTtlMs expires and upstream recovers, loadAll() upgrades to live FRED
      serveLive = true;
      currentTime += 31_000;
      await store.getState().loadAll();
      expect(getAllSpy).toHaveBeenCalledTimes(2);
      expect(store.getState().seriesById.CPI_YOY?.source).toBe('fred');

      // Once live FRED is loaded, subsequent loadAll() skips refetch within TTL
      await store.getState().loadAll();
      expect(getAllSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('6. Headless Macro Store (createMacroStore)', () => {
    it('lazy-loads only on loadAll(), toggles inline expansion cleanly, and syncs category collapse', async () => {
      const demo = new DeterministicDemoMacroProvider();
      const getAllSpy = vi.fn(() => demo.getAllSeries());
      const spyProvider = new CachedMacroDataProvider(
        {
          id: 'spy',
          getSeries: (id) => demo.getSeries(id),
          getAllSeries: getAllSpy,
        },
        { seriesTtlMs: 3_600_000 }
      );

      const store = createMacroStore(spyProvider);

      // Lazy-load & default collapsed invariant
      expect(getAllSpy).toHaveBeenCalledTimes(0);
      expect(store.getState().hasLoadedOnce).toBe(false);
      expect(store.getState().selectedIndicatorId).toBe('TREASURY_10Y');
      expect(store.getState().expandedIndicatorId).toBeNull();
      expect(store.getState().selectedHorizon).toBe('5Y');

      await store.getState().loadAll();
      expect(getAllSpy).toHaveBeenCalledTimes(1);
      expect(store.getState().hasLoadedOnce).toBe(true);
      expect(Object.keys(store.getState().seriesById)).toHaveLength(12);

      await store.getState().loadAll();
      expect(getAllSpy).toHaveBeenCalledTimes(1);

      await store.getState().refreshAll();
      expect(getAllSpy).toHaveBeenCalledTimes(2);

      // Inline expansion toggle & category sync
      store.getState().toggleExpandedIndicator('CPI_YOY');
      expect(store.getState().expandedIndicatorId).toBe('CPI_YOY');
      expect(store.getState().selectedIndicatorId).toBe('CPI_YOY');

      store.getState().toggleExpandedIndicator('CPI_YOY');
      expect(store.getState().expandedIndicatorId).toBeNull();

      store.getState().setExpandedIndicator('CPI_YOY');
      expect(store.getState().expandedIndicatorId).toBe('CPI_YOY');

      // Filtering to matching category keeps expanded row open
      store.getState().setSelectedCategory('inflation');
      expect(store.getState().selectedCategory).toBe('inflation');
      expect(store.getState().expandedIndicatorId).toBe('CPI_YOY');

      // Filtering to a different category collapses expanded row
      store.getState().setSelectedCategory('rates');
      expect(store.getState().expandedIndicatorId).toBeNull();
      expect(store.getState().selectedIndicatorId).toBe('TREASURY_10Y');

      store.getState().setSelectedCategory('all');
      expect(store.getState().selectedIndicatorId).toBe('TREASURY_10Y');
    });
  });
});
