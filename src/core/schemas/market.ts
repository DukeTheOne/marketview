import { z } from 'zod';

/**
 * Normalized uppercase stock ticker symbol (e.g., "AAPL", "NVDA", "BRK.B").
 */
export const TickerSymbolSchema = z
  .string()
  .trim()
  .min(1, 'Ticker symbol cannot be empty')
  .max(12, 'Ticker symbol cannot exceed 12 characters')
  .transform((val) => val.toUpperCase());

export type TickerSymbol = z.infer<typeof TickerSymbolSchema>;

/**
 * Supported chart & candle aggregation timeframes.
 * Includes Apple Stocks-style horizons ('1D', '1W', '1M', '3M', '6M', '1Y')
 * alongside intraday intervals ('15m', '1h') for backward compatibility.
 */
export const TimeframeSchema = z.enum([
  '15m',
  '1h',
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  '1Y',
]);
export type Timeframe = z.infer<typeof TimeframeSchema>;

/**
 * Default time scope focused when first launching the MarketView web application.
 */
export const DEFAULT_INITIAL_TIMEFRAME: Timeframe = '3M';

/**
 * Logical bar index window representing the user's actual viewing scope on the chart.
 */
export interface LogicalRangeWindow {
  from: number;
  to: number;
}

/**
 * Pure helper that carries over the user's current actual viewing logical range
 * ({ from, to }) when switching from a stock with `prevBarCount` bars to a stock
 * with `nextBarCount` bars, preserving both the exact zoom span (`to - from`)
 * and the right-edge offset relative to the latest bar.
 */
export function computeCarryOverLogicalRange(
  prevRange: LogicalRangeWindow,
  prevBarCount: number,
  nextBarCount: number
): LogicalRangeWindow | null {
  if (
    nextBarCount <= 0 ||
    !Number.isFinite(prevRange.from) ||
    !Number.isFinite(prevRange.to) ||
    prevRange.to < prevRange.from
  ) {
    return null;
  }

  const visibleSpan = Math.max(1, prevRange.to - prevRange.from);
  const nextLastIndex = nextBarCount - 1;

  if (prevBarCount > 0) {
    const prevLastIndex = prevBarCount - 1;
    const rightOffsetFromLast = prevRange.to - prevLastIndex;
    const rawTargetTo = nextLastIndex + rightOffsetFromLast;
    // Ensure the carried-over window still overlaps at least the earliest bars of the new series
    const minVisibleRightIndex = Math.min(4, nextLastIndex);
    const clampedTo = Math.max(minVisibleRightIndex, rawTargetTo);
    return {
      from: clampedTo - visibleSpan,
      to: clampedTo,
    };
  }

  return {
    from: Math.max(0, nextLastIndex - visibleSpan),
    to: nextLastIndex,
  };
}

/**
 * Default Apple Stocks-style timeframe progression for the minimalist UI.
 */
export const PRIMARY_TIMEFRAMES: readonly Timeframe[] = [
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  '1Y',
] as const;

/**
 * Maps each Timeframe to the number of calendar days to focus/zoom into
 * at the right edge of the full historical candle series.
 */
export const TIMEFRAME_FOCUS_DAYS: Record<Timeframe, number> = {
  '15m': 2,
  '1h': 7,
  '1D': 5,
  '1W': 10,
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
};

/**
 * Computes the logical { from, to } Unix timestamp window (in seconds UTC)
 * to focus the chart viewport onto the recent timeframe horizon while keeping
 * the full historical candle array loaded on the chart for panning and zooming.
 */
