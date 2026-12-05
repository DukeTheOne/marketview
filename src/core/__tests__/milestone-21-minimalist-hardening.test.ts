import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTickerDetailedReport as buildReportFromAnalytics,
  extractLatestTradingDaySession as extractSessionFromAnalytics,
} from '../analytics/tickerReport';
import {
  findNearestHoverPoint,
  type ProjectedHoverPoint,
} from '../indicators/technicalIndicators';
import {
  YAHOO_PROXY_TIMEOUT_MS,
  YahooFinanceProvider,
  resetYahooProxyState,
} from '../providers/YahooFinanceProvider';
import {
  buildTickerDetailedReport as buildReportFromSchemas,
  extractLatestTradingDaySession as extractSessionFromSchemas,
  type OHLCVCandle,
  type TickerQuote,
} from '../schemas/market';

function generateDailyCandles(
  count: number,
  basePrice = 150,
  startEpochSec = 1729728000
): OHLCVCandle[] {
  const candles: OHLCVCandle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i += 1) {
    const timestamp = startEpochSec + i * 86400;
    const open = price;
    const close = Math.round((price + (i % 2 === 0 ? 1.5 : -0.75)) * 100) / 100;
    const high = Math.max(open, close) + 1.2;
    const low = Math.min(open, close) - 1.1;
    candles.push({
      timestamp,
      open,
      high,
      low,
      close,
      volume: 12_000_000 + i * 100_000,
    });
    price = close;
  }
  return candles;
}

