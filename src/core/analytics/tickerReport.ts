import {
  EtfBreadthSummarySchema,
  LatestTradingDaySessionSchema,
  OHLCVCandleSchema,
  PriceRangeSummarySchema,
  StockSessionPulseSchema,
  TickerDetailedReportSchema,
  TickerSymbolSchema,
  type EtfBreadthSummary,
  type EtfConstituentDriver,
  type InstrumentType,
  type LatestTradingDaySession,
  type MovingAverageBenchmark,
  type OHLCVCandle,
  type PeriodReturnItem,
  type PriceRangeSummary,
  type StockSessionPulse,
  type TickerDetailedReport,
  type TickerQuote,
} from '../schemas/market';

interface EtfCatalogEntry {
  name: string;
  exchange: string;
  indexLabel: string;
  totalCount: number;
  topHoldings: Array<{
    ticker: string;
    name: string;
    weightPercent: number;
  }>;
}

const ETF_CATALOG: Record<string, EtfCatalogEntry> = {
  SPY: {
    name: 'SPDR S&P 500 ETF Trust',
    exchange: 'NYSE ARCA',
    indexLabel: 'S&P 500 Constituents',
    totalCount: 500,
    topHoldings: [
      { ticker: 'MSFT', name: 'Microsoft Corporation', weightPercent: 7.0 },
      { ticker: 'AAPL', name: 'Apple Inc.', weightPercent: 6.5 },
      { ticker: 'NVDA', name: 'NVIDIA Corporation', weightPercent: 6.2 },
      { ticker: 'AMZN', name: 'Amazon.com Inc.', weightPercent: 3.8 },
      { ticker: 'META', name: 'Meta Platforms Inc.', weightPercent: 2.5 },
    ],
  },
  VOO: {
    name: 'Vanguard S&P 500 ETF',
    exchange: 'NYSE ARCA',
    indexLabel: 'S&P 500 Constituents',
    totalCount: 500,
    topHoldings: [
      { ticker: 'MSFT', name: 'Microsoft Corporation', weightPercent: 7.0 },
      { ticker: 'AAPL', name: 'Apple Inc.', weightPercent: 6.5 },
      { ticker: 'NVDA', name: 'NVIDIA Corporation', weightPercent: 6.2 },
      { ticker: 'AMZN', name: 'Amazon.com Inc.', weightPercent: 3.8 },
      { ticker: 'META', name: 'Meta Platforms Inc.', weightPercent: 2.5 },
    ],
  },
  QQQ: {
    name: 'Invesco QQQ Trust',
    exchange: 'NASDAQ',
    indexLabel: 'Nasdaq-100 Constituents',
    totalCount: 100,
    topHoldings: [
      { ticker: 'AAPL', name: 'Apple Inc.', weightPercent: 8.8 },
      { ticker: 'MSFT', name: 'Microsoft Corporation', weightPercent: 8.4 },
      { ticker: 'NVDA', name: 'NVIDIA Corporation', weightPercent: 7.9 },
      { ticker: 'AMZN', name: 'Amazon.com Inc.', weightPercent: 5.2 },
      { ticker: 'META', name: 'Meta Platforms Inc.', weightPercent: 4.8 },
    ],
  },
  DIA: {
    name: 'SPDR Dow Jones Industrial Average ETF',
    exchange: 'NYSE ARCA',
    indexLabel: 'Dow 30 Constituents',
    totalCount: 30,
    topHoldings: [
      { ticker: 'UNH', name: 'UnitedHealth Group', weightPercent: 9.1 },
      { ticker: 'GS', name: 'Goldman Sachs Group', weightPercent: 7.8 },
      { ticker: 'MSFT', name: 'Microsoft Corporation', weightPercent: 6.6 },
      { ticker: 'HD', name: 'Home Depot Inc.', weightPercent: 5.4 },
      { ticker: 'CAT', name: 'Caterpillar Inc.', weightPercent: 5.1 },
    ],
  },
  IWM: {
    name: 'iShares Russell 2000 ETF',
    exchange: 'NYSE ARCA',
    indexLabel: 'Russell 2000 Constituents',
    totalCount: 2000,
    topHoldings: [
      { ticker: 'FTNT', name: 'Fortinet Inc.', weightPercent: 0.6 },
      { ticker: 'ENSG', name: 'Ensign Group Inc.', weightPercent: 0.5 },
      { ticker: 'SAIA', name: 'Saia Inc.', weightPercent: 0.5 },
      { ticker: 'MEDP', name: 'Medpace Holdings', weightPercent: 0.4 },
      { ticker: 'FN', name: 'Fabrinet', weightPercent: 0.4 },
    ],
  },
  VTI: {
    name: 'Vanguard Total Stock Market ETF',
    exchange: 'NYSE ARCA',
    indexLabel: 'Total US Market Constituents',
    totalCount: 3700,
    topHoldings: [
      { ticker: 'MSFT', name: 'Microsoft Corporation', weightPercent: 6.2 },
      { ticker: 'AAPL', name: 'Apple Inc.', weightPercent: 5.8 },
      { ticker: 'NVDA', name: 'NVIDIA Corporation', weightPercent: 5.5 },
      { ticker: 'AMZN', name: 'Amazon.com Inc.', weightPercent: 3.3 },
      { ticker: 'META', name: 'Meta Platforms Inc.', weightPercent: 2.2 },
    ],
  },
  XLK: {
    name: 'Technology Select Sector SPDR Fund',
    exchange: 'NYSE ARCA',
    indexLabel: 'Tech Select Sector',
    totalCount: 65,
    topHoldings: [
      { ticker: 'AAPL', name: 'Apple Inc.', weightPercent: 16.2 },
      { ticker: 'NVDA', name: 'NVIDIA Corporation', weightPercent: 15.8 },
      { ticker: 'MSFT', name: 'Microsoft Corporation', weightPercent: 14.5 },
      { ticker: 'AVGO', name: 'Broadcom Inc.', weightPercent: 5.5 },
      { ticker: 'ADBE', name: 'Adobe Inc.', weightPercent: 3.2 },
    ],
  },
  SOXX: {
    name: 'iShares Semiconductor ETF',
    exchange: 'NASDAQ',
    indexLabel: 'Semiconductor Index Constituents',
    totalCount: 30,
    topHoldings: [
      { ticker: 'NVDA', name: 'NVIDIA Corporation', weightPercent: 8.5 },
      { ticker: 'AVGO', name: 'Broadcom Inc.', weightPercent: 8.2 },
      { ticker: 'AMD', name: 'Advanced Micro Devices', weightPercent: 7.1 },
      { ticker: 'QCOM', name: 'Qualcomm Inc.', weightPercent: 6.8 },
      { ticker: 'TXN', name: 'Texas Instruments', weightPercent: 6.0 },
    ],
  },
  SMH: {
    name: 'VanEck Semiconductor ETF',
    exchange: 'NASDAQ',
    indexLabel: 'Semiconductor 25 Constituents',
    totalCount: 25,
    topHoldings: [
      { ticker: 'NVDA', name: 'NVIDIA Corporation', weightPercent: 20.5 },
      { ticker: 'TSM', name: 'Taiwan Semiconductor', weightPercent: 13.0 },
      { ticker: 'AVGO', name: 'Broadcom Inc.', weightPercent: 7.5 },
      { ticker: 'ASML', name: 'ASML Holding NV', weightPercent: 5.2 },
      { ticker: 'AMD', name: 'Advanced Micro Devices', weightPercent: 4.8 },
    ],
  },
  XLF: {
    name: 'Financial Select Sector SPDR Fund',
    exchange: 'NYSE ARCA',
    indexLabel: 'Financial Select Sector',
    totalCount: 72,
    topHoldings: [
      { ticker: 'BRK.B', name: 'Berkshire Hathaway', weightPercent: 13.2 },
      { ticker: 'JPM', name: 'JPMorgan Chase & Co.', weightPercent: 10.5 },
      { ticker: 'V', name: 'Visa Inc.', weightPercent: 8.2 },
      { ticker: 'MA', name: 'Mastercard Inc.', weightPercent: 7.1 },
      { ticker: 'BAC', name: 'Bank of America', weightPercent: 4.5 },
    ],
  },
  XLE: {
    name: 'Energy Select Sector SPDR Fund',
    exchange: 'NYSE ARCA',
    indexLabel: 'Energy Select Sector',
    totalCount: 23,
    topHoldings: [
      { ticker: 'XOM', name: 'Exxon Mobil Corp.', weightPercent: 22.5 },
      { ticker: 'CVX', name: 'Chevron Corp.', weightPercent: 16.2 },
      { ticker: 'EOG', name: 'EOG Resources Inc.', weightPercent: 5.1 },
      { ticker: 'COP', name: 'ConocoPhillips', weightPercent: 4.8 },
      { ticker: 'SLB', name: 'Schlumberger Ltd.', weightPercent: 4.5 },
    ],
  },
};

