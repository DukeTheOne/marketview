import { buildMacroSeriesSnapshot } from '../analytics/macroMetrics';
import {
  MACRO_INDICATOR_BY_ID,
  MACRO_INDICATOR_CATALOG,
  MacroIndicatorIdSchema,
  type MacroIndicatorId,
  type MacroObservation,
  type MacroSeriesSnapshot,
} from '../schemas/macro';
import type { MacroDataProvider } from './MacroDataProvider';

const DEFAULT_TEST_ANCHOR_TIMESTAMP_SEC = Math.floor(Date.UTC(2025, 2, 1) / 1000); // 2025-03-01

function formatUtcDate(date: Date): { date: string; timestamp: number } {
  const year = date.getUTCFullYear();
  const monthNum = date.getUTCMonth();
  const dayNum = date.getUTCDate();
  const month = String(monthNum + 1).padStart(2, '0');
  const day = String(dayNum).padStart(2, '0');
  const timestamp = Math.floor(Date.UTC(year, monthNum, dayNum) / 1000);
  return {
    date: `${year}-${month}-${day}`,
    timestamp,
  };
}

function generateMonthlyDates(
  anchorSec: number,
  count: number
): Array<{ date: string; timestamp: number }> {
  const anchor = new Date(anchorSec * 1000);
  const anchorYear = anchor.getUTCFullYear();
  const anchorMonth = anchor.getUTCMonth();

  const dates: Array<{ date: string; timestamp: number }> = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(anchorYear, anchorMonth - i, 1));
    dates.push(formatUtcDate(d));
  }
  return dates;
}

function generateQuarterlyDates(
  anchorSec: number,
  count: number
): Array<{ date: string; timestamp: number }> {
  const anchor = new Date(anchorSec * 1000);
  const anchorYear = anchor.getUTCFullYear();
  const anchorQuarterMonth = Math.floor(anchor.getUTCMonth() / 3) * 3;

  const dates: Array<{ date: string; timestamp: number }> = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(anchorYear, anchorQuarterMonth - i * 3, 1));
    dates.push(formatUtcDate(d));
  }
  return dates;
}

function generateWeeklyBusinessDates(
  anchorSec: number,
  count: number
): Array<{ date: string; timestamp: number }> {
  const anchor = new Date(anchorSec * 1000);
  const anchorDayMs = Date.UTC(
    anchor.getUTCFullYear(),
    anchor.getUTCMonth(),
    anchor.getUTCDate()
  );

  const dates: Array<{ date: string; timestamp: number }> = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const candidate = new Date(anchorDayMs - i * 7 * 86400 * 1000);
    const dow = candidate.getUTCDay();
    if (dow === 0) {
      candidate.setUTCDate(candidate.getUTCDate() - 2);
    } else if (dow === 6) {
      candidate.setUTCDate(candidate.getUTCDate() - 1);
    }
    dates.push(formatUtcDate(candidate));
  }
  return dates;
}