export function computeTimeframeFocusWindow(
  sortedCandles: ReadonlyArray<{ timestamp: number }>,
  timeframe: Timeframe
): { from: number; to: number } | null {
  if (sortedCandles.length === 0) {
    return null;
  }
  const latest = sortedCandles[sortedCandles.length - 1];
  const earliest = sortedCandles[0];
  if (!latest || !earliest) {
    return null;
  }

  const focusDays = TIMEFRAME_FOCUS_DAYS[timeframe];
  const rawFrom = latest.timestamp - focusDays * 24 * 60 * 60;

  // Ensure at least up to 5 bars are inside the initial focus window so candles remain readable
  const minLookbackIndex = Math.max(0, sortedCandles.length - 5);
  const maxAllowedFrom =
    sortedCandles[minLookbackIndex]?.timestamp ?? earliest.timestamp;
  const clampedFrom = Math.max(
    earliest.timestamp,
    Math.min(rawFrom, maxAllowedFrom)
  );

  return {
    from: clampedFrom,
    to: latest.timestamp,
  };
}

/**
 * Normalized real-time or delayed quote snapshot for a single ticker.
 */
export const TickerQuoteSchema = z.object({
  ticker: TickerSymbolSchema,
  price: z.number().finite().nonnegative(),
  change: z.number().finite(),
  changePercent: z.number().finite(),
  high: z.number().finite().nonnegative(),
  low: z.number().finite().nonnegative(),
  open: z.number().finite().nonnegative(),
  previousClose: z.number().finite().nonnegative(),
  timestamp: z.number().int().positive(), // Unix seconds UTC
});
export type TickerQuote = z.infer<typeof TickerQuoteSchema>;

/**
 * Normalized OHLCV historical bar anchored to Unix seconds UTC.
 */
export const OHLCVCandleSchema = z.object({
  timestamp: z.number().int().positive(), // Unix seconds UTC
  open: z.number().finite().nonnegative(),
  high: z.number().finite().nonnegative(),
  low: z.number().finite().nonnegative(),
  close: z.number().finite().nonnegative(),
  volume: z.number().finite().nonnegative(),
});
export type OHLCVCandle = z.infer<typeof OHLCVCandleSchema>;

/**
 * Normalized symbol lookup item returned by MarketDataProvider.searchTickers().
 */
export const TickerSearchResultSchema = z.object({
  ticker: TickerSymbolSchema,
  name: z.string().min(1),
  exchange: z.string().default('US'),
});
export type TickerSearchResult = z.infer<typeof TickerSearchResultSchema>;

/**
 * Workspace view mode:
 * - 'historical': Full-width multi-day candlestick/price chart (1W, 1M, 3M, 6M, 1Y)
 * - 'daily_1d': Dedicated Latest Trading Day chart view
 * - 'macro': Full-canvas Macro Economy & Info Hub view (replaces stock chart)
 * - 'news': Full-canvas Market News & Industry Catalysts view (replaces stock chart)
 */
export const WorkspaceViewModeSchema = z.enum([
  'historical',
  'daily_1d',
  'macro',
  'news',
]);
export type WorkspaceViewMode = z.infer<typeof WorkspaceViewModeSchema>;

/**
 * Normalized snapshot of the latest trading day's price session ("last night's price")
 * for the dedicated 1D Split View.
 *
 * TODO(opening-hours-live-update): Support real-time streaming updates during active market
 * opening hours. Currently represents a static snapshot of the latest trading day.
 */
export const LatestTradingDaySessionSchema = z.object({
  ticker: TickerSymbolSchema,
  /** Unix timestamp (seconds UTC) of the latest daily bar */
  sessionDateTimestamp: z.number().int().positive(),
  /** Opening price of the latest trading day */
  open: z.number().finite().nonnegative(),
  /** Closing (or latest) price of the latest trading day */
  close: z.number().finite().nonnegative(),
  /** Intraday high of the latest trading day */
  high: z.number().finite().nonnegative(),
  /** Intraday low of the latest trading day */
  low: z.number().finite().nonnegative(),
  /** Previous trading day's close price used as the daily change reference baseline */
  previousClose: z.number().finite().nonnegative(),
  /** Net dollar change vs previousClose (close - previousClose) */
  change: z.number().finite(),
  /** Percentage change vs previousClose (((close - previousClose) / previousClose) * 100) */
  changePercent: z.number().finite(),
  /** Net dollar change from session open to close (close - open) */
  openToCloseChange: z.number().finite(),
  /** Percentage change from session open to close (((close - open) / open) * 100) */
  openToCloseChangePercent: z.number().finite(),
  /** Total share volume traded on the latest trading day */
  volume: z.number().finite().nonnegative(),
  /** Chronological intraday OHLCV bars covering ONLY the latest trading day */
  bars: z.array(OHLCVCandleSchema).min(1),
});
export type LatestTradingDaySession = z.infer<typeof LatestTradingDaySessionSchema>;

