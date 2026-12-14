import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ChartAnnotation } from '../../../core/schemas/annotation';
import type { OHLCVCandle, TickerQuote } from '../../../core/schemas/market';
import { StockDetailSplitPanel } from '../DailySessionSplitView';
import { ChartToolbar } from '../overlays/ChartToolbar';
import { OverlayCanvasCore } from '../overlays/OverlayCanvasCore';
import type { ChartOverlayHostContext } from '../types';

const SAMPLE_CANDLES: OHLCVCandle[] = [
  {
    timestamp: 1700000000,
    open: 495,
    high: 502,
    low: 494,
    close: 500,
    volume: 1200000,
  },
  {
    timestamp: 1700086400,
    open: 500,
    high: 508,
    low: 499,
    close: 506,
    volume: 1400000,
  },
];

const SAMPLE_SPY_QUOTE: TickerQuote = {
  ticker: 'SPY',
  price: 506,
  change: 6,
  changePercent: 1.2,
  high: 508,
  low: 499,
  open: 500,
  previousClose: 500,
  timestamp: 1700086400,
};

const SAMPLE_HOST_CONTEXT: ChartOverlayHostContext = {
  ticker: 'AAPL',
  viewportRevision: 1,
  width: 800,
  height: 500,
  projector: {
    logicalToScreen: () => ({ x: 120, y: 80 }),
    screenToLogical: () => ({ timestamp: 1700086400, price: 200 }),
  },
};

const SAMPLE_ANNOTATIONS: ChartAnnotation[] = [
  {
    id: 'ann-sticker-1',
    ticker: 'AAPL',
    type: 'sticker',
    anchors: [{ timestamp: 1700086400, price: 200 }],
    payload: { markdown: 'Earnings breakout note', color: 'amber' },
    createdAt: 1700086400,
    updatedAt: 1700086400,
  },
];

describe('Milestone 31: Chart Ergonomics & Clickable ETF Holdings (M31-03, M31-04, M31-05, M31-06)', () => {
  it('1. ChartToolbar with compactMinimalist renders icon-only buttons, muted opacity, visibility toggle, and conditional undo', () => {
    const htmlResting = renderToStaticMarkup(
      createElement(ChartToolbar, {
        activeTool: null,
        annotationCount: 2,
        onSelectTool: () => {},
        compactMinimalist: true,
        areAnnotationsHidden: false,
        onToggleAnnotationsHidden: () => {},
        canUndo: false,
        onUndo: () => {},
      })
    );

    expect(htmlResting).toContain('opacity-70');
    expect(htmlResting).toContain('data-testid="toggle-annotations-visibility-btn"');
    expect(htmlResting).not.toContain('data-testid="annotation-undo-btn"');
    expect(htmlResting).not.toContain('>Pointer<');
    expect(htmlResting).not.toContain('>Sticker<');
    expect(htmlResting).not.toContain('>Trendline<');
    expect(htmlResting).toContain('>2<');

    const htmlActiveUndo = renderToStaticMarkup(
      createElement(ChartToolbar, {
        activeTool: 'trendline',
        annotationCount: 2,
        onSelectTool: () => {},
        compactMinimalist: true,
        areAnnotationsHidden: true,
        onToggleAnnotationsHidden: () => {},
        canUndo: true,
        onUndo: () => {},
      })
    );

    expect(htmlActiveUndo).not.toContain('opacity-70');
    expect(htmlActiveUndo).toContain('opacity-100');
    expect(htmlActiveUndo).toContain('data-testid="annotation-undo-btn"');
    expect(htmlActiveUndo).toContain('aria-pressed="true"');
  });

  it('2. OverlayCanvasCore hides annotations and sets data-annotations-hidden="true" when areAnnotationsHidden=true', () => {
    const visibleHtml = renderToStaticMarkup(
      createElement(OverlayCanvasCore, {
        hostContext: SAMPLE_HOST_CONTEXT,
        annotations: SAMPLE_ANNOTATIONS,
        activeTool: null,
        selectedAnnotationId: 'ann-sticker-1',
        areAnnotationsHidden: false,
        onSelectTool: () => {},
        onSelectAnnotation: () => {},
        onAddAnnotation: async () => {},
        onUpdateAnnotation: async () => {},
        onDeleteAnnotation: async () => {},
      })
    );

    expect(visibleHtml).toContain('data-annotations-hidden="false"');
    expect(visibleHtml).toContain('Earnings breakout note');
    expect(visibleHtml).toContain('data-testid="anchor-handle-ann-sticker-1-0"');

    const hiddenHtml = renderToStaticMarkup(
      createElement(OverlayCanvasCore, {
        hostContext: SAMPLE_HOST_CONTEXT,
        annotations: SAMPLE_ANNOTATIONS,
        activeTool: null,
        selectedAnnotationId: 'ann-sticker-1',
        areAnnotationsHidden: true,
        onSelectTool: () => {},
        onSelectAnnotation: () => {},
        onAddAnnotation: async () => {},
        onUpdateAnnotation: async () => {},
        onDeleteAnnotation: async () => {},
      })
    );

    expect(hiddenHtml).toContain('data-annotations-hidden="true"');
    expect(hiddenHtml).not.toContain('Earnings breakout note');
    expect(hiddenHtml).not.toContain('data-testid="anchor-handle-ann-sticker-1-0"');
  });

  it('3. StockDetailSplitPanel renders clickable etf-holding-btn-<TICKER> buttons when onSelectTicker is passed', () => {
    const onSelectTicker = vi.fn();
    const html = renderToStaticMarkup(
      createElement(StockDetailSplitPanel, {
        ticker: 'SPY',
        dailyCandles: SAMPLE_CANDLES,
        intradayCandles: [],
        quote: SAMPLE_SPY_QUOTE,
        quotesByTicker: { SPY: SAMPLE_SPY_QUOTE },
        minimalistMode: true,
        onSelectTicker,
        onClose: () => {},
      })
    );

    expect(html).toContain('data-testid="daily-1d-etf-top-holdings"');
    expect(html).toContain('data-testid="etf-holding-btn-AAPL"');
    expect(html).toContain('title="Open AAPL chart"');
  });
});
