import { createStore, type StoreApi } from 'zustand/vanilla';
import type { MarketDataProvider } from '../providers/MarketDataProvider';
import {
  PRIMARY_TIMEFRAMES,
  TickerSymbolSchema,
  TimeframeSchema,
  type OHLCVCandle,
  type TickerQuote,
  type TickerSearchResult,
  type Timeframe,
} from '../schemas/market';

export interface SetActiveTickerOptions {
  /** When true, skips calling refreshQuotes([ticker]) (used during batch startup hydration). */
  skipQuoteRefresh?: boolean;
  /** When true, forces fetching 15m intraday candles alongside primary candles. */
  includeIntraday?: boolean;
}

export interface RefreshActiveCandlesOptions {
  /** When true, forces fetching 15m intraday candles even on historical timeframes (1W..1Y). */
  includeIntraday?: boolean;
}

export interface MarketState {
  providerId: string;
  activeTicker: string;
  activeTimeframe: Timeframe;
  quotesByTicker: Record<string, TickerQuote>;
  candlesByKey: Record<string, OHLCVCandle[]>;
  intradayCandlesByTicker: Record<string, OHLCVCandle[]>;
  searchResults: TickerSearchResult[];
  isLoadingCandles: boolean;
  isLoadingQuotes: boolean;
  error: string | null;

  setProvider: (newProvider: MarketDataProvider) => Promise<void>;
  setActiveTicker: (
    ticker: string,
    options?: SetActiveTickerOptions
  ) => Promise<void>;
  setActiveTimeframe: (timeframe: Timeframe) => Promise<void>;
  refreshActiveCandles: (
    options?: RefreshActiveCandlesOptions
  ) => Promise<OHLCVCandle[]>;
  ensureIntradayCandles: (ticker?: string) => Promise<OHLCVCandle[]>;
  refreshQuotes: (tickers: string[]) => Promise<void>;
  searchTickers: (query: string) => Promise<TickerSearchResult[]>;
}

export type MarketStore = StoreApi<MarketState>;

export function getCandleSeriesKey(ticker: string, timeframe: Timeframe): string {
  return `${ticker.toUpperCase()}:${timeframe}`;
}

/**
 * Headless Zustand store factory for market quotes, historical OHLCV candles,
 * and active symbol/timeframe state.
 */