/**
 * Classification of the active instrument for tailoring the 1D right split panel:
 * - 'stock': Individual company equity (e.g., AAPL, NVDA, MSFT, TSLA)
 * - 'etf': Exchange-Traded Fund / Index basket (e.g., SPY, QQQ, DIA, IWM, VOO)
 */
export const InstrumentTypeSchema = z.enum(['stock', 'etf']);
export type InstrumentType = z.infer<typeof InstrumentTypeSchema>;

/**
 * Normalized low/high range benchmark with current price position percentage (0..100)
 * and percentage distance from the range high and low.
 */
export const PriceRangeSummarySchema = z.object({
  low: z.number().finite().nonnegative(),
  high: z.number().finite().nonnegative(),
  current: z.number().finite().nonnegative(),
  /** Clamped 0..100 position of `current` between `low` (0%) and `high` (100%) */
  positionPercent: z.number().finite().min(0).max(100),
  /** Percentage difference from `high`: ((current - high) / high) * 100 (<= 0 when below high) */
  distanceFromHighPercent: z.number().finite(),
  /** Percentage difference above `low`: ((current - low) / low) * 100 (>= 0 when above low) */
  distanceFromLowPercent: z.number().finite(),
});
export type PriceRangeSummary = z.infer<typeof PriceRangeSummarySchema>;

/**
 * Single horizon return pill item for the multi-period return strip.
 */
export const PeriodReturnItemSchema = z.object({
  label: z.enum(['1D', '1W', '1M', '3M', '1Y']),
  changePercent: z.number().finite(),
});
export type PeriodReturnItem = z.infer<typeof PeriodReturnItemSchema>;

/**
 * Simple Moving Average (SMA) trend benchmark for quick trend health inspection.
 */
export const MovingAverageBenchmarkSchema = z.object({
  period: z.union([z.literal(20), z.literal(50), z.literal(200)]),
  label: z.string().min(1),
  price: z.number().finite().nonnegative(),
  /** Percentage distance of current close vs SMA: ((close - sma) / sma) * 100 */
  distancePercent: z.number().finite(),
  isAbove: z.boolean(),
});
export type MovingAverageBenchmark = z.infer<typeof MovingAverageBenchmarkSchema>;

/**
 * Top constituent holding entry inside an ETF summary.
 */
export const EtfConstituentDriverSchema = z.object({
  ticker: TickerSymbolSchema,
  name: z.string().min(1),
  weightPercent: z.number().finite().positive(),
  changePercent: z.number().finite(),
  /** True when changePercent was deterministically estimated due to missing live quote */
  isEstimated: z.boolean().default(false),
});
export type EtfConstituentDriver = z.infer<typeof EtfConstituentDriverSchema>;

/**
 * ETF constituent breadth (how many stocks went up vs. down) and top holdings snapshot.
 */