const STOCK_CATALOG: Record<string, { name: string; exchange: string }> = {
  AAPL: { name: 'Apple Inc.', exchange: 'NASDAQ' },
  NVDA: { name: 'NVIDIA Corporation', exchange: 'NASDAQ' },
  MSFT: { name: 'Microsoft Corporation', exchange: 'NASDAQ' },
  AMZN: { name: 'Amazon.com Inc.', exchange: 'NASDAQ' },
  GOOGL: { name: 'Alphabet Inc. (Class A)', exchange: 'NASDAQ' },
  GOOG: { name: 'Alphabet Inc. (Class C)', exchange: 'NASDAQ' },
  META: { name: 'Meta Platforms Inc.', exchange: 'NASDAQ' },
  TSLA: { name: 'Tesla Inc.', exchange: 'NASDAQ' },
  AMD: { name: 'Advanced Micro Devices Inc.', exchange: 'NASDAQ' },
  INTC: { name: 'Intel Corporation', exchange: 'NASDAQ' },
  NFLX: { name: 'Netflix Inc.', exchange: 'NASDAQ' },
  'BRK.B': { name: 'Berkshire Hathaway Inc.', exchange: 'NYSE' },
  JPM: { name: 'JPMorgan Chase & Co.', exchange: 'NYSE' },
  V: { name: 'Visa Inc.', exchange: 'NYSE' },
  UNH: { name: 'UnitedHealth Group Inc.', exchange: 'NYSE' },
};