describe('Milestone 21: Core Reliability, Analytics & Performance Hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetYahooProxyState();
  });

  describe('1. Honest ETF Estimation Metadata & Modular Analytics Split', () => {
    it('exports identical function references from both core/analytics/tickerReport and core/schemas/market', () => {
      expect(extractSessionFromAnalytics).toBe(extractSessionFromSchemas);
      expect(buildReportFromAnalytics).toBe(buildReportFromSchemas);
    });

    it('resolves BRK.B metadata accurately from fixed STOCK_CATALOG', () => {
      const candles = generateDailyCandles(30, 450);
      const report = buildReportFromAnalytics('BRK.B', candles);

      expect(report).not.toBeNull();
      expect(report?.ticker).toBe('BRK.B');
      expect(report?.instrumentType).toBe('stock');
      expect(report?.name).toBe('Berkshire Hathaway Inc.');
      expect(report?.exchange).toBe('NYSE');
    });

    it('marks modeled ETF breadth as isEstimated=true and differentiates live-quoted vs estimated holdings', () => {
      const candles = generateDailyCandles(30, 500);
      const msftQuote: TickerQuote = {
        ticker: 'MSFT',
        price: 432.1,
        change: 5.2,
        changePercent: 1.22,
        high: 434.0,
        low: 427.0,
        open: 428.0,
        previousClose: 426.9,
        timestamp: 1729728000,
      };

      const report = buildReportFromAnalytics('SPY', candles, [], undefined, {
        MSFT: msftQuote,
      });

      expect(report).not.toBeNull();
      expect(report?.etfBreadth).not.toBeNull();
      if (!report?.etfBreadth) return;

      expect(report.etfBreadth.isEstimated).toBe(true);

      const msftHolding = report.etfBreadth.topHoldings.find((h) => h.ticker === 'MSFT');
      const aaplHolding = report.etfBreadth.topHoldings.find((h) => h.ticker === 'AAPL');

      expect(msftHolding).toBeDefined();
      expect(msftHolding?.changePercent).toBe(1.22);
      expect(msftHolding?.isEstimated).toBe(false);

      expect(aaplHolding).toBeDefined();
      expect(aaplHolding?.isEstimated).toBe(true);
    });
  });

  describe('2. YahooFinanceProvider Resilient Proxy Error Classification', () => {
    it('defines YAHOO_PROXY_TIMEOUT_MS as 5000ms', () => {
      expect(YAHOO_PROXY_TIMEOUT_MS).toBe(5000);
    });

    it('does NOT permanently disable /api/yahoo/* on transient 502 or timeout errors', async () => {
      resetYahooProxyState();

      const validQuotePayload = {
        chart: {
          result: [
            {
              meta: {
                symbol: 'AAPL',
                regularMarketPrice: 225.5,
                chartPreviousClose: 223.0,
                regularMarketTime: 1729728000,
              },
              indicators: { quote: [{}] },
            },
          ],
          error: null,
        },
      };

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
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => validQuotePayload,
        } as unknown as Response);

      const provider = new YahooFinanceProvider(undefined, '/api/yahoo');

      // 1. Transient 502 fails without tripping localProxyDisabled
      await expect(provider.getQuote('AAPL')).rejects.toThrow('HTTP 502');
      // 2. Transient timeout fails without tripping localProxyDisabled
      await expect(provider.getQuote('AAPL')).rejects.toThrow('Aborted');
      // 3. Subsequent request still hits /api/yahoo/ and recovers!
      const quote = await provider.getQuote('AAPL');
      expect(quote.price).toBe(225.5);
      expect(fetchSpy).toHaveBeenCalledTimes(3);
    });

    it('permanently disables /api/yahoo/* on static-host 404 or text/html responses until reset', async () => {
      resetYahooProxyState();

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          headers: new Headers({ 'content-type': 'text/plain' }),
        } as unknown as Response);

      const provider = new YahooFinanceProvider(undefined, '/api/yahoo');

      await expect(provider.getQuote('AAPL')).rejects.toThrow('HTTP 404');
      await expect(provider.getQuote('AAPL')).rejects.toThrow(
        'Yahoo Finance local proxy (/api/yahoo) is disabled or unavailable.'
      );
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Reset and test HTML fallback
      resetYahooProxyState();
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      } as unknown as Response);

      await expect(provider.getQuote('MSFT')).rejects.toThrow('HTML response received');
      await expect(provider.getQuote('MSFT')).rejects.toThrow(
        'Yahoo Finance local proxy (/api/yahoo) is disabled or unavailable.'
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('3. findNearestHoverPoint O(log N) Binary Search Parity', () => {
    it('matches linear scan identically across 1,500 monotonic points including edges, midpoints, duplicates, and out-of-range', () => {
      const points: ProjectedHoverPoint[] = Array.from({ length: 1500 }, (_, i) => ({
        x: i === 501 ? 500 * 3 : i * 3, // include one duplicate x to test tie-break
        y: 100 + (i % 50),
        price: 150 + i * 0.1,
        timestamp: 1700000000 + i * 900,
        source: 'price_15m',
      }));

      const probeXs = [
        -200,
        -120,
        -119.9,
        0,
        1.4,
        1.5,
        1.6,
        1500,
        1501.5,
        2999,
        4497,
        4550,
        4617,
        4617.1,
        5000,
      ];

      for (const cursorX of probeXs) {
        const linear = findNearestHoverPoint(cursorX, points, 120, false);
        const binary = findNearestHoverPoint(cursorX, points, 120, true);
        expect(binary).toEqual(linear);
      }
    });
  });

  describe('4. Production Server Quote TTL Alignment', () => {
    it('caches YahooFinanceProvider quote queries (range=5d & interval=1d) with QUOTE_TTL_MS (10s)', async () => {
      const moduleUrl = pathToFileURL(
        path.join(process.cwd(), 'scripts/prod-server.mjs')
      ).href;
      const prodServer = (await import(moduleUrl)) as {
        QUOTE_TTL_MS: number;
        CANDLE_TTL_MS: number;
        getYahooCacheTtlMs: (upstreamPath: string) => number;
      };

      expect(
        prodServer.getYahooCacheTtlMs(
          '/v8/finance/chart/AAPL?interval=1d&range=5d'
        )
      ).toBe(prodServer.QUOTE_TTL_MS);

      expect(
        prodServer.getYahooCacheTtlMs(
          '/v8/finance/chart/AAPL?interval=1d&range=2y'
        )
      ).toBe(prodServer.CANDLE_TTL_MS);
    });
  });
});
