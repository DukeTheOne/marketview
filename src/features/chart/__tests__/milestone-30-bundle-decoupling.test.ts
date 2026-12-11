import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PriceAlert } from '../../../core/schemas/alert';
import type { ChartAnnotation, LogicalAnchor } from '../../../core/schemas/annotation';
import { OverlayCanvasCore } from '../overlays/OverlayCanvasCore';
import { overlayPluginRegistry } from '../overlays/registry';
import type { ChartOverlayHostContext } from '../types';

function createMockHostContext(ticker = 'AAPL'): ChartOverlayHostContext {
  return {
    ticker,
    viewportRevision: 1,
    width: 960,
    height: 540,
    projector: {
      logicalToScreen: (anchor: LogicalAnchor) => ({
        x: Math.round((anchor.timestamp - 1711300000) / 100),
        y: Math.round(500 - anchor.price),
      }),
      screenToLogical: (point: { x: number; y: number }) => ({
        timestamp: 1711300000 + point.x * 100,
        price: 500 - point.y,
      }),
      priceToCoordinate: (price: number) => Math.round(500 - price),
    },
  };
}

describe('Milestone 30 (TWK-007): OverlayCanvas Bundle Decoupling', () => {
  it('verifies OverlayCanvasCore.tsx has zero imports of PriceAlertLinesLayer, FibonacciPlugin, or TradeMarkerPlugin and registers StickerPlugin + TrendlinePlugin', () => {
    const corePath = path.resolve(
      process.cwd(),
      'src/features/chart/overlays/OverlayCanvasCore.tsx'
    );
    const coreSource = fs.readFileSync(corePath, 'utf8');

    expect(coreSource).not.toContain('PriceAlertLinesLayer');
    expect(coreSource).not.toContain('FibonacciPlugin');
    expect(coreSource).not.toContain('TradeMarkerPlugin');
    expect(coreSource).not.toContain('fib-level-');

    expect(coreSource).toContain("import './plugins/StickerPlugin';");
    expect(coreSource).toContain("import './plugins/TrendlinePlugin';");

    // Importing OverlayCanvasCore registers sticker & trendline without registering fibonacci/trade_marker
    expect(overlayPluginRegistry.get('sticker')).toBeDefined();
    expect(overlayPluginRegistry.get('trendline')).toBeDefined();
    expect(overlayPluginRegistry.get('fibonacci')).toBeUndefined();
    expect(overlayPluginRegistry.get('trade_marker')).toBeUndefined();
  });

  it('OverlayCanvasCore renders sticker and trendline annotations cleanly when alerts are omitted', () => {
    const hostContext = createMockHostContext('NVDA');
    const annotations: ChartAnnotation[] = [
      {
        id: 'sticker-core-1',
        ticker: 'NVDA',
        type: 'sticker',
        anchors: [{ timestamp: 1711320000, price: 130.5 }],
        payload: {
          markdown: 'Support bounce zone',
          color: 'emerald',
          isExpanded: true,
        },
        createdAt: 1711350000,
        updatedAt: 1711350000,
      },
      {
        id: 'trend-core-1',
        ticker: 'NVDA',
        type: 'trendline',
        anchors: [
          { timestamp: 1711310000, price: 120.0 },
          { timestamp: 1711340000, price: 145.0 },
        ],
        payload: {
          color: '#38bdf8',
          lineWidth: 2,
          lineStyle: 'solid',
          extendRight: false,
          showLabel: true,
        },
        createdAt: 1711350000,
        updatedAt: 1711350000,
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(OverlayCanvasCore, {
        hostContext,
        annotations,
        activeTool: null,
        selectedAnnotationId: null,
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn().mockResolvedValue(undefined),
        onUpdateAnnotation: vi.fn().mockResolvedValue(undefined),
        onDeleteAnnotation: vi.fn().mockResolvedValue(undefined),
      })
    );

    expect(html).toContain('overlay-canvas-root');
    expect(html).toContain('Support bounce zone');
    expect(html).toContain('$130.50');
    expect(html).toContain('+$25.00 (+20.83%)');
    expect(html).not.toContain('price-alert-lines-layer');
  });

  it('legacy OverlayCanvas wrapper still registers fibonacci & trade_marker and renders PriceAlertLinesLayer when alerts are provided', async () => {
    const { OverlayCanvas } = await import('../overlays/OverlayCanvas');

    expect(overlayPluginRegistry.get('fibonacci')).toBeDefined();
    expect(overlayPluginRegistry.get('trade_marker')).toBeDefined();

    const hostContext = createMockHostContext('NVDA');
    const alerts: PriceAlert[] = [
      {
        id: 'alert-legacy-1',
        ticker: 'NVDA',
        condition: 'CROSSING_UP',
        targetPrice: 155.25,
        status: 'ACTIVE',
        createdAt: 1711350000,
        note: 'Breakout watch',
      },
    ];
    const annotations: ChartAnnotation[] = [
      {
        id: 'fib-legacy-1',
        ticker: 'NVDA',
        type: 'fibonacci',
        anchors: [
          { timestamp: 1711310000, price: 115.0 },
          { timestamp: 1711340000, price: 150.0 },
        ],
        payload: {
          color: '#a855f7',
          showPrices: true,
        },
        createdAt: 1711350000,
        updatedAt: 1711350000,
      },
      {
        id: 'trade-legacy-1',
        ticker: 'NVDA',
        type: 'trade_marker',
        anchors: [{ timestamp: 1711325000, price: 132.0 }],
        payload: {
          side: 'BUY',
          price: 132.0,
          quantity: 50,
          setupTag: 'Breakout',
          notes: '',
        },
        createdAt: 1711350000,
        updatedAt: 1711350000,
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(OverlayCanvas, {
        hostContext,
        annotations,
        activeTool: null,
        selectedAnnotationId: null,
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn().mockResolvedValue(undefined),
        onUpdateAnnotation: vi.fn().mockResolvedValue(undefined),
        onDeleteAnnotation: vi.fn().mockResolvedValue(undefined),
        alerts,
        referenceTimestamp: 1711360000,
      })
    );

    expect(html).toContain('data-testid="price-alert-lines-layer"');
    expect(html).toContain('data-testid="price-alert-line-alert-legacy-1"');
    expect(html).toContain('$155.25');
    expect(html).toContain('Breakout watch');
    expect(html).toContain('61.8% ($136.63)');
    expect(html).toContain('Drag start anchor (0.0%)');
    expect(html).toContain('BUY 50 @ $132.00');
  });
});