function buildRangeSummary(low: number, high: number, current: number): PriceRangeSummary {
  const safeLow = Math.min(low, high, current);
  const safeHigh = Math.max(low, high, current);
  const span = safeHigh - safeLow;
  const positionPercent =
    span > 0
      ? Math.min(100, Math.max(0, Math.round(((current - safeLow) / span) * 100 * 10) / 10))
      : 50;
  const distanceFromHighPercent =
    safeHigh > 0 ? Math.round(((current - safeHigh) / safeHigh) * 100 * 10) / 10 : 0;
  const distanceFromLowPercent =
    safeLow > 0 ? Math.round(((current - safeLow) / safeLow) * 100 * 10) / 10 : 0;

  return PriceRangeSummarySchema.parse({
    low: Math.round(safeLow * 100) / 100,
    high: Math.round(safeHigh * 100) / 100,
    current: Math.round(current * 100) / 100,
    positionPercent,
    distanceFromHighPercent,
    distanceFromLowPercent,
  });
}

function internalHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const US_EXCHANGE_UTC_SHIFT_SEC = 5 * 3600;

function toTradingDayBucket(
  timestampSec: number,
  isDailyCandle = false
): number {
  if (isDailyCandle && timestampSec % 86400 === 0) {
    return Math.floor(timestampSec / 86400);
  }
  return Math.floor((timestampSec - US_EXCHANGE_UTC_SHIFT_SEC) / 86400);
}

/**
 * Pure helper that extracts a normalized `LatestTradingDaySession` covering ONLY
 * the latest trading day ("last night's price") from historical daily candles,
 * optional intraday candles, and an optional quote.
 *
 * - Filters `intradayCandles` to the US exchange trading-day bucket of the latest trading session.
 * - Falls back to the latest intraday cluster within 18h of `latestDaily` when the exact bucket has < 2 bars.
 * - If fewer than 2 intraday bars exist for that day, deterministically synthesizes
 *   a 16-bar single-session curve anchored to the latest daily candle's OHLC
 *   so the 1D chart renders a complete, realistic single-day curve.
 * - TODO(opening-hours-live-update): Do not dynamically stream/append partial opening-hour
 *   ticks yet; treat the session as a static latest-trading-day snapshot.
 */
