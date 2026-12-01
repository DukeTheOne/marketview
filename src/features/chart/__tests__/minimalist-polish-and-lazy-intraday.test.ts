import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { type IndicatorId } from '../../../core/indicators/technicalIndicators';
import {
  type CandleQueryOptions,
  type MarketDataProvider,
} from '../../../core/providers/MarketDataProvider';
import {
  type OHLCVCandle,
  type TickerQuote,
} from '../../../core/schemas/market';
import { type Watchlist } from '../../../core/schemas/watchlist';
import { createMarketStore } from '../../../core/stores/marketStore';
import { ChartContainer } from '../ChartContainer';
import { IndicatorToolbar } from '../IndicatorToolbar';
import { TopHeaderBar } from '../../../ui/layout/TopHeaderBar';
import { WatchlistSidebar } from '../../../ui/watchlist/WatchlistSidebar';

function generateSampleCandles(count: number, basePrice = 150): OHLCVCandle[] {
  const candles: OHLCVCandle[] = [];
  let price = basePrice;
  const startEpochSec = 1700000000;
  for (let i = 0; i < count; i += 1) {
    const timestamp = startEpochSec + i * 86400;
    const open = price;
    const close = price + (i % 2 === 0 ? 1 : -1);
    const high = Math.max(open, close) + 2;
    const low = Math.min(open, close) - 2;
    candles.push({
      timestamp,
      open,
      high,
      low,
      close,
      volume: 1_000_000 + i * 50_000,
    });
    price = close;
  }
  return candles;
}

const SAMPLE_QUOTE: TickerQuote = {
  ticker: 'AAPL',
  price: 220.5,
  change: 2.1,
  changePercent: 0.96,
  high: 222.0,
  low: 219.0,
  open: 219.5,
  previousClose: 218.4,
  timestamp: 1700086400,
};

const SAMPLE_WATCHLIST_1: Watchlist = {
  id: 'wl-tech',
  name: 'Tech Giants',
  tickers: ['AAPL', 'MSFT', 'NVDA'],
  createdAt: 1700000000,
  updatedAt: 1700000000,
};

const SAMPLE_WATCHLIST_2: Watchlist = {
  id: 'wl-crypto',
  name: 'Crypto & Semis',
  tickers: ['COIN', 'NVDA', 'AMD'],
  createdAt: 1700000000,
  updatedAt: 1700000000,
};

function createMockProvider(id = 'mock-provider'): MarketDataProvider {
  return {
    id,
    getQuote: vi.fn().mockImplementation(async (ticker: string) => ({
      ...SAMPLE_QUOTE,
      ticker,
    })),
    getCandles: vi.fn().mockImplementation(async (opts: CandleQueryOptions) => {
      return generateSampleCandles(opts.limit ?? 30);
    }),
    searchTickers: vi.fn().mockResolvedValue([]),
  };
}

