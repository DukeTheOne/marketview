import { describe, expect, it } from 'vitest';
import type {
  CandleQueryOptions,
  MarketDataProvider,
} from '../providers/MarketDataProvider';
import { InMemoryStorageRepository } from '../repositories/InMemoryStorageRepository';
import type {
  OHLCVCandle,
  TickerQuote,
  TickerSearchResult,
} from '../schemas/market';
import {
  garbageCollectWorkspace,
  type WorkspaceBackup,
} from '../serialization/workspaceExport';
import { createMarketStore, getCandleSeriesKey } from '../stores/marketStore';
import { createPreferencesStore } from '../stores/preferencesStore';
import { createWatchlistStore } from '../stores/watchlistStore';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeQuote(ticker: string, price: number): TickerQuote {
  return {
    ticker,
    price,
    change: 1,
    changePercent: 0.5,
    high: price + 2,
    low: price - 2,
    open: price - 1,
    previousClose: price - 1,
    timestamp: 1765000000,
  };
}

function makeCandle(close: number, timestamp = 1765000000): OHLCVCandle {
  return {
    timestamp,
    open: close - 1,
    high: close + 1,
    low: close - 2,
    close,
    volume: 1000,
  };
}

describe('AUD-006: marketStore providerEpoch & activeQuoteRequestId guards', () => {
  it('prevents slow initial provider getQuote, ensureIntradayCandles, and searchTickers from overwriting fastProvider state after setProvider', async () => {
    const slowQuoteAapl = createDeferred<TickerQuote>();
    const slowQuoteNvda = createDeferred<TickerQuote>();
    const slowIntradayNvda = createDeferred<OHLCVCandle[]>();
    const slowSearch = createDeferred<TickerSearchResult[]>();

    const slowProvider: MarketDataProvider = {
      id: 'slow-initial',
      getQuote: async (ticker: string) => {
        if (ticker === 'AAPL') return slowQuoteAapl.promise;
        if (ticker === 'NVDA') return slowQuoteNvda.promise;
        return makeQuote(ticker, 10);
      },
      getCandles: async (options: CandleQueryOptions) => {
        if (options.timeframe === '15m' && options.ticker === 'NVDA') {
          return slowIntradayNvda.promise;
        }
        return [makeCandle(100)];
      },
      searchTickers: async () => slowSearch.promise,
    };

    const fastProvider: MarketDataProvider = {
      id: 'fast-live',
      getQuote: async (ticker: string) => {
        if (ticker === 'AAPL') return makeQuote('AAPL', 250);
        if (ticker === 'NVDA') return makeQuote('NVDA', 145);
        return makeQuote(ticker, 50);
      },
      getCandles: async (options: CandleQueryOptions) => {
        if (options.timeframe === '15m') {
          return [makeCandle(145, 1765000900)];
        }
        return [makeCandle(250, 1765000000)];
      },
      searchTickers: async (query: string) => [
        { ticker: 'FAST', name: `Fast ${query}`, exchange: 'US' },
      ],
    };

    const store = createMarketStore(slowProvider, 'AAPL', '3M');

    // Seed an existing quote for NVDA so setProvider must preserve & refresh existingTickers
    store.setState({
      quotesByTicker: {
        AAPL: makeQuote('AAPL', 100),
        NVDA: makeQuote('NVDA', 90),
      },
      searchResults: [{ ticker: 'OLD', name: 'Old Result', exchange: 'US' }],
      error: 'prior error',
    });

    // Launch slow in-flight requests against slowProvider
    const pendingSlowQuotes = store.getState().refreshQuotes(['AAPL', 'NVDA']);
    const pendingSlowIntraday = store.getState().ensureIntradayCandles('NVDA');
    const pendingSlowSearch = store.getState().searchTickers('NV');

    // Hot-swap to fastProvider while slowProvider requests are still in flight
    await store.getState().setProvider(fastProvider);

    // Verify fastProvider state is populated for both existing tickers (AAPL, NVDA) and active candles
    expect(store.getState().providerId).toBe('fast-live');
    expect(store.getState().error).toBeNull();
    expect(store.getState().searchResults).toEqual([]);
    expect(store.getState().quotesByTicker['AAPL']?.price).toBe(250);
    expect(store.getState().quotesByTicker['NVDA']?.price).toBe(145);
    expect(
      store.getState().candlesByKey[getCandleSeriesKey('AAPL', '3M')]?.[0]?.close
    ).toBe(250);

    // Populate fastProvider intraday candles for NVDA (old inFlightIntradayRequests must have been cleared)
    const fastIntraday = await store.getState().ensureIntradayCandles('NVDA');
    expect(fastIntraday).toEqual([makeCandle(145, 1765000900)]);
    expect(store.getState().intradayCandlesByTicker['NVDA']?.[0]?.close).toBe(145);

    // Fast search
    await store.getState().searchTickers('FAST');
    expect(store.getState().searchResults[0]?.ticker).toBe('FAST');

    // Now resolve ALL stale slowProvider requests AFTER fastProvider completed
    slowQuoteAapl.resolve(makeQuote('AAPL', 99));
    slowQuoteNvda.resolve(makeQuote('NVDA', 88));
    slowIntradayNvda.resolve([makeCandle(88, 1764990000)]);
    slowSearch.resolve([{ ticker: 'STALE', name: 'Stale Result', exchange: 'US' }]);

    await Promise.all([pendingSlowQuotes, pendingSlowIntraday, pendingSlowSearch]);

    // fastProvider data must remain completely untouched
    expect(store.getState().quotesByTicker['AAPL']?.price).toBe(250);
    expect(store.getState().quotesByTicker['NVDA']?.price).toBe(145);
    expect(store.getState().intradayCandlesByTicker['NVDA']?.[0]?.close).toBe(145);
    expect(
      store.getState().candlesByKey[getCandleSeriesKey('NVDA', '15m')]?.[0]?.close
    ).toBe(145);
    expect(store.getState().searchResults).toEqual([
      { ticker: 'FAST', name: 'Fast FAST', exchange: 'US' },
    ]);
  });

  it('keeps isLoadingQuotes true until the newest quote batch completes', async () => {
    const firstBatch = createDeferred<TickerQuote>();
    const secondBatch = createDeferred<TickerQuote>();

    const provider: MarketDataProvider = {
      id: 'batched-provider',
      getQuote: async (ticker: string) => {
        if (ticker === 'AAPL') return firstBatch.promise;
        return secondBatch.promise;
      },
      getCandles: async () => [makeCandle(100)],
      searchTickers: async () => [],
    };

    const store = createMarketStore(provider, 'AAPL', '3M');

    const p1 = store.getState().refreshQuotes(['AAPL']);
    const p2 = store.getState().refreshQuotes(['MSFT']);

    expect(store.getState().isLoadingQuotes).toBe(true);

    // Older batch finishes first; loading must stay true for p2
    firstBatch.resolve(makeQuote('AAPL', 210));
    await p1;
    expect(store.getState().quotesByTicker['AAPL']?.price).toBe(210);
    expect(store.getState().isLoadingQuotes).toBe(true);

    // Newer batch finishes; loading becomes false
    secondBatch.resolve(makeQuote('MSFT', 420));
    await p2;
    expect(store.getState().quotesByTicker['MSFT']?.price).toBe(420);
    expect(store.getState().isLoadingQuotes).toBe(false);
  });
});

