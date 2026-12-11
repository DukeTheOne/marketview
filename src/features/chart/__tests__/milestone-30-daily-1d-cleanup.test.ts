import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OHLCVCandle } from '../../../core/schemas/market';
import { DailySessionSplitView } from '../DailySessionSplitView';

function generateDailyCandles(
  count: number,
  basePrice: number,
  startEpochSec = 1729728000
): OHLCVCandle[] {
  const candles: OHLCVCandle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i++) {
    const timestamp = startEpochSec + i * 86400;
    const open = price;
    const close = Math.round((price + (i % 2 === 0 ? 2.5 : -1.5)) * 100) / 100;
    const high = Math.max(open, close) + 1.5;
    const low = Math.min(open, close) - 1.2;
    candles.push({
      timestamp,
      open,
      high,
      low,
      close,
      volume: 10_000_000 + i * 500_000,
    });
    price = close;
  }
  return candles;
}

describe('Milestone 30 TWK-003: DailySessionSplitView Minimalist Cleanup', () => {
  it('renders quiet daily-1d-session-caption with UTC date and omits back button, badge, and duplicate ticker header when minimalistMode={true}', () => {
    const dailyCandles = generateDailyCandles(10, 180);
    const latestCandle = dailyCandles[dailyCandles.length - 1]!;
    const priorCandle = dailyCandles[dailyCandles.length - 2]!;
    const expectedDateUtc = new Date(latestCandle.timestamp * 1000)
      .toISOString()
      .slice(0, 10);

    const htmlWithSplit = renderToStaticMarkup(
      createElement(DailySessionSplitView, {
        ticker: 'AAPL',
        dailyCandles,
        minimalistMode: true,
        showSplitPanel: true,
        onBackToHistoricalChart: vi.fn(),
      })
    );

    expect(htmlWithSplit).toContain('data-testid="daily-1d-session-caption"');
    expect(htmlWithSplit).toContain(`1D Session · ${expectedDateUtc}`);
    expect(htmlWithSplit).toContain(`Prev Close $${priorCandle.close.toFixed(2)}`);
    expect(htmlWithSplit).not.toContain('data-testid="daily-1d-back-btn"');
    expect(htmlWithSplit).not.toContain('← Historical Chart');
    expect(htmlWithSplit).not.toContain('Latest Trading Day (1D)');

    // Also verifies minimalistMode={true} is forwarded to StockDetailSplitPanel (<= 400 bars omits Historical Range)
    expect(htmlWithSplit).toContain('data-testid="daily-1d-report-pane"');
    expect(htmlWithSplit).not.toContain('data-testid="daily-1d-report-history-high-card"');

    // Without the right split panel, the chart pane header itself omits the redundant ticker heading
    const htmlChartOnly = renderToStaticMarkup(
      createElement(DailySessionSplitView, {
        ticker: 'AAPL',
        dailyCandles,
        minimalistMode: true,
        showSplitPanel: false,
        onBackToHistoricalChart: vi.fn(),
      })
    );

    expect(htmlChartOnly).toContain('data-testid="daily-1d-session-caption"');
    expect(htmlChartOnly).not.toContain('>AAPL<');
    expect(htmlChartOnly).not.toContain('Latest Trading Day (1D)');
    expect(htmlChartOnly).not.toContain('data-testid="daily-1d-back-btn"');
  });

  it('preserves daily-1d-back-btn and full header markup when minimalistMode is false or omitted', () => {
    const dailyCandles = generateDailyCandles(10, 180);

    const htmlDefault = renderToStaticMarkup(
      createElement(DailySessionSplitView, {
        ticker: 'NVDA',
        dailyCandles,
        onBackToHistoricalChart: vi.fn(),
      })
    );

    expect(htmlDefault).toContain('data-testid="daily-1d-back-btn"');
    expect(htmlDefault).toContain('← Historical Chart');
    expect(htmlDefault).toContain('Latest Trading Day (1D)');
    expect(htmlDefault).toContain('NVDA');
    expect(htmlDefault).not.toContain('data-testid="daily-1d-session-caption"');

    const htmlExplicitFalse = renderToStaticMarkup(
      createElement(DailySessionSplitView, {
        ticker: 'NVDA',
        dailyCandles,
        minimalistMode: false,
        onBackToHistoricalChart: vi.fn(),
      })
    );

    expect(htmlExplicitFalse).toContain('data-testid="daily-1d-back-btn"');
    expect(htmlExplicitFalse).toContain('← Historical Chart');
    expect(htmlExplicitFalse).toContain('Latest Trading Day (1D)');
    expect(htmlExplicitFalse).not.toContain('data-testid="daily-1d-session-caption"');
  });

  it('keeps the empty-state recovery daily-1d-back-btn intact when dailyCandles is empty even in minimalistMode={true}', () => {
    const html = renderToStaticMarkup(
      createElement(DailySessionSplitView, {
        ticker: 'TSLA',
        dailyCandles: [],
        minimalistMode: true,
        onBackToHistoricalChart: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="daily-1d-empty-state"');
    expect(html).toContain('No trading session data available for TSLA');
    expect(html).toContain('data-testid="daily-1d-back-btn"');
    expect(html).toContain('← Back to Historical Chart');
  });
});
