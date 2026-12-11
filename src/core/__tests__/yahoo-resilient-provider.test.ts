import { describe, expect, it, vi } from 'vitest';
import { DeterministicDemoProvider } from '../providers/DeterministicDemoProvider';
import type { HttpFetcher } from '../providers/FinnhubProvider';
import type { MarketDataProvider } from '../providers/MarketDataProvider';
import { ResilientMarketDataProvider } from '../providers/ResilientMarketDataProvider';
import { YahooFinanceProvider } from '../providers/YahooFinanceProvider';
import {
  PRIMARY_TIMEFRAMES,
  computeTimeframeFocusWindow,
} from '../schemas/market';
import { createMarketStore, getCandleSeriesKey } from '../stores/marketStore';

describe('YahooFinanceProvider', () => {
  it('supports Apple Stocks PRIMARY_TIMEFRAMES (1D, 1W, 1M, 3M, 6M, 1Y) with shared full history and viewport focus windows', async () => {
    expect(PRIMARY_TIMEFRAMES).toEqual(['1D', '1W', '1M', '3M', '6M', '1Y']);
    const demoProvider = new DeterministicDemoProvider();
    const baseline = await demoProvider.getCandles({
      ticker: 'AAPL',
      timeframe: '1D',
      limit: 365,
    });
    expect(baseline).toHaveLength(365);

    for (const tf of PRIMARY_TIMEFRAMES) {
      const candles = await demoProvider.getCandles({
        ticker: 'AAPL',
        timeframe: tf,
        limit: 365,
      });
      // Underlying history is identical across all focus scopes so panning/zooming shows full history
      expect(candles).toEqual(baseline);

      const focus = computeTimeframeFocusWindow(candles, tf);
      expect(focus).not.toBeNull();
      expect(focus!.to).toBe(baseline[baseline.length - 1]!.timestamp);
      expect(focus!.from).toBeGreaterThanOrEqual(baseline[0]!.timestamp);
      expect(focus!.from).toBeLessThan(focus!.to);
    }

    // Verify 1M focuses on the last 30 days while keeping earlier bars in the array
    const focus1M = computeTimeframeFocusWindow(baseline, '1M')!;
    const latestTs = baseline[baseline.length - 1]!.timestamp;
    expect(focus1M.from).toBe(latestTs - 30 * 24 * 60 * 60);
    expect(baseline[0]!.timestamp).toBeLessThan(focus1M.from);
  });
  it('parses getQuote from Yahoo Finance v8 chart endpoint', async () => {
    const requestedUrls: string[] = [];
    const mockFetcher: HttpFetcher = async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            chart: {
              result: [
                {
                  meta: {
                    symbol: 'AAPL',
                    regularMarketPrice: 229.45,
                    chartPreviousClose: 225.0,
                    regularMarketDayHigh: 231.1,
                    regularMarketDayLow: 226.2,
                    regularMarketTime: 1711999200,
                  },
                  indicators: {
                    quote: [
                      {
                        open: [224.0, null, 226.8],
                        high: [226.5, null, 231.1],
                        low: [223.8, null, 226.2],
                        close: [225.0, null, 229.45],
                        volume: [45000000, null, 52000000],
                      },
                    ],
                  },
                },
              ],
              error: null,
            },
          };
        },
      };
    };

    const provider = new YahooFinanceProvider(
      mockFetcher,
      'https://query1.finance.yahoo.com'
    );
    const quote = await provider.getQuote('aapl');

    expect(requestedUrls[0]).toBe(
      'https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=5d'
    );
    expect(quote).toEqual({
      ticker: 'AAPL',
      price: 229.45,
      previousClose: 225,
      change: 4.45,
      changePercent: 1.98,
      high: 231.1,
      low: 226.2,
      open: 226.8,
      timestamp: 1711999200,
    });
  });

  it('parses getCandles, skips null gap bars, and slices to limit', async () => {
    const requestedUrls: string[] = [];
    const mockFetcher: HttpFetcher = async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            chart: {
              result: [
                {
                  meta: {
                    symbol: 'NVDA',
                    regularMarketPrice: 135.5,
                  },
                  timestamp: [1711900000, 1711900900, 1711901800, 1711902700],
                  indicators: {
                    quote: [
                      {
                        open: [130.0, null, 132.5, 134.0],
                        high: [131.5, null, 134.2, 136.0],
                        low: [129.5, null, 131.8, 133.5],
                        close: [131.0, null, 133.9, 135.5],
                        volume: [1200000, null, null, 1850000],
                      },
                    ],
                  },
                },
              ],
            },
          };
        },
      };
    };

    const provider = new YahooFinanceProvider(mockFetcher, '/api/yahoo');
    const candles = await provider.getCandles({
      ticker: 'nvda',
      timeframe: '15m',
      limit: 2,
    });

    expect(requestedUrls[0]).toBe(
      '/api/yahoo/v8/finance/chart/NVDA?interval=15m&range=1mo'
    );
    expect(candles).toHaveLength(2);
    expect(candles[0]).toEqual({
      timestamp: 1711901800,
      open: 132.5,
      high: 134.2,
      low: 131.8,
      close: 133.9,
      volume: 0,
    });
    expect(candles[1]).toEqual({
      timestamp: 1711902700,
      open: 134.0,
      high: 136.0,
      low: 133.5,
      close: 135.5,
      volume: 1850000,
    });
  });

  it('parses searchTickers and filters non-standard symbols', async () => {
    const mockFetcher: HttpFetcher = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          quotes: [
            {
              symbol: 'MSFT',
              shortname: 'Microsoft Corporation',
              exchDisp: 'NASDAQ',
            },
            {
              symbol: 'BRK.B',
              longname: 'Berkshire Hathaway Inc.',
              exchange: 'NYQ',
            },
            {
              symbol: 'BTC-USD', // filtered out by /^[A-Z.]{1,12}$/
              shortname: 'Bitcoin USD',
              exchDisp: 'CCC',
            },
          ],
        };
      },
    });

    const provider = new YahooFinanceProvider(mockFetcher);
    const results = await provider.searchTickers('ms');

    expect(results).toEqual([
      {
        ticker: 'MSFT',
        name: 'Microsoft Corporation',
        exchange: 'NASDAQ',
      },
      {
        ticker: 'BRK.B',
        name: 'Berkshire Hathaway Inc.',
        exchange: 'NYQ',
      },
    ]);
  });

  it('extracts previousClose from daily closes on range=2y/5d instead of stale chartPreviousClose (AUD-003)', async () => {
    const requestedUrls: string[] = [];
    const mockFetcher: HttpFetcher = async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            chart: {
              result: [
                {
                  meta: {
                    symbol: 'AAPL',
                    regularMarketPrice: 229.45,
                    chartPreviousClose: 100.0,
                    regularMarketDayHigh: 231.0,
                    regularMarketDayLow: 226.0,
                    regularMarketTime: 1712070000, // 2024-04-02 UTC
                  },
                  timestamp: [1711983600, 1712070000], // 2024-04-01 UTC, 2024-04-02 UTC
                  indicators: {
                    quote: [
                      {
                        open: [223.0, 226.5],
                        high: [225.0, 231.0],
                        low: [222.0, 226.0],
                        close: [224.0, 229.45],
                        volume: [40000000, 42000000],
                      },
                    ],
                  },
                },
              ],
            },
          };
        },
      };
    };

    const provider = new YahooFinanceProvider(
      mockFetcher,
      'https://query1.finance.yahoo.com'
    );

    // 1) getCandles (range=2y) populates recentCandleQuotes with daily previousClose = 224.0
    const candles = await provider.getCandles({
      ticker: 'AAPL',
      timeframe: '1D',
      limit: 120,
    });
    expect(candles).toHaveLength(2);
    expect(requestedUrls[0]).toContain('interval=1d&range=2y');

    const cachedQuote = await provider.getQuote('AAPL');
    expect(requestedUrls).toHaveLength(1);
    expect(cachedQuote.previousClose).toBe(224.0);
    expect(cachedQuote.change).toBe(5.45);

    // 2) Direct getQuote (range=5d) without cached candle quote also resolves previousClose = 224.0
    const uncachedProvider = new YahooFinanceProvider(
      mockFetcher,
      'https://query1.finance.yahoo.com'
    );
    const directQuote = await uncachedProvider.getQuote('AAPL');
    expect(requestedUrls[1]).toContain('interval=1d&range=5d');
    expect(directQuote.previousClose).toBe(224.0);
    expect(directQuote.change).toBe(5.45);
  });

  it('uses last completed daily close when regularMarketTime is on a newer UTC day and prioritizes meta.previousClose (AUD-003)', async () => {
    let mode: 'newer-day' | 'meta-prev' = 'newer-day';
    const mockFetcher: HttpFetcher = async () => ({
      ok: true,
      status: 200,
      async json() {
        if (mode === 'newer-day') {
          return {
            chart: {
              result: [
                {
                  meta: {
                    symbol: 'AAPL',
                    regularMarketPrice: 232.0,
                    chartPreviousClose: 100.0,
                    regularMarketTime: 1712156400, // 2024-04-03 UTC (strictly newer than lastBar)
                  },
                  timestamp: [1711983600, 1712070000], // 2024-04-01 UTC, 2024-04-02 UTC
                  indicators: {
                    quote: [
                      {
                        open: [223.0, 226.5],
                        high: [225.0, 231.0],
                        low: [222.0, 226.0],
                        close: [224.0, 229.45],
                        volume: [40000000, 42000000],
                      },
                    ],
                  },
                },
              ],
            },
          };
        }
        return {
          chart: {
            result: [
              {
                meta: {
                  symbol: 'MSFT',
                  regularMarketPrice: 425.0,
                  previousClose: 420.5,
                  chartPreviousClose: 100.0,
                  regularMarketTime: 1712070000,
                },
                timestamp: [1711983600, 1712070000],
                indicators: {
                  quote: [
                    {
                      open: [418.0, 421.0],
                      high: [422.0, 426.0],
                      low: [417.0, 420.0],
                      close: [419.0, 425.0],
                      volume: [20000000, 22000000],
                    },
                  ],
                },
              },
            ],
          },
        };
      },
    });

    const provider = new YahooFinanceProvider(mockFetcher);
    const quoteNewerDay = await provider.getQuote('AAPL');
    expect(quoteNewerDay.previousClose).toBe(229.45);
    expect(quoteNewerDay.change).toBe(2.55);

    mode = 'meta-prev';
    const quoteMetaPrev = await provider.getQuote('MSFT');
    expect(quoteMetaPrev.previousClose).toBe(420.5);
    expect(quoteMetaPrev.change).toBe(4.5);
  });

  it('does NOT populate recentCandleQuotes from 15m intraday getCandles responses (AUD-003)', async () => {
    const requestedUrls: string[] = [];
    const mockFetcher: HttpFetcher = async (url) => {
      requestedUrls.push(url);
      if (url.includes('interval=15m')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              chart: {
                result: [
                  {
                    meta: {
                      symbol: 'AAPL',
                      regularMarketPrice: 229.45,
                      chartPreviousClose: 200.0, // 1mo range anchor, must NOT leak into getQuote cache
                      regularMarketTime: 1712070000,
                    },
                    timestamp: [1712069100, 1712070000],
                    indicators: {
                      quote: [
                        {
                          open: [228.5, 229.0],
                          high: [229.2, 229.6],
                          low: [228.3, 228.9],
                          close: [229.0, 229.45],
                          volume: [1000000, 1200000],
                        },
                      ],
                    },
                  },
                ],
              },
            };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            chart: {
              result: [
                {
                  meta: {
                    symbol: 'AAPL',
                    regularMarketPrice: 229.45,
                    chartPreviousClose: 100.0,
                    regularMarketTime: 1712070000,
                  },
                  timestamp: [1711983600, 1712070000],
                  indicators: {
                    quote: [
                      {
                        open: [223.0, 226.5],
                        high: [225.0, 231.0],
                        low: [222.0, 226.0],
                        close: [224.0, 229.45],
                        volume: [40000000, 42000000],
                      },
                    ],
                  },
                },
              ],
            },
          };
        },
      };
    };

    const provider = new YahooFinanceProvider(
      mockFetcher,
      'https://query1.finance.yahoo.com'
    );
    await provider.getCandles({ ticker: 'AAPL', timeframe: '15m', limit: 50 });
    expect(requestedUrls[0]).toContain('interval=15m&range=1mo');

    const quote = await provider.getQuote('AAPL');
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls[1]).toContain('interval=1d&range=5d');
    expect(quote.previousClose).toBe(224.0);
    expect(quote.change).toBe(5.45);
  });
});