describe('AUD-007: watchlistStore.deleteWatchlist boolean result & tombstone integrity', () => {
  it('returns false when deleting the sole remaining watchlist and leaves deletedIds untouched across garbageCollectWorkspace', async () => {
    const nowSec = 1765000000;
    const repo = new InMemoryStorageRepository();
    const watchlistStore = createWatchlistStore(repo, () => nowSec);
    const preferencesStore = createPreferencesStore(repo);

    await watchlistStore.getState().hydrate();
    await preferencesStore.getState().hydrate();

    // Default hydration seeds 2 watchlists; deleting the second one succeeds (returns true)
    const [firstList, secondList] = watchlistStore.getState().watchlists;
    expect(firstList).toBeDefined();
    expect(secondList).toBeDefined();

    const deletedSecond = await watchlistStore.getState().deleteWatchlist(secondList!.id);
    expect(deletedSecond).toBe(true);
    if (deletedSecond) {
      await preferencesStore.getState().recordTombstone(secondList!.id, nowSec);
    }

    expect(watchlistStore.getState().watchlists).toHaveLength(1);
    expect(preferencesStore.getState().preferences.deletedIds).toEqual({
      [secondList!.id]: nowSec,
    });

    // Deleting a non-existent id returns false
    const deletedMissing = await watchlistStore.getState().deleteWatchlist('wl-does-not-exist');
    expect(deletedMissing).toBe(false);

    // Attempting to delete the sole remaining watchlist returns false
    const soleId = watchlistStore.getState().watchlists[0]!.id;
    const deletedSole = await watchlistStore.getState().deleteWatchlist(soleId);
    expect(deletedSole).toBe(false);
    if (deletedSole) {
      await preferencesStore.getState().recordTombstone(soleId, nowSec + 10);
    }

    // Watchlist remains intact and soleId is NOT in deletedIds
    expect(watchlistStore.getState().watchlists).toHaveLength(1);
    expect(watchlistStore.getState().watchlists[0]?.id).toBe(soleId);
    expect(preferencesStore.getState().preferences.deletedIds[soleId]).toBeUndefined();
    expect(preferencesStore.getState().preferences.deletedIds).toEqual({
      [secondList!.id]: nowSec,
    });

    // Passing the workspace through garbageCollectWorkspace preserves the sole watchlist
    const backup: WorkspaceBackup = {
      version: 1,
      exportedAt: nowSec + 20,
      watchlists: watchlistStore.getState().watchlists,
      annotations: [],
      trades: [],
      alerts: [],
      deletedIds: preferencesStore.getState().preferences.deletedIds,
      preferences: preferencesStore.getState().preferences,
    };

    const collected = garbageCollectWorkspace(backup, nowSec + 30);
    expect(collected.watchlists.map((w) => w.id)).toEqual([soleId]);
    expect(collected.deletedIds).toEqual({ [secondList!.id]: nowSec });
  });
});