export const EtfBreadthSummarySchema = z.object({
  indexLabel: z.string().min(1),
  totalCount: z.number().int().positive(),
  advancingCount: z.number().int().nonnegative(),
  decliningCount: z.number().int().nonnegative(),
  unchangedCount: z.number().int().nonnegative(),
  advancingPercent: z.number().finite().min(0).max(100),
  decliningPercent: z.number().finite().min(0).max(100),
  unchangedPercent: z.number().finite().min(0).max(100),
  /** True when advancing/declining counts are modeled from index return rather than exchange breadth feed */
  isEstimated: z.boolean().default(true),
  topHoldings: z.array(EtfConstituentDriverSchema),
});
export type EtfBreadthSummary = z.infer<typeof EtfBreadthSummarySchema>;

/**
 * Individual stock 20-day up/down session pulse & daily volatility breakdown.
 */
export const StockSessionPulseSchema = z.object({
  lookbackDays: z.number().int().positive(),
  upDaysCount: z.number().int().nonnegative(),
  downDaysCount: z.number().int().nonnegative(),
  flatDaysCount: z.number().int().nonnegative(),
  upDaysPercent: z.number().finite().min(0).max(100),
  downDaysPercent: z.number().finite().min(0).max(100),
  /** 14-day Average True Range in dollars */
  atr14: z.number().finite().nonnegative(),
  /** 14-day Average True Range as a percentage of current close */
  atr14Percent: z.number().finite().nonnegative(),
  /** Ratio of today's (high - low) vs atr14 (e.g., 1.25 means 1.25x typical daily range) */
  todayRangeRatioVsAtr: z.number().finite().nonnegative(),
  /** 0..100 position of today's close within today's low-high range */
  closeLocationPercent: z.number().finite().min(0).max(100),
  closeStrengthLabel: z.enum([
    'Strong Close Near High',
    'Mid-Range Close',
    'Weak Close Near Low',
  ]),
});
export type StockSessionPulse = z.infer<typeof StockSessionPulseSchema>;

/**
 * Complete headless report model for the 1D Right Split Panel.
 */
export const TickerDetailedReportSchema = z.object({
  ticker: TickerSymbolSchema,
  name: z.string().min(1),
  exchange: z.string().min(1),
  instrumentType: InstrumentTypeSchema,
  sessionDateTimestamp: z.number().int().positive(),
  // Core Session Numbers
  open: z.number().finite().nonnegative(),
  close: z.number().finite().nonnegative(),
  high: z.number().finite().nonnegative(),
  low: z.number().finite().nonnegative(),
  previousClose: z.number().finite().nonnegative(),
  change: z.number().finite(),
  changePercent: z.number().finite(),
  /** Overnight gap from previous close to today's open (open - previousClose) */
  overnightGap: z.number().finite(),
  overnightGapPercent: z.number().finite(),
  /** Regular session move from today's open to close (close - open) */
  openToCloseChange: z.number().finite(),
  openToCloseChangePercent: z.number().finite(),
  // Range Benchmarks (Day, 52-Week, History High/Low)
  dayRange: PriceRangeSummarySchema,
  week52Range: PriceRangeSummarySchema,
  historyHigh: z.number().finite().nonnegative(),
  historyLow: z.number().finite().nonnegative(),
  historyRange: PriceRangeSummarySchema,
  // Volume Context
  volume: z.number().finite().nonnegative(),
  avgVolume20d: z.number().finite().nonnegative(),
  relativeVolume: z.number().finite().nonnegative(),
  volumeStatusLabel: z.enum(['High Volume', 'Normal Volume', 'Light Volume']),
  // Multi-Horizon Returns & Moving Averages
  periodReturns: z.array(PeriodReturnItemSchema),
  movingAverages: z.array(MovingAverageBenchmarkSchema),
  // Tailored Lower Section (mutually exclusive by instrumentType)
  etfBreadth: EtfBreadthSummarySchema.nullable(),
  stockPulse: StockSessionPulseSchema.nullable(),
});
export type TickerDetailedReport = z.infer<typeof TickerDetailedReportSchema>;

export {
  extractLatestTradingDaySession,
  buildTickerDetailedReport,
} from '../analytics/tickerReport';