export function extractLatestTradingDaySession(
  rawTicker: string,
  dailyCandles: ReadonlyArray<OHLCVCandle>,
  intradayCandles: ReadonlyArray<OHLCVCandle> = [],
  quote?: TickerQuote
): LatestTradingDaySession | null {
  if (!dailyCandles || dailyCandles.length === 0) {
    return null;
  }

  const ticker = TickerSymbolSchema.parse(rawTicker);
  const sortedDaily = [...dailyCandles]
    .filter((c) => Number.isFinite(c.timestamp) && Number.isFinite(c.close))
    .sort((a, b) => a.timestamp - b.timestamp);

  if (sortedDaily.length === 0) {
    return null;
  }

  const latestDaily = sortedDaily[sortedDaily.length - 1]!;
  const priorDaily =
    sortedDaily.length >= 2 ? sortedDaily[sortedDaily.length - 2]! : null;

  const previousClose =
    quote && quote.previousClose > 0
      ? quote.previousClose
      : priorDaily && priorDaily.close > 0
        ? priorDaily.close
        : latestDaily.open;

  const dayBucket = toTradingDayBucket(latestDaily.timestamp, true);
  const validIntraday = intradayCandles
    .filter((c) => Number.isFinite(c.timestamp) && Number.isFinite(c.close))
    .sort((a, b) => a.timestamp - b.timestamp);

  // Filter intraday candles matching the latest trading day's exchange day bucket
  let matchingIntraday = validIntraday.filter(
    (c) => toTradingDayBucket(c.timestamp, false) === dayBucket
  );

  if (matchingIntraday.length < 2 && validIntraday.length >= 2) {
    const latestIntra = validIntraday[validIntraday.length - 1]!;
    if (Math.abs(latestIntra.timestamp - latestDaily.timestamp) <= 18 * 3600) {
      const latestClusterBucket = toTradingDayBucket(latestIntra.timestamp, false);
      const cluster = validIntraday.filter(
        (c) => toTradingDayBucket(c.timestamp, false) === latestClusterBucket
      );
      if (cluster.length >= 2) {
        matchingIntraday = cluster;
      }
    }
  }

  let sessionOpen = latestDaily.open;
  let sessionClose = quote?.price ?? latestDaily.close;
  let sessionHigh = Math.max(latestDaily.high, sessionClose);
  let sessionLow = Math.min(latestDaily.low, sessionClose);
  let sessionVolume = latestDaily.volume;
  const bars: OHLCVCandle[] = [];

  if (matchingIntraday.length >= 2) {
    for (const b of matchingIntraday) {
      bars.push(b);
    }
    sessionOpen = matchingIntraday[0]!.open;
    sessionClose = matchingIntraday[matchingIntraday.length - 1]!.close;
    sessionHigh = Math.max(...matchingIntraday.map((b) => b.high));
    sessionLow = Math.min(...matchingIntraday.map((b) => b.low));
    const intraVolume = matchingIntraday.reduce(
      (acc, b) => acc + (b.volume || 0),
      0
    );
    if (intraVolume > 0) {
      sessionVolume = intraVolume;
    }
  } else {
    // Synthesize 16 intraday bars (15-min intervals) for the session
    const barCount = 16;
    const stepSec = 900;
    const sessionStartTs = latestDaily.timestamp - (barCount - 1) * stepSec;
    const isBullish = sessionClose >= sessionOpen;
    const lowIdx = isBullish ? 4 : 11;
    const highIdx = isBullish ? 11 : 4;

    const synthesizedPrices: number[] = new Array(barCount).fill(0);
    synthesizedPrices[0] = sessionOpen;
    synthesizedPrices[barCount - 1] = sessionClose;
    synthesizedPrices[lowIdx] = sessionLow;
    synthesizedPrices[highIdx] = sessionHigh;

    const keyIndices = [
      0,
      Math.min(lowIdx, highIdx),
      Math.max(lowIdx, highIdx),
      barCount - 1,
    ];

    for (let seg = 0; seg < 3; seg++) {
      const startIdx = keyIndices[seg]!;
      const endIdx = keyIndices[seg + 1]!;
      const span = endIdx - startIdx;
      for (let i = startIdx + 1; i < endIdx; i++) {
        const ratio = (i - startIdx) / span;
        const interp =
          synthesizedPrices[startIdx]! +
          ratio * (synthesizedPrices[endIdx]! - synthesizedPrices[startIdx]!);
        synthesizedPrices[i] = Math.round(interp * 100) / 100;
      }
    }

    const perBarVolume = Math.round(sessionVolume / barCount);
    for (let i = 0; i < barCount; i++) {
      const price = synthesizedPrices[i]!;
      const prevPrice = i > 0 ? synthesizedPrices[i - 1]! : sessionOpen;
      const open = i === 0 ? sessionOpen : prevPrice;
      const close = price;
      const high = Math.max(open, close, i === highIdx ? sessionHigh : open);
      const low = Math.min(open, close, i === lowIdx ? sessionLow : open);

      bars.push(
        OHLCVCandleSchema.parse({
          timestamp: sessionStartTs + i * stepSec,
          open,
          high,
          low,
          close,
          volume: perBarVolume,
        })
      );
    }
  }

  const change = Math.round((sessionClose - previousClose) * 100) / 100;
  const changePercent =
    previousClose > 0
      ? Math.round(((change / previousClose) * 100) * 100) / 100
      : 0;

  const openToCloseChange = Math.round((sessionClose - sessionOpen) * 100) / 100;
  const openToCloseChangePercent =
    sessionOpen > 0
      ? Math.round(((openToCloseChange / sessionOpen) * 100) * 100) / 100
      : 0;

  return LatestTradingDaySessionSchema.parse({
    ticker,
    sessionDateTimestamp: latestDaily.timestamp,
    open: Math.round(sessionOpen * 100) / 100,
    close: Math.round(sessionClose * 100) / 100,
    high: Math.round(sessionHigh * 100) / 100,
    low: Math.round(sessionLow * 100) / 100,
    previousClose: Math.round(previousClose * 100) / 100,
    change,
    changePercent,
    openToCloseChange,
    openToCloseChangePercent,
    volume: sessionVolume,
    bars,
  });
}