export function createMarketStore(
  initialProvider: MarketDataProvider,
  initialTicker = 'AAPL',
  initialTimeframe: Timeframe = '1D',
  candleLimit = 120
): MarketStore {
  let provider = initialProvider;
  let providerEpoch = 0;
  let activeCandleRequestId = 0;
  let activeQuoteRequestId = 0;
  const inFlightIntradayRequests = new Map<string, Promise<OHLCVCandle[]>>();
  const normalizedInitialTicker = TickerSymbolSchema.parse(initialTicker);
  const validatedTimeframe = TimeframeSchema.parse(initialTimeframe);

  return createStore<MarketState>((set, get) => ({
    providerId: provider.id,
    activeTicker: normalizedInitialTicker,
    activeTimeframe: validatedTimeframe,
    quotesByTicker: {},
    candlesByKey: {},
    intradayCandlesByTicker: {},
    searchResults: [],
    isLoadingCandles: false,
    isLoadingQuotes: false,
    error: null,

    setProvider: async (newProvider: MarketDataProvider) => {
      const existingTickers = Object.keys(get().quotesByTicker);
      const tickersToRefresh =
        existingTickers.length > 0 ? existingTickers : [get().activeTicker];

      provider = newProvider;
      providerEpoch += 1;
      activeCandleRequestId += 1;
      activeQuoteRequestId += 1;
      inFlightIntradayRequests.clear();

      set({
        providerId: provider.id,
        quotesByTicker: {},
        candlesByKey: {},
        intradayCandlesByTicker: {},
        searchResults: [],
        error: null,
      });

      await Promise.all([
        get().refreshActiveCandles(),
        get().refreshQuotes(tickersToRefresh),
      ]);
    },

    setActiveTicker: async (
      rawTicker: string,
      options?: SetActiveTickerOptions
    ) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      activeCandleRequestId++;
      set({ activeTicker: ticker, error: null });
      const candlePromise = get().refreshActiveCandles({
        includeIntraday: options?.includeIntraday,
      });
      const quotePromise = options?.skipQuoteRefresh
        ? Promise.resolve()
        : get().refreshQuotes([ticker]);
      await Promise.all([candlePromise, quotePromise]);
    },

    setActiveTimeframe: async (rawTimeframe: Timeframe) => {
      const timeframe = TimeframeSchema.parse(rawTimeframe);
      activeCandleRequestId++;
      const { activeTicker, candlesByKey } = get();
      const targetKey = getCandleSeriesKey(activeTicker, timeframe);

      // If switching between Apple Stocks focus scopes (1D, 1W, 1M, 3M, 6M, 1Y)
      // and the full historical daily series is already in memory for this ticker,
      // reuse the loaded history immediately so the chart zooms/focuses without refetching.
      if (PRIMARY_TIMEFRAMES.includes(timeframe)) {
        const existingHistory =
          candlesByKey[targetKey] ??
          PRIMARY_TIMEFRAMES.map(
            (tf) => candlesByKey[getCandleSeriesKey(activeTicker, tf)]
          ).find((arr) => arr && arr.length > 0);

        if (existingHistory && existingHistory.length > 0) {
          set((state) => ({
            activeTimeframe: timeframe,
            error: null,
            isLoadingCandles: false,
            candlesByKey: {
              ...state.candlesByKey,
              [targetKey]: existingHistory,
            },
          }));
          return;
        }
      }

      set({ activeTimeframe: timeframe, error: null });
      await get().refreshActiveCandles();
    },

    refreshActiveCandles: async (options?: RefreshActiveCandlesOptions) => {
      const { activeTicker, activeTimeframe } = get();
      const seriesKey = getCandleSeriesKey(activeTicker, activeTimeframe);
      set({ isLoadingCandles: true, error: null });

      const requestEpoch = providerEpoch;
      const reqId = ++activeCandleRequestId;
      const activeProvider = provider;

      try {
        const primaryPromise = activeProvider.getCandles({
          ticker: activeTicker,
          timeframe: activeTimeframe,
          limit: candleLimit,
        });

        const shouldFetchIntraday =
          Boolean(options?.includeIntraday) ||
          activeTimeframe === '1D';

        const intradayPromise =
          activeTimeframe === '15m'
            ? Promise.resolve([] as OHLCVCandle[])
            : !shouldFetchIntraday
              ? Promise.resolve([] as OHLCVCandle[])
              : activeProvider
                  .getCandles({
                    ticker: activeTicker,
                    timeframe: '15m',
                    limit: 600,
                  })
                  .catch((err) => {
                    console.warn(
                      `[marketStore] Non-blocking intraday fetch warning for ${activeTicker}:`,
                      err
                    );
                    return [] as OHLCVCandle[];
                  });

        const [candles, intradayCandles] = await Promise.all([
          primaryPromise,
          intradayPromise,
        ]);

        if (reqId !== activeCandleRequestId || requestEpoch !== providerEpoch) {
          return [];
        }

        const effectiveIntraday =
          activeTimeframe === '15m' ? candles : intradayCandles;

        set((state) => ({
          candlesByKey: {
            ...state.candlesByKey,
            [seriesKey]: candles,
            ...(effectiveIntraday.length > 0
              ? { [getCandleSeriesKey(activeTicker, '15m')]: effectiveIntraday }
              : {}),
          },
          intradayCandlesByTicker: {
            ...state.intradayCandlesByTicker,
            ...(effectiveIntraday.length > 0
              ? { [activeTicker]: effectiveIntraday }
              : {}),
          },
          isLoadingCandles: false,
        }));
        return candles;
      } catch (err) {
        if (reqId !== activeCandleRequestId || requestEpoch !== providerEpoch) {
          return [];
        }
        const message =
          err instanceof Error ? err.message : 'Failed to load candles';
        set({ isLoadingCandles: false, error: message });
        return [];
      }
    },

    ensureIntradayCandles: async (rawTicker?: string) => {
      const targetTicker = rawTicker
        ? TickerSymbolSchema.parse(rawTicker)
        : get().activeTicker;
      const cached = get().intradayCandlesByTicker[targetTicker];
      if (cached && cached.length > 0) {
        return cached;
      }

      const existingInFlight = inFlightIntradayRequests.get(targetTicker);
      if (existingInFlight) {
        return existingInFlight;
      }

      const requestEpoch = providerEpoch;
      const activeProvider = provider;

      let fetchPromise: Promise<OHLCVCandle[]> | undefined;
      fetchPromise = (async () => {
        try {
          const candles = await activeProvider.getCandles({
            ticker: targetTicker,
            timeframe: '15m',
            limit: 600,
          });
          if (requestEpoch !== providerEpoch) {
            return [];
          }
          if (candles.length > 0) {
            set((state) => ({
              candlesByKey: {
                ...state.candlesByKey,
                [getCandleSeriesKey(targetTicker, '15m')]: candles,
              },
              intradayCandlesByTicker: {
                ...state.intradayCandlesByTicker,
                [targetTicker]: candles,
              },
            }));
          }
          return candles;
        } catch (err) {
          console.warn(
            `[marketStore] Non-blocking intraday fetch warning for ${targetTicker}:`,
            err
          );
          return [];
        } finally {
          if (inFlightIntradayRequests.get(targetTicker) === fetchPromise) {
            inFlightIntradayRequests.delete(targetTicker);
          }
        }
      })();

      inFlightIntradayRequests.set(targetTicker, fetchPromise);
      return fetchPromise;
    },

    refreshQuotes: async (rawTickers: string[]) => {
      const uniqueTickers = Array.from(
        new Set(rawTickers.map((t) => TickerSymbolSchema.parse(t)))
      );
      if (uniqueTickers.length === 0) {
        return;
      }

      const requestEpoch = providerEpoch;
      const quoteReqId = ++activeQuoteRequestId;
      const activeProvider = provider;

      set({ isLoadingQuotes: true });
      try {
        const settled = await Promise.allSettled(
          uniqueTickers.map((t) => activeProvider.getQuote(t))
        );
        if (requestEpoch !== providerEpoch) {
          return;
        }

        const fulfilledQuotes: TickerQuote[] = [];
        let firstError: string | null = null;

        for (const res of settled) {
          if (res.status === 'fulfilled') {
            fulfilledQuotes.push(res.value);
          } else if (!firstError) {
            firstError =
              res.reason instanceof Error
                ? res.reason.message
                : 'Failed to refresh quote';
          }
        }

        set((state) => {
          const nextQuotes = { ...state.quotesByTicker };
          for (const quote of fulfilledQuotes) {
            nextQuotes[quote.ticker] = quote;
          }
          return {
            quotesByTicker: nextQuotes,
            isLoadingQuotes:
              quoteReqId === activeQuoteRequestId ? false : state.isLoadingQuotes,
            error: fulfilledQuotes.length > 0 ? state.error : firstError,
          };
        });
      } catch (err) {
        if (requestEpoch !== providerEpoch) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Failed to refresh quotes';
        set((state) => ({
          isLoadingQuotes:
            quoteReqId === activeQuoteRequestId ? false : state.isLoadingQuotes,
          error: message,
        }));
      }
    },

    searchTickers: async (query: string) => {
      const requestEpoch = providerEpoch;
      const activeProvider = provider;
      try {
        const results = await activeProvider.searchTickers(query);
        if (requestEpoch !== providerEpoch) {
          return [];
        }
        set({ searchResults: results });
        return results;
      } catch {
        if (requestEpoch !== providerEpoch) {
          return [];
        }
        set({ searchResults: [] });
        return [];
      }
    },
  }));
}