describe('ResilientMarketDataProvider & MarketStore hot-swapping', () => {
  it('falls back to secondary provider when primary throws or returns empty candles', async () => {
    const demoFallback = new DeterministicDemoProvider();
    const failingPrimary: MarketDataProvider = {
      id: 'failing-primary',
      getQuote: vi.fn().mockRejectedValue(new Error('HTTP 403 Forbidden')),
      getCandles: vi.fn().mockResolvedValue([]),
      searchTickers: vi.fn().mockRejectedValue(new Error('Network offline')),
    };

    const resilient = new ResilientMarketDataProvider(
      failingPrimary,
      demoFallback
    );

    expect(resilient.id).toBe('failing-primary+deterministic-demo');

    const quote = await resilient.getQuote('AAPL');
    expect(quote.ticker).toBe('AAPL');
    expect(quote.price).toBeGreaterThan(0);

    const candles = await resilient.getCandles({
      ticker: 'AAPL',
      timeframe: '1D',
      limit: 10,
    });
    expect(candles).toHaveLength(10);

    const search = await resilient.searchTickers('NVDA');
    expect(search.some((item) => item.ticker === 'NVDA')).toBe(true);
  });

  it('hot-swaps providers cleanly via createMarketStore.setProvider', async () => {
    const demoProvider = new DeterministicDemoProvider();
    const store = createMarketStore(demoProvider, 'AAPL', '1D');

    await store.getState().refreshActiveCandles();
    expect(store.getState().providerId).toBe('deterministic-demo');

    const mockYahooFetcher: HttpFetcher = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          chart: {
            result: [
              {
                meta: {
                  symbol: 'AAPL',
                  regularMarketPrice: 250.0,
                  chartPreviousClose: 245.0,
                  regularMarketDayHigh: 252.0,
                  regularMarketDayLow: 244.0,
                  regularMarketTime: 1712000000,
                },
                timestamp: [1711900000, 1712000000],
                indicators: {
                  quote: [
                    {
                      open: [244.0, 246.0],
                      high: [247.0, 252.0],
                      low: [243.5, 245.5],
                      close: [245.0, 250.0],
                      volume: [30000000, 40000000],
                    },
                  ],
                },
              },
            ],
          },
        };
      },
    });

    const yahooProvider = new YahooFinanceProvider(mockYahooFetcher);
    await store.getState().setProvider(yahooProvider);

    const state = store.getState();
    expect(state.providerId).toBe('yahoo-finance');
    expect(state.quotesByTicker['AAPL']?.price).toBe(250.0);
    const candles = state.candlesByKey[getCandleSeriesKey('AAPL', '1D')];
    expect(candles).toHaveLength(2);
    expect(candles?.[1]?.close).toBe(250.0);
  });

  it('never reverts real prices back to fake demo prices when primary hits a transient 429 error after succeeding', async () => {
    const demoFallback = new DeterministicDemoProvider();
    let shouldFail = false;

    const flakyLivePrimary: MarketDataProvider = {
      id: 'flaky-yahoo',
      getQuote: vi.fn(async (ticker: string) => {
        if (shouldFail) {
          throw new Error('Yahoo Finance quote request failed (429)');
        }
        return {
          ticker,
          price: 234.56,
          change: 3.12,
          changePercent: 1.35,
          high: 236.0,
          low: 231.0,
          open: 232.0,
          previousClose: 231.44,
          timestamp: 1712000000,
        };
      }),
      getCandles: vi.fn().mockResolvedValue([]),
      searchTickers: vi.fn().mockResolvedValue([]),
    };

    const resilient = new ResilientMarketDataProvider(
      flakyLivePrimary,
      demoFallback
    );

    // First refresh succeeds with real price ($234.56, NOT demo $210.22)
    const firstQuote = await resilient.getQuote('AAPL');
    expect(firstQuote.price).toBe(234.56);

    // Subsequent refresh hits 429 rate limit
    shouldFail = true;
    const secondQuote = await resilient.getQuote('AAPL');
    // Must preserve the real $234.56 price, never reverting to fake demo $210.22
    expect(secondQuote.price).toBe(234.56);
  });

  it('rejects uncached MSFT getCandles with HTTP 429 after primary candles succeeded on AAPL rather than falling back to demo candles (AUD-005)', async () => {
    const demoFallback = new DeterministicDemoProvider();
    const fallbackCandlesSpy = vi.spyOn(demoFallback, 'getCandles');

    const aaplCandles = [
      {
        timestamp: 1711983600,
        open: 223.0,
        high: 225.0,
        low: 222.0,
        close: 224.0,
        volume: 40000000,
      },
    ];

    let aaplCalls = 0;
    const getCandlesMock = vi.fn(async (options: { ticker: string }) => {
      if (options.ticker.toUpperCase() === 'AAPL') {
        aaplCalls += 1;
        if (aaplCalls === 1) {
          return aaplCandles;
        }
        throw new Error('Yahoo Finance candle request failed (429)');
      }
      throw new Error('Yahoo Finance candle request failed (429)');
    });

    const primaryProvider: MarketDataProvider = {
      id: 'live-yahoo',
      getQuote: vi.fn(),
      getCandles: getCandlesMock,
      searchTickers: vi.fn().mockResolvedValue([]),
    };

    const resilient = new ResilientMarketDataProvider(
      primaryProvider,
      demoFallback
    );

    // Primary succeeds on AAPL
    const initialAapl = await resilient.getCandles({
      ticker: 'AAPL',
      timeframe: '1D',
    });
    expect(initialAapl).toEqual(aaplCandles);

    // Uncached MSFT fails with 429 on initial call and retry -> must reject with 429, never demo candles
    await expect(
      resilient.getCandles({ ticker: 'MSFT', timeframe: '1D' })
    ).rejects.toThrow('429');

    // Cached AAPL still returns lastGoodCandles on 429 instead of demo candles
    const cachedAapl = await resilient.getCandles({
      ticker: 'AAPL',
      timeframe: '1D',
    });
    expect(cachedAapl).toEqual(aaplCandles);
    expect(fallbackCandlesSpy).not.toHaveBeenCalled();
  });
});