function buildRawDemoPoints(
  indicatorId: MacroIndicatorId,
  anchorSec: number
): MacroObservation[] {
  switch (indicatorId) {
    case 'CPI_YOY': {
      // 192 monthly raw index points (~16 years -> 15 years of derived YoY %)
      const dates = generateMonthlyDates(anchorSec, 192);
      let level = 216.5;
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        // Simulate 2010s low inflation, 2021-2022 surge, 2023-2025 disinflation
        const wave = Math.sin(idx * 0.25) * 0.0008;
        let monthlyRate = 0.0017;
        if (progress > 0.72 && progress <= 0.84) {
          monthlyRate = 0.0058;
        } else if (progress > 0.84 && progress <= 0.93) {
          monthlyRate = 0.0031;
        } else if (progress > 0.93) {
          monthlyRate = 0.0022;
        }
        if (idx > 0) {
          level = Number((level * (1 + monthlyRate + wave)).toFixed(3));
        }
        return { ...d, value: level };
      });
    }

    case 'CORE_PCE_YOY': {
      const dates = generateMonthlyDates(anchorSec, 192);
      let level = 96.2;
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        const wave = Math.cos(idx * 0.21) * 0.0005;
        let monthlyRate = 0.0015;
        if (progress > 0.73 && progress <= 0.85) {
          monthlyRate = 0.0044;
        } else if (progress > 0.85 && progress <= 0.94) {
          monthlyRate = 0.0027;
        } else if (progress > 0.94) {
          monthlyRate = 0.0022;
        }
        if (idx > 0) {
          level = Number((level * (1 + monthlyRate + wave)).toFixed(3));
        }
        return { ...d, value: level };
      });
    }

    case 'PPI_YOY': {
      // 192 monthly raw index points (Nov 2009 = 100 baseline -> ~144-148 by 2025)
      const dates = generateMonthlyDates(anchorSec, 192);
      let level = 100.0;
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        const wave = Math.sin(idx * 0.28) * 0.0009;
        let monthlyRate = 0.0014;
        if (progress > 0.71 && progress <= 0.83) {
          monthlyRate = 0.0068;
        } else if (progress > 0.83 && progress <= 0.92) {
          monthlyRate = 0.0018;
        } else if (progress > 0.92) {
          monthlyRate = 0.002;
        }
        if (idx > 0) {
          level = Number((level * (1 + monthlyRate + wave)).toFixed(3));
        }
        return { ...d, value: level };
      });
    }

    case 'UNEMPLOYMENT_RATE': {
      const dates = generateMonthlyDates(anchorSec, 180);
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let base: number;
        if (progress < 0.65) {
          // Gradual recovery from ~9.8% down to ~3.5%
          base = 9.8 - (progress / 0.65) * 6.3;
        } else if (progress < 0.69) {
          // 2020 spike
          base = 11.4 - ((progress - 0.65) / 0.04) * 3.5;
        } else if (progress < 0.85) {
          base = 6.7 - ((progress - 0.69) / 0.16) * 3.2;
        } else {
          base = 3.5 + ((progress - 0.85) / 0.15) * 0.6;
        }
        const wave = Math.sin(idx * 0.45) * 0.15;
        return { ...d, value: Number(Math.max(3.4, base + wave).toFixed(1)) };
      });
    }

    case 'NONFARM_PAYROLLS_MOM': {
      const dates = generateMonthlyDates(anchorSec, 181);
      let totalThousands = 130_500;
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let deltaK = 195 + Math.round(Math.sin(idx * 0.6) * 65);
        if (progress > 0.66 && progress <= 0.68) {
          deltaK = -1450;
        } else if (progress > 0.68 && progress <= 0.74) {
          deltaK = 680;
        } else if (progress > 0.9) {
          deltaK = 175 + Math.round(Math.cos(idx * 0.7) * 55);
        }
        if (idx > 0) {
          totalThousands += deltaK;
        }
        return { ...d, value: totalThousands };
      });
    }

    case 'INITIAL_JOBLESS_CLAIMS': {
      // 780 weekly raw person counts (200K-350K typical, 2020 spike, stabilizing ~215K-230K)
      const dates = generateWeeklyBusinessDates(anchorSec, 780);
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let claims: number;
        if (progress < 0.65) {
          claims = 430_000 - (progress / 0.65) * 215_000;
        } else if (progress < 0.68) {
          claims = 1_850_000 - ((progress - 0.65) / 0.03) * 1_100_000;
        } else if (progress < 0.78) {
          claims = 520_000 - ((progress - 0.68) / 0.1) * 305_000;
        } else {
          claims = 218_000 + ((progress - 0.78) / 0.22) * 8_000;
        }
        const wave = Math.round(Math.sin(idx * 0.37) * 7_500);
        return { ...d, value: Math.max(195_000, Math.round(claims + wave)) };
      });
    }

    case 'FED_FUNDS_RATE': {
      const dates = generateMonthlyDates(anchorSec, 180);
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let rate = 0.15;
        if (progress > 0.38 && progress <= 0.58) {
          rate = 0.25 + ((progress - 0.38) / 0.2) * 2.15;
        } else if (progress > 0.58 && progress <= 0.66) {
          rate = 2.4 - ((progress - 0.58) / 0.08) * 1.1;
        } else if (progress > 0.66 && progress <= 0.78) {
          rate = 0.08;
        } else if (progress > 0.78 && progress <= 0.92) {
          rate = Math.min(5.33, 0.25 + ((progress - 0.78) / 0.12) * 5.08);
        } else if (progress > 0.92) {
          rate = 5.33 - ((progress - 0.92) / 0.08) * 1.0;
        }
        return { ...d, value: Number(Math.max(0.05, rate).toFixed(2)) };
      });
    }

    case 'TREASURY_10Y': {
      // 780 weekly business-day samples (~15 years)
      const dates = generateWeeklyBusinessDates(anchorSec, 780);
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let yld = 2.8 - progress * 0.9;
        if (progress > 0.65 && progress <= 0.72) {
          yld = 0.75;
        } else if (progress > 0.72) {
          yld = 1.2 + ((progress - 0.72) / 0.28) * 3.1;
        }
        const wave = Math.sin(idx * 0.15) * 0.22;
        return { ...d, value: Number(Math.max(0.55, yld + wave).toFixed(2)) };
      });
    }

    case 'YIELD_SPREAD_10Y2Y': {
      const dates = generateWeeklyBusinessDates(anchorSec, 780);
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let spread = 2.1 - progress * 2.4;
        if (progress > 0.67 && progress <= 0.78) {
          spread = 1.15;
        } else if (progress > 0.78 && progress <= 0.94) {
          spread = -0.68 + Math.sin(idx * 0.2) * 0.24;
        } else if (progress > 0.94) {
          spread = -0.15 + ((progress - 0.94) / 0.06) * 0.42;
        }
        const jitter = Math.cos(idx * 0.19) * 0.08;
        return { ...d, value: Number((spread + jitter).toFixed(2)) };
      });
    }

    case 'REAL_GDP_GROWTH': {
      const dates = generateQuarterlyDates(anchorSec, 60);
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let growth = 2.3 + Math.sin(idx * 0.7) * 0.85;
        if (idx === 40) {
          growth = -28.0;
        } else if (idx === 41) {
          growth = 34.8;
        } else if (idx === 48) {
          growth = -1.0;
        } else if (progress > 0.85) {
          growth = 2.6 + Math.cos(idx * 0.6) * 0.5;
        }
        return { ...d, value: Number(growth.toFixed(1)) };
      });
    }

    case 'RETAIL_SALES_MOM': {
      // 181 monthly raw levels (~360,000 -> ~725,000 millions of dollars)
      const dates = generateMonthlyDates(anchorSec, 181);
      let salesMillions = 360_000;
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let monthlyPct = 0.0036 + Math.sin(idx * 0.55) * 0.0022;
        if (progress > 0.66 && progress <= 0.675) {
          monthlyPct = -0.085;
        } else if (progress > 0.675 && progress <= 0.72) {
          monthlyPct = 0.029;
        } else if (progress > 0.9) {
          monthlyPct = 0.0034 + Math.cos(idx * 0.65) * 0.0022;
        }
        if (idx > 0) {
          salesMillions = Number((salesMillions * (1 + monthlyPct)).toFixed(1));
        }
        return { ...d, value: salesMillions };
      });
    }

    case 'CONSUMER_SENTIMENT': {
      // 180 monthly index readings (50-100 range, recent ~68-76)
      const dates = generateMonthlyDates(anchorSec, 180);
      return dates.map((d, idx) => {
        const progress = idx / dates.length;
        let sentiment = 72 + (progress / 0.65) * 26;
        if (progress >= 0.65 && progress < 0.72) {
          sentiment = 78;
        } else if (progress >= 0.72 && progress < 0.84) {
          sentiment = 54 + ((progress - 0.72) / 0.12) * 14;
        } else if (progress >= 0.84) {
          sentiment = 69 + ((progress - 0.84) / 0.16) * 5;
        }
        const wave = Math.sin(idx * 0.42) * 2.1;
        return {
          ...d,
          value: Number(Math.max(50, Math.min(102, sentiment + wave)).toFixed(1)),
        };
      });
    }
  }
}