describe('Milestone 20: Minimalist Polish, Lazy Intraday & Logic Hardening', () => {
  describe('1. MarketStore Lazy Intraday Loading & Deduplication', () => {
    it('refreshActiveCandles() on historical timeframe (3M) does NOT fetch 15m intraday candles', async () => {
      const mockProvider = createMockProvider();
      const store = createMarketStore(mockProvider, 'AAPL', '3M', 365);

      vi.mocked(mockProvider.getCandles).mockClear();
      await store.getState().refreshActiveCandles();

      // Only daily candles should be fetched
      expect(mockProvider.getCandles).toHaveBeenCalledTimes(1);
      expect(mockProvider.getCandles).toHaveBeenCalledWith(
        expect.objectContaining({
          ticker: 'AAPL',
          timeframe: '3M',
        })
      );

      // Verify no 15m intraday request was made
      const timeframesRequested = vi.mocked(mockProvider.getCandles).mock.calls.map(
        (call) => (call[0] as CandleQueryOptions).timeframe
      );
      expect(timeframesRequested).not.toContain('15m');
    });

    it('refreshActiveCandles({ includeIntraday: true }) on 3M timeframe DOES fetch 15m intraday candles', async () => {
      const mockProvider = createMockProvider();
      const store = createMarketStore(mockProvider, 'AAPL', '3M', 365);

      vi.mocked(mockProvider.getCandles).mockClear();
      await store.getState().refreshActiveCandles({ includeIntraday: true });

      expect(mockProvider.getCandles).toHaveBeenCalledTimes(2);
      const timeframesRequested = vi.mocked(mockProvider.getCandles).mock.calls.map(
        (call) => (call[0] as CandleQueryOptions).timeframe
      );
      expect(timeframesRequested).toContain('3M');
      expect(timeframesRequested).toContain('15m');
      expect(store.getState().intradayCandlesByTicker['AAPL']).toBeDefined();
    });

    it('refreshActiveCandles() on 1D timeframe automatically fetches 15m intraday candles', async () => {
      const mockProvider = createMockProvider();
      const store = createMarketStore(mockProvider, 'AAPL', '1D', 365);

      vi.mocked(mockProvider.getCandles).mockClear();
      await store.getState().refreshActiveCandles();

      const timeframesRequested = vi.mocked(mockProvider.getCandles).mock.calls.map(
        (call) => (call[0] as CandleQueryOptions).timeframe
      );
      expect(timeframesRequested).toContain('15m');
      expect(store.getState().intradayCandlesByTicker['AAPL']).toBeDefined();
    });

    it('ensureIntradayCandles() fetches on demand, caches in memory, and deduplicates subsequent calls', async () => {
      const mockProvider = createMockProvider();
      const store = createMarketStore(mockProvider, 'NVDA', '3M', 365);

      vi.mocked(mockProvider.getCandles).mockClear();

      // 1. Initial call fetches 15m candles
      const firstResult = await store.getState().ensureIntradayCandles('NVDA');
      expect(firstResult.length).toBeGreaterThan(0);
      expect(mockProvider.getCandles).toHaveBeenCalledTimes(1);
      expect(mockProvider.getCandles).toHaveBeenCalledWith(
        expect.objectContaining({
          ticker: 'NVDA',
          timeframe: '15m',
        })
      );
      expect(store.getState().intradayCandlesByTicker['NVDA']).toEqual(firstResult);

      // 2. Second call returns cached candles without calling provider again
      vi.mocked(mockProvider.getCandles).mockClear();
      const secondResult = await store.getState().ensureIntradayCandles('NVDA');
      expect(secondResult).toBe(firstResult);
      expect(mockProvider.getCandles).not.toHaveBeenCalled();

      // 3. Concurrent calls coalesce into a single provider request
      vi.mocked(mockProvider.getCandles).mockClear();
      const [resA, resB, resC] = await Promise.all([
        store.getState().ensureIntradayCandles('TSLA'),
        store.getState().ensureIntradayCandles('TSLA'),
        store.getState().ensureIntradayCandles('TSLA'),
      ]);
      expect(resA.length).toBeGreaterThan(0);
      expect(resB).toEqual(resA);
      expect(resC).toEqual(resA);
      expect(mockProvider.getCandles).toHaveBeenCalledTimes(1);
    });

    it('setActiveTicker() with skipQuoteRefresh: true does not call provider.getQuote()', async () => {
      const mockProvider = createMockProvider();
      const store = createMarketStore(mockProvider, 'AAPL', '3M', 365);

      vi.mocked(mockProvider.getQuote).mockClear();
      await store.getState().setActiveTicker('MSFT', { skipQuoteRefresh: true });

      expect(store.getState().activeTicker).toBe('MSFT');
      expect(mockProvider.getQuote).not.toHaveBeenCalled();

      // When called without skipQuoteRefresh, getQuote is invoked
      vi.mocked(mockProvider.getQuote).mockClear();
      await store.getState().setActiveTicker('GOOGL');
      expect(store.getState().activeTicker).toBe('GOOGL');
      expect(mockProvider.getQuote).toHaveBeenCalledWith('GOOGL');
    });
  });

  describe('2. IndicatorToolbar Collapsible Secondary Group', () => {
    const defaultSummary = {
      sma20: null,
      ema50: null,
      vwap: null,
      rsi14: null,
      bb20: null,
      latestVolume: null,
      latestPrice: null,
    };

    it('renders all secondary indicators and no toggle when collapsibleSecondary is false', () => {
      const html = renderToStaticMarkup(
        createElement(IndicatorToolbar, {
          activeIndicators: ['CANDLES', 'VOLUME'],
          onToggleIndicator: vi.fn(),
          summary: defaultSummary,
          collapsibleSecondary: false,
        })
      );

      // Primary buttons
      expect(html).toContain('data-testid="indicator-toggle-CANDLES"');
      expect(html).toContain('data-testid="indicator-toggle-VOLUME"');

      // Secondary overlay buttons are all present
      expect(html).toContain('data-testid="indicator-toggle-SMA_20"');
      expect(html).toContain('data-testid="indicator-toggle-EMA_50"');
      expect(html).toContain('data-testid="indicator-toggle-VWAP"');
      expect(html).toContain('data-testid="indicator-toggle-BB_20"');
      expect(html).toContain('data-testid="indicator-rsi-badge"');

      // Collapse toggle button is not present
      expect(html).not.toContain('data-testid="indicator-more-toggle"');
    });

    it('hides inactive secondary indicators behind + Overlays toggle when collapsibleSecondary is true', () => {
      const html = renderToStaticMarkup(
        createElement(IndicatorToolbar, {
          activeIndicators: ['CANDLES', 'VOLUME'],
          onToggleIndicator: vi.fn(),
          summary: defaultSummary,
          collapsibleSecondary: true,
        })
      );

      // Primary buttons are present
      expect(html).toContain('data-testid="indicator-toggle-CANDLES"');
      expect(html).toContain('data-testid="indicator-toggle-VOLUME"');

      // Inactive secondary buttons are collapsed/hidden
      expect(html).not.toContain('data-testid="indicator-toggle-SMA_20"');
      expect(html).not.toContain('data-testid="indicator-toggle-EMA_50"');
      expect(html).not.toContain('data-testid="indicator-toggle-VWAP"');
      expect(html).not.toContain('data-testid="indicator-toggle-BB_20"');
      expect(html).not.toContain('data-testid="indicator-rsi-badge"');

      // + Overlays toggle button is rendered
      expect(html).toContain('data-testid="indicator-more-toggle"');
      expect(html).toContain('+ Overlays');
    });

    it('renders active secondary indicators even when collapsibleSecondary is true and unexpanded', () => {
      const html = renderToStaticMarkup(
        createElement(IndicatorToolbar, {
          activeIndicators: ['CANDLES', 'VOLUME', 'SMA_20', 'BB_20'] as IndicatorId[],
          onToggleIndicator: vi.fn(),
          summary: defaultSummary,
          collapsibleSecondary: true,
        })
      );

      // Active secondary buttons remain visible
      expect(html).toContain('data-testid="indicator-toggle-SMA_20"');
      expect(html).toContain('data-testid="indicator-toggle-BB_20"');

      // Inactive ones remain hidden
      expect(html).not.toContain('data-testid="indicator-toggle-EMA_50"');
      expect(html).not.toContain('data-testid="indicator-toggle-VWAP"');
      expect(html).not.toContain('data-testid="indicator-rsi-badge"');

      // Toggle pill is still present to allow expanding remaining inactive overlays
      expect(html).toContain('data-testid="indicator-more-toggle"');
    });

    it('positions toolbar at top-3 left-3 when compactTopPosition is true', () => {
      const html = renderToStaticMarkup(
        createElement(IndicatorToolbar, {
          activeIndicators: ['CANDLES', 'VOLUME'],
          onToggleIndicator: vi.fn(),
          summary: defaultSummary,
          compactTopPosition: true,
        })
      );

      expect(html).toContain('top-3 left-3');
      expect(html).not.toContain('top-14 left-4');
    });
  });

  describe('3. ChartContainer Watermark Toggle', () => {
    const candles = generateSampleCandles(10, 150);

    it('omits background watermark ticker when showWatermark is false', () => {
      const html = renderToStaticMarkup(
        createElement(ChartContainer, {
          ticker: 'NVDA',
          timeframe: '3M',
          candles,
          showWatermark: false,
        })
      );

      // Chart pane exists
      expect(html).toContain('data-testid="chart-pane"');

      // Watermark with ticker and bar count is omitted
      expect(html).not.toContain('10 bars');
      expect(html).not.toContain('pointer-events-none select-none');
    });

    it('renders background watermark ticker when showWatermark is true', () => {
      const html = renderToStaticMarkup(
        createElement(ChartContainer, {
          ticker: 'NVDA',
          timeframe: '3M',
          candles,
          showWatermark: true,
        })
      );

      expect(html).toContain('data-testid="chart-pane"');
      expect(html).toContain('NVDA');
      expect(html).toContain('10 bars');
    });
  });

  describe('4. WatchlistSidebar Single-Watchlist Inline Title & Row Simplification', () => {
    it('renders inline title instead of select dropdown when only 1 watchlist exists', () => {
      const html = renderToStaticMarkup(
        createElement(WatchlistSidebar, {
          watchlists: [SAMPLE_WATCHLIST_1],
          activeWatchlistId: SAMPLE_WATCHLIST_1.id,
          activeTicker: 'AAPL',
          quotesByTicker: { AAPL: SAMPLE_QUOTE },
          onSelectWatchlist: vi.fn(),
          onCreateWatchlist: vi.fn(),
          onRenameWatchlist: vi.fn(),
          onDeleteWatchlist: vi.fn(),
          onAddTicker: vi.fn(),
          onRemoveTicker: vi.fn(),
          onSelectTicker: vi.fn(),
          isCollapsed: false,
        })
      );

      // Inline title rendered with name and count
      expect(html).toContain('data-testid="watchlist-inline-title"');
      expect(html).toContain('Tech Giants');
      expect(html).toContain('(3)');

      // Dropdown select is NOT rendered
      expect(html).not.toContain('data-testid="watchlist-select"');
    });

    it('renders select dropdown when more than 1 watchlist exists', () => {
      const html = renderToStaticMarkup(
        createElement(WatchlistSidebar, {
          watchlists: [SAMPLE_WATCHLIST_1, SAMPLE_WATCHLIST_2],
          activeWatchlistId: SAMPLE_WATCHLIST_1.id,
          activeTicker: 'AAPL',
          quotesByTicker: { AAPL: SAMPLE_QUOTE },
          onSelectWatchlist: vi.fn(),
          onCreateWatchlist: vi.fn(),
          onRenameWatchlist: vi.fn(),
          onDeleteWatchlist: vi.fn(),
          onAddTicker: vi.fn(),
          onRemoveTicker: vi.fn(),
          onSelectTicker: vi.fn(),
          isCollapsed: false,
        })
      );

      // Dropdown select IS rendered
      expect(html).toContain('data-testid="watchlist-select"');
      expect(html).not.toContain('data-testid="watchlist-inline-title"');
    });

    it('does not render redundant O ... PC ... sub-line when quote is loaded', () => {
      const html = renderToStaticMarkup(
        createElement(WatchlistSidebar, {
          watchlists: [SAMPLE_WATCHLIST_1],
          activeWatchlistId: SAMPLE_WATCHLIST_1.id,
          activeTicker: 'AAPL',
          quotesByTicker: { AAPL: SAMPLE_QUOTE },
          onSelectWatchlist: vi.fn(),
          onCreateWatchlist: vi.fn(),
          onRenameWatchlist: vi.fn(),
          onDeleteWatchlist: vi.fn(),
          onAddTicker: vi.fn(),
          onRemoveTicker: vi.fn(),
          onSelectTicker: vi.fn(),
          isCollapsed: false,
        })
      );

      // AAPL row contains price and change percent
      expect(html).toContain('$220.50');
      expect(html).toContain('+0.96%');

      // Does NOT contain open / prev close clutter
      expect(html).not.toContain('O 219.50');
      expect(html).not.toContain('PC 218.40');
    });
  });

  describe('5. TopHeaderBar 1D Active Mode & Minimalist Header', () => {
    it('applies data-active-view="true" and active styling to 1D button when activeViewMode is daily_1d', () => {
      const html = renderToStaticMarkup(
        createElement(TopHeaderBar, {
          activeTicker: 'AAPL',
          activeTimeframe: '1D',
          activeViewMode: 'daily_1d',
          quote: SAMPLE_QUOTE,
          providerId: 'demo',
          isLoading: false,
          onSelectTimeframe: vi.fn(),
          onRefresh: vi.fn(),
        })
      );

      expect(html).toContain('data-testid="timeframe-btn-1D"');
      expect(html).toContain('data-active-view="true"');
      expect(html).toContain('bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40');
    });

    it('does NOT apply data-active-view to 1D button when activeViewMode is historical', () => {
      const html = renderToStaticMarkup(
        createElement(TopHeaderBar, {
          activeTicker: 'AAPL',
          activeTimeframe: '3M',
          activeViewMode: 'historical',
          quote: SAMPLE_QUOTE,
          providerId: 'demo',
          isLoading: false,
          onSelectTimeframe: vi.fn(),
          onRefresh: vi.fn(),
        })
      );

      expect(html).toContain('data-testid="timeframe-btn-1D"');
      expect(html).not.toContain('data-active-view="true"');
    });

    it('does not render Add Free API Key CTA button in header chrome', () => {
      const html = renderToStaticMarkup(
        createElement(TopHeaderBar, {
          activeTicker: 'AAPL',
          activeTimeframe: '3M',
          quote: SAMPLE_QUOTE,
          providerId: 'demo',
          providerMode: 'demo',
          isLoading: false,
          onSelectTimeframe: vi.fn(),
          onRefresh: vi.fn(),
        })
      );

      expect(html).not.toContain('Add Free API Key');
    });
  });
});