/**
 * Pure, deterministic builder that computes a `TickerDetailedReport` from
 * historical daily candles, optional intraday candles, optional active quote,
 * and optional watchlist quotes map (used to enrich ETF top holdings when available).
 */
export function buildTickerDetailedReport(
  rawTicker: string,
  dailyCandles: ReadonlyArray<OHLCVCandle>,
  intradayCandles: ReadonlyArray<OHLCVCandle> = [],
  quote?: TickerQuote,
  quotesByTicker?: Readonly<Record<string, TickerQuote>>
): TickerDetailedReport | null {
  const session = extractLatestTradingDaySession(
    rawTicker,
    dailyCandles,
    intradayCandles,
    quote
  );
  if (!session) {
    return null;
  }

  const ticker = TickerSymbolSchema.parse(rawTicker);
  const sortedDaily = [...dailyCandles]
    .filter((c) => Number.isFinite(c.timestamp) && Number.isFinite(c.close))
    .sort((a, b) => a.timestamp - b.timestamp);

  const overnightGap = Math.round((session.open - session.previousClose) * 100) / 100;
  const overnightGapPercent =
    session.previousClose > 0
      ? Math.round(((overnightGap / session.previousClose) * 100) * 100) / 100
      : 0;

  // Day Range
  const dayRange = buildRangeSummary(session.low, session.high, session.close);

  // 52-Week Range
  const lookback52wCount = Math.min(252, sortedDaily.length);
  const recent52wBars = sortedDaily.slice(-lookback52wCount);
  const w52Low = Math.min(
    ...recent52wBars.map((b) => b.low),
    session.low
  );
  const w52High = Math.max(
    ...recent52wBars.map((b) => b.high),
    session.high
  );
  const week52Range = buildRangeSummary(w52Low, w52High, session.close);

  // History Range (all-time / multi-month)
  const histLow = Math.min(
    ...sortedDaily.map((b) => b.low),
    week52Range.low
  );
  const histHigh = Math.max(
    ...sortedDaily.map((b) => b.high),
    week52Range.high
  );
  const historyRange = buildRangeSummary(histLow, histHigh, session.close);
  const historyHigh = historyRange.high;
  const historyLow = historyRange.low;

  // Volume Context
  const lookback20Count = Math.min(20, sortedDaily.length);
  const recent20Bars = sortedDaily.slice(-lookback20Count);
  const avgVolume20d =
    recent20Bars.length > 0
      ? Math.round(
          recent20Bars.reduce((sum, b) => sum + (b.volume || 0), 0) / recent20Bars.length
        )
      : session.volume;
  const safeAvgVol = avgVolume20d > 0 ? avgVolume20d : session.volume || 1_000_000;
  const relativeVolume =
    safeAvgVol > 0 ? Math.round((session.volume / safeAvgVol) * 100) / 100 : 1;

  let volumeStatusLabel: 'High Volume' | 'Normal Volume' | 'Light Volume' = 'Normal Volume';
  if (relativeVolume >= 1.25) {
    volumeStatusLabel = 'High Volume';
  } else if (relativeVolume <= 0.75) {
    volumeStatusLabel = 'Light Volume';
  }

  // Horizon Returns
  const getLookbackChangePercent = (daysBack: number): number => {
    if (sortedDaily.length === 0) return 0;
    const targetIdx = Math.max(0, sortedDaily.length - 1 - daysBack);
    const refBar = sortedDaily[targetIdx];
    if (!refBar || refBar.close <= 0) return 0;
    return Math.round(((session.close - refBar.close) / refBar.close) * 100 * 100) / 100;
  };

  const periodReturns: PeriodReturnItem[] = [
    { label: '1D', changePercent: session.changePercent },
    { label: '1W', changePercent: getLookbackChangePercent(5) },
    { label: '1M', changePercent: getLookbackChangePercent(21) },
    { label: '3M', changePercent: getLookbackChangePercent(63) },
    { label: '1Y', changePercent: getLookbackChangePercent(252) },
  ];

  // Moving Averages
  const calcMovingAverage = (
    period: 20 | 50 | 200,
    label: string
  ): MovingAverageBenchmark => {
    const barsCount = Math.min(period, sortedDaily.length);
    const bars = sortedDaily.slice(-barsCount);
    const smaPrice =
      bars.length > 0
        ? Math.round((bars.reduce((sum, b) => sum + b.close, 0) / bars.length) * 100) / 100
        : session.close;
    const distancePercent =
      smaPrice > 0
        ? Math.round(((session.close - smaPrice) / smaPrice) * 100 * 100) / 100
        : 0;
    return {
      period,
      label,
      price: smaPrice,
      distancePercent,
      isAbove: session.close >= smaPrice,
    };
  };

  const movingAverages: MovingAverageBenchmark[] = [
    calcMovingAverage(20, '20D SMA'),
    calcMovingAverage(50, '50D SMA'),
    calcMovingAverage(200, '200D SMA'),
  ];

  // Instrument Type & Lower Section
  const etfMeta = ETF_CATALOG[ticker];
  const isEtf = Boolean(etfMeta);
  const instrumentType: InstrumentType = isEtf ? 'etf' : 'stock';

  let name = `${ticker} Equity`;
  let exchange = 'US';

  if (etfMeta) {
    name = etfMeta.name;
    exchange = etfMeta.exchange;
  } else if (STOCK_CATALOG[ticker]) {
    name = STOCK_CATALOG[ticker]!.name;
    exchange = STOCK_CATALOG[ticker]!.exchange;
  }

  let etfBreadth: EtfBreadthSummary | null = null;
  let stockPulse: StockSessionPulse | null = null;

  if (isEtf && etfMeta) {
    const totalCount = etfMeta.totalCount;
    const effectiveShift =
      session.changePercent * 0.75 + session.openToCloseChangePercent * 0.25;
    const unchangedCount = Math.max(1, Math.round(totalCount * 0.02));
    const upShare = Math.min(
      0.92,
      Math.max(0.08, 0.5 + Math.tanh(effectiveShift * 0.65) * 0.42)
    );
    const advancingCount = Math.round((totalCount - unchangedCount) * upShare);
    const decliningCount = totalCount - unchangedCount - advancingCount;
    const advancingPercent =
      Math.round((advancingCount / totalCount) * 100 * 10) / 10;
    const decliningPercent =
      Math.round((decliningCount / totalCount) * 100 * 10) / 10;
    const unchangedPercent = Math.max(
      0,
      Math.round((100 - advancingPercent - decliningPercent) * 10) / 10
    );

    const topHoldings: EtfConstituentDriver[] = etfMeta.topHoldings.map((h) => {
      let changePercent = session.changePercent;
      let isEstimated = true;
      if (quotesByTicker && quotesByTicker[h.ticker]) {
        changePercent = quotesByTicker[h.ticker]!.changePercent;
        isEstimated = false;
      } else {
        const seed = internalHash(`${h.ticker}:${session.sessionDateTimestamp}`);
        const offset = ((seed % 100) / 50 - 1) * 0.75;
        changePercent = Math.round((session.changePercent + offset) * 100) / 100;
      }
      return {
        ticker: h.ticker,
        name: h.name,
        weightPercent: h.weightPercent,
        changePercent,
        isEstimated,
      };
    });

    etfBreadth = EtfBreadthSummarySchema.parse({
      indexLabel: etfMeta.indexLabel,
      totalCount,
      advancingCount,
      decliningCount,
      unchangedCount,
      advancingPercent,
      decliningPercent,
      unchangedPercent,
      isEstimated: true,
      topHoldings,
    });
  } else {
    // Individual stock session pulse
    const lookbackDays = Math.max(1, Math.min(20, sortedDaily.length));
    const recentBars = sortedDaily.slice(-lookbackDays);
    let upDaysCount = 0;
    let downDaysCount = 0;
    let flatDaysCount = 0;

    for (let i = 0; i < recentBars.length; i++) {
      const bar = recentBars[i]!;
      let priorClose: number;
      if (i > 0) {
        priorClose = recentBars[i - 1]!.close;
      } else {
        const priorIdx = sortedDaily.length - lookbackDays - 1;
        priorClose = priorIdx >= 0 ? sortedDaily[priorIdx]!.close : bar.open;
      }

      if (bar.close > priorClose) {
        upDaysCount++;
      } else if (bar.close < priorClose) {
        downDaysCount++;
      } else {
        flatDaysCount++;
      }
    }

    const upDaysPercent = Math.round((upDaysCount / lookbackDays) * 100 * 10) / 10;
    const downDaysPercent = Math.round((downDaysCount / lookbackDays) * 100 * 10) / 10;

    // 14-day ATR calculation
    const atrBarsCount = Math.min(14, sortedDaily.length);
    const atrBars = sortedDaily.slice(-atrBarsCount);
    let trSum = 0;
    for (let i = 0; i < atrBars.length; i++) {
      const b = atrBars[i]!;
      const prevC =
        i > 0
          ? atrBars[i - 1]!.close
          : sortedDaily.length > atrBarsCount
            ? sortedDaily[sortedDaily.length - atrBarsCount - 1]!.close
            : b.open;
      const tr = Math.max(b.high - b.low, Math.abs(b.high - prevC), Math.abs(b.low - prevC));
      trSum += tr;
    }
    const rawAtr = atrBars.length > 0 ? trSum / atrBars.length : session.high - session.low;
    const atr14 = Math.round(rawAtr * 100) / 100;
    const atr14Percent =
      session.close > 0 ? Math.round(((atr14 / session.close) * 100) * 100) / 100 : 0;

    const todayRange = session.high - session.low;
    const todayRangeRatioVsAtr =
      atr14 > 0 ? Math.round((todayRange / atr14) * 100) / 100 : 1;

    const closeLocationPercent = dayRange.positionPercent;
    let closeStrengthLabel: 'Strong Close Near High' | 'Mid-Range Close' | 'Weak Close Near Low' =
      'Mid-Range Close';
    if (closeLocationPercent >= 67) {
      closeStrengthLabel = 'Strong Close Near High';
    } else if (closeLocationPercent <= 33) {
      closeStrengthLabel = 'Weak Close Near Low';
    }

    stockPulse = StockSessionPulseSchema.parse({
      lookbackDays,
      upDaysCount,
      downDaysCount,
      flatDaysCount,
      upDaysPercent,
      downDaysPercent,
      atr14,
      atr14Percent,
      todayRangeRatioVsAtr,
      closeLocationPercent,
      closeStrengthLabel,
    });
  }

  return TickerDetailedReportSchema.parse({
    ticker,
    name,
    exchange,
    instrumentType,
    sessionDateTimestamp: session.sessionDateTimestamp,
    open: session.open,
    close: session.close,
    high: session.high,
    low: session.low,
    previousClose: session.previousClose,
    change: session.change,
    changePercent: session.changePercent,
    overnightGap,
    overnightGapPercent,
    openToCloseChange: session.openToCloseChange,
    openToCloseChangePercent: session.openToCloseChangePercent,
    dayRange,
    week52Range,
    historyHigh,
    historyLow,
    historyRange,
    volume: session.volume,
    avgVolume20d,
    relativeVolume,
    volumeStatusLabel,
    periodReturns,
    movingAverages,
    etfBreadth,
    stockPulse,
  });
}