/**
 * Deterministic 15-year offline/static-host macro series provider (`isEstimated: true`).
 */
export class DeterministicDemoMacroProvider implements MacroDataProvider {
  public readonly id = 'deterministic-demo-macro';
  private readonly fixedAnchorTimestampSec: number | null;

  constructor(anchorTimestampSec?: number) {
    if (anchorTimestampSec !== undefined) {
      this.fixedAnchorTimestampSec = anchorTimestampSec;
    } else if (
      typeof process !== 'undefined' &&
      process.env?.NODE_ENV === 'test'
    ) {
      // Fixed default anchor epoch in automated tests so macro snapshots stay deterministic
      this.fixedAnchorTimestampSec = DEFAULT_TEST_ANCHOR_TIMESTAMP_SEC;
    } else {
      // In live browser usage, anchor offline fallback series dynamically to the current UTC date
      this.fixedAnchorTimestampSec = null;
    }
  }

  private resolveAnchorTimestampSec(): number {
    return this.fixedAnchorTimestampSec ?? Math.floor(Date.now() / 1000);
  }

  public async getSeries(
    indicatorId: MacroIndicatorId
  ): Promise<MacroSeriesSnapshot> {
    const validId = MacroIndicatorIdSchema.parse(indicatorId);
    const definition = MACRO_INDICATOR_BY_ID[validId];
    const anchorSec = this.resolveAnchorTimestampSec();
    const rawPoints = buildRawDemoPoints(validId, anchorSec);
    return buildMacroSeriesSnapshot(
      definition,
      rawPoints,
      'demo',
      anchorSec
    );
  }

  public async getAllSeries(): Promise<
    Record<MacroIndicatorId, MacroSeriesSnapshot>
  > {
    const entries = await Promise.all(
      MACRO_INDICATOR_CATALOG.map(async (def) => {
        const snapshot = await this.getSeries(def.id);
        return [def.id, snapshot] as const;
      })
    );

    const record = {} as Record<MacroIndicatorId, MacroSeriesSnapshot>;
    for (const [id, snapshot] of entries) {
      record[id] = snapshot;
    }
    return record;
  }
}
