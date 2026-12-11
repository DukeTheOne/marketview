import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PriceAlert } from '../../../../core/schemas/alert';
import type { ChartAnnotation, LogicalAnchor } from '../../../../core/schemas/annotation';
import { ChartContainer } from '../../ChartContainer';
import type { ChartOverlayHostContext, CoordinateProjector } from '../../types';
import {
  OverlayCanvas,
  applyDraggedAnchorUpdate,
} from '../OverlayCanvas';
import { PriceAlertLinesLayer } from '../PriceAlertLinesLayer';
import { fibonacciPlugin } from '../plugins/FibonacciPlugin';

function createDeterministicProjector(
  overrides?: Partial<CoordinateProjector>
): CoordinateProjector {
  return {
    logicalToScreen: ({ timestamp, price }) => ({
      x: Math.round((timestamp - 1711300000) / 100),
      y: Math.round(500 - price),
    }),
    screenToLogical: ({ x, y }) => ({
      timestamp: 1711300000 + x * 100,
      price: 500 - y,
    }),
    ...overrides,
  };
}

function createHostContext(
  ticker = 'NVDA',
  projector: CoordinateProjector = createDeterministicProjector()
): ChartOverlayHostContext {
  return {
    ticker,
    width: 960,
    height: 540,
    viewportRevision: 1,
    projector,
  };
}

const sampleAlerts: PriceAlert[] = [
  {
    id: 'alert-up-1',
    ticker: 'NVDA',
    condition: 'CROSSING_UP',
    targetPrice: 145.5,
    status: 'ACTIVE',
    createdAt: 1711350000,
    note: 'Breakout above resistance',
  },
  {
    id: 'alert-down-1',
    ticker: 'NVDA',
    condition: 'CROSSING_DOWN',
    targetPrice: 120.0,
    status: 'ACTIVE',
    createdAt: 1711351000,
    note: 'Key support retest',
  },
  {
    id: 'alert-trig-1',
    ticker: 'NVDA',
    condition: 'CROSSING_UP',
    targetPrice: 138.25,
    status: 'TRIGGERED',
    createdAt: 1711352000,
    triggeredAt: 1711360000,
    note: 'Target hit',
  },
  {
    id: 'alert-dismissed-1',
    ticker: 'NVDA',
    condition: 'CROSSING_DOWN',
    targetPrice: 110.0,
    status: 'DISMISSED',
    createdAt: 1711353000,
    note: '',
  },
  {
    id: 'alert-other-ticker',
    ticker: 'AAPL',
    condition: 'CROSSING_UP',
    targetPrice: 215.0,
    status: 'ACTIVE',
    createdAt: 1711354000,
    note: '',
  },
];

describe('PriceAlertLinesLayer & OverlayCanvas Alert Rendering', () => {
  it('renders ACTIVE CROSSING_UP, ACTIVE CROSSING_DOWN, and TRIGGERED lines for matching ticker while ignoring DISMISSED and other tickers', () => {
    const projector = createDeterministicProjector();
    const html = renderToStaticMarkup(
      createElement(PriceAlertLinesLayer, {
        ticker: 'NVDA',
        alerts: sampleAlerts,
        projector,
        referenceTimestamp: 1711380000,
        onDismissAlert: vi.fn(),
        onDeleteAlert: vi.fn(),
      })
    );

    // Matching ACTIVE CROSSING_UP alert
    expect(html).toContain('data-testid="price-alert-line-alert-up-1"');
    expect(html).toContain('border-emerald-500/70');
    expect(html).toContain('bg-emerald-950/90 text-emerald-300 border-emerald-500/40');
    expect(html).toContain('$145.50');
    expect(html).toContain('Breakout above resistance');
    expect(html).toContain('▲');

    // Matching ACTIVE CROSSING_DOWN alert
    expect(html).toContain('data-testid="price-alert-line-alert-down-1"');
    expect(html).toContain('border-amber-500/70');
    expect(html).toContain('bg-amber-950/90 text-amber-300 border-amber-500/40');
    expect(html).toContain('$120.00');
    expect(html).toContain('Key support retest');
    expect(html).toContain('▼');

    // Matching TRIGGERED alert with Dismiss button
    expect(html).toContain('data-testid="price-alert-line-alert-trig-1"');
    expect(html).toContain('border-rose-500/80');
    expect(html).toContain('bg-rose-950/95 text-rose-200 border-rose-500/50');
    expect(html).toContain('$138.25');
    expect(html).toContain('Target hit');
    expect(html).toContain('data-testid="dismiss-alert-alert-trig-1"');
    expect(html).toContain('data-testid="delete-alert-alert-trig-1"');

    // Dismissed alert and non-matching ticker alert must NOT render
    expect(html).not.toContain('price-alert-line-alert-dismissed-1');
    expect(html).not.toContain('$110.00');
    expect(html).not.toContain('price-alert-line-alert-other-ticker');
    expect(html).not.toContain('$215.00');
  });

  it('skips rendering alert lines when projector.logicalToScreen returns null', () => {
    const nullProjector = createDeterministicProjector({
      logicalToScreen: () => null,
    });

    const html = renderToStaticMarkup(
      createElement(PriceAlertLinesLayer, {
        ticker: 'NVDA',
        alerts: sampleAlerts,
        projector: nullProjector,
      })
    );

    expect(html).not.toContain('price-alert-line-alert-up-1');
    expect(html).not.toContain('price-alert-line-alert-down-1');
    expect(html).not.toContain('price-alert-line-alert-trig-1');
  });

  it('renders alert lines using priceToCoordinate even if logicalToScreen returns null (off-screen or weekend timestamps)', () => {
    const projectorWithDirectY = createDeterministicProjector({
      logicalToScreen: () => null,
      priceToCoordinate: (price: number) => Math.round(500 - price),
    });

    const html = renderToStaticMarkup(
      createElement(PriceAlertLinesLayer, {
        ticker: 'NVDA',
        alerts: sampleAlerts,
        projector: projectorWithDirectY,
      })
    );

    // Active NVDA alerts should render using direct y coordinate
    expect(html).toContain('data-testid="price-alert-line-alert-up-1"');
    expect(html).toContain('style="top:355px"');
    expect(html).toContain('data-testid="price-alert-line-alert-down-1"');
    expect(html).toContain('style="top:380px"');
    expect(html).toContain('data-testid="price-alert-line-alert-trig-1"');
    expect(html).toContain('style="top:362px"');
  });

  it('falls back to logicalToScreen if priceToCoordinate returns null', () => {
    const fallbackProjector = createDeterministicProjector({
      priceToCoordinate: () => null,
      logicalToScreen: ({ price }) => ({ x: 0, y: Math.round(600 - price) }),
    });

    const html = renderToStaticMarkup(
      createElement(PriceAlertLinesLayer, {
        ticker: 'NVDA',
        alerts: sampleAlerts,
        projector: fallbackProjector,
      })
    );

    expect(html).toContain('data-testid="price-alert-line-alert-up-1"');
    expect(html).toContain('style="top:455px"');
  });

  it('returns empty markup when no active or triggered alerts exist for the ticker', () => {
    const projector = createDeterministicProjector();
    const html = renderToStaticMarkup(
      createElement(PriceAlertLinesLayer, {
        ticker: 'MSFT',
        alerts: sampleAlerts,
        projector,
      })
    );

    expect(html).toBe('');
  });

  it('integrates PriceAlertLinesLayer inside OverlayCanvas when alerts are passed', () => {
    const hostContext = createHostContext('NVDA');
    const html = renderToStaticMarkup(
      createElement(OverlayCanvas, {
        hostContext,
        annotations: [],
        activeTool: null,
        selectedAnnotationId: null,
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn(),
        onUpdateAnnotation: vi.fn(),
        onDeleteAnnotation: vi.fn(),
        alerts: sampleAlerts,
        referenceTimestamp: 1711380000,
      })
    );

    expect(html).toContain('overlay-canvas-root');
    expect(html).toContain('data-testid="price-alert-lines-layer"');
    expect(html).toContain('data-testid="price-alert-line-alert-up-1"');
    expect(html).toContain('data-testid="price-alert-line-alert-down-1"');
    expect(html).toContain('data-testid="price-alert-line-alert-trig-1"');
  });
});

describe('OverlayCanvas Interactive Drag-to-Edit Anchor Handles', () => {
  const sampleAnnotations: ChartAnnotation[] = [
    {
      id: 'trend-1',
      ticker: 'NVDA',
      type: 'trendline',
      anchors: [
        { timestamp: 1711310000, price: 125.0 },
        { timestamp: 1711340000, price: 142.0 },
      ],
      payload: { color: '#38bdf8', lineWidth: 2, strokeWidth: 2, dashed: false, label: 'Uptrend' },
      createdAt: 1711350000,
      updatedAt: 1711350000,
    },
    {
      id: 'fib-1',
      ticker: 'NVDA',
      type: 'fibonacci',
      anchors: [
        { timestamp: 1711305000, price: 118.0 },
        { timestamp: 1711345000, price: 148.0 },
      ],
      payload: { color: '#a855f7', showPrices: true },
      createdAt: 1711351000,
      updatedAt: 1711351000,
    },
    {
      id: 'sticker-1',
      ticker: 'NVDA',
      type: 'sticker',
      anchors: [{ timestamp: 1711320000, price: 130.0 }],
      payload: { emoji: '🚀', text: 'Earnings gap', color: '#f59e0b' },
      createdAt: 1711352000,
      updatedAt: 1711352000,
    },
  ];

  it('renders 2 draggable anchor handles when a trendline annotation is selected and activeTool is null', () => {
    const hostContext = createHostContext('NVDA');
    const html = renderToStaticMarkup(
      createElement(OverlayCanvas, {
        hostContext,
        annotations: sampleAnnotations,
        activeTool: null,
        selectedAnnotationId: 'trend-1',
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn(),
        onUpdateAnnotation: vi.fn(),
        onDeleteAnnotation: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="anchor-handle-trend-1-0"');
    expect(html).toContain('data-testid="anchor-handle-trend-1-1"');
    expect(html).not.toContain('data-testid="anchor-handle-fib-1-0"');
    expect(html).not.toContain('data-testid="anchor-handle-sticker-1-0"');
  });

  it('renders 2 draggable anchor handles when a Fibonacci retracement annotation is selected', () => {
    const hostContext = createHostContext('NVDA');
    const html = renderToStaticMarkup(
      createElement(OverlayCanvas, {
        hostContext,
        annotations: sampleAnnotations,
        activeTool: null,
        selectedAnnotationId: 'fib-1',
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn(),
        onUpdateAnnotation: vi.fn(),
        onDeleteAnnotation: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="anchor-handle-fib-1-0"');
    expect(html).toContain('data-testid="anchor-handle-fib-1-1"');
    expect(html).not.toContain('data-testid="anchor-handle-trend-1-0"');
  });

  it('renders 1 draggable anchor handle when a sticker annotation is selected', () => {
    const hostContext = createHostContext('NVDA');
    const html = renderToStaticMarkup(
      createElement(OverlayCanvas, {
        hostContext,
        annotations: sampleAnnotations,
        activeTool: null,
        selectedAnnotationId: 'sticker-1',
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn(),
        onUpdateAnnotation: vi.fn(),
        onDeleteAnnotation: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="anchor-handle-sticker-1-0"');
    expect(html).not.toContain('data-testid="anchor-handle-sticker-1-1"');
  });

  it('hides anchor drag handles when an active placement tool is selected', () => {
    const hostContext = createHostContext('NVDA');
    const html = renderToStaticMarkup(
      createElement(OverlayCanvas, {
        hostContext,
        annotations: sampleAnnotations,
        activeTool: 'trendline',
        selectedAnnotationId: 'trend-1',
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn(),
        onUpdateAnnotation: vi.fn(),
        onDeleteAnnotation: vi.fn(),
      })
    );

    expect(html).not.toContain('data-testid="anchor-handle-trend-1-0"');
    expect(html).not.toContain('data-testid="anchor-handle-trend-1-1"');
  });

  it('applyDraggedAnchorUpdate immutably updates only the targeted anchor index with logical coordinates', () => {
    const originalAnchors: LogicalAnchor[] = [
      { timestamp: 1711310000, price: 125.0 },
      { timestamp: 1711340000, price: 142.0 },
    ];
    const nextAnchor: LogicalAnchor = {
      timestamp: 1711355000,
      price: 151.75,
    };

    const updatedSecond = applyDraggedAnchorUpdate(originalAnchors, 1, nextAnchor);
    expect(updatedSecond).toEqual([
      { timestamp: 1711310000, price: 125.0 },
      { timestamp: 1711355000, price: 151.75 },
    ]);
    // Ensure original array and non-target anchor were not mutated
    expect(originalAnchors).toEqual([
      { timestamp: 1711310000, price: 125.0 },
      { timestamp: 1711340000, price: 142.0 },
    ]);
    expect(updatedSecond).not.toBe(originalAnchors);
    expect(updatedSecond[0]).toBe(originalAnchors[0]);

    const updatedFirst = applyDraggedAnchorUpdate(originalAnchors, 0, {
      timestamp: 1711300000,
      price: 119.25,
    });
    expect(updatedFirst).toEqual([
      { timestamp: 1711300000, price: 119.25 },
      { timestamp: 1711340000, price: 142.0 },
    ]);

    // Out-of-bounds index leaves anchors unchanged
    const outOfBounds = applyDraggedAnchorUpdate(originalAnchors, 5, nextAnchor);
    expect(outOfBounds).toEqual(originalAnchors);
    expect(outOfBounds).not.toBe(originalAnchors);

    // Negative index leaves anchors unchanged
    const negativeIndex = applyDraggedAnchorUpdate(originalAnchors, -1, nextAnchor);
    expect(negativeIndex).toEqual(originalAnchors);
    expect(negativeIndex).not.toBe(originalAnchors);

    // Empty array leaves anchors unchanged
    const emptyAnchors: LogicalAnchor[] = [];
    const emptyResult = applyDraggedAnchorUpdate(emptyAnchors, 0, nextAnchor);
    expect(emptyResult).toEqual([]);
    expect(emptyResult).not.toBe(emptyAnchors);
  });
});

describe('AUD-009 & AUD-010: Payload Validation, Ticker Reset, RTL Ray & Drag Unmount Cleanup', () => {
  it('AUD-009: renders OverlayCanvas with empty payloads on trade_marker and trendline without throwing or emitting strokeWidth="NaN"', () => {
    const hostContext = createHostContext('NVDA');
    const malformedAnnotations: ChartAnnotation[] = [
      {
        id: 'tm-empty',
        ticker: 'NVDA',
        type: 'trade_marker',
        anchors: [{ timestamp: 1711320000, price: 132.5 }],
        payload: {},
        createdAt: 1711350000,
        updatedAt: 1711350000,
      },
      {
        id: 'trend-empty',
        ticker: 'NVDA',
        type: 'trendline',
        anchors: [
          { timestamp: 1711310000, price: 125.0 },
          { timestamp: 1711340000, price: 142.0 },
        ],
        payload: {},
        createdAt: 1711350000,
        updatedAt: 1711350000,
      },
      {
        id: 'tm-nan-price',
        ticker: 'NVDA',
        type: 'trade_marker',
        anchors: [{ timestamp: 1711325000, price: 140.0 }],
        payload: { side: 'BUY', price: Number.NaN, quantity: 10 },
        createdAt: 1711350000,
        updatedAt: 1711350000,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(OverlayCanvas, {
        hostContext,
        annotations: malformedAnnotations,
        activeTool: null,
        selectedAnnotationId: null,
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn(),
        onUpdateAnnotation: vi.fn(),
        onDeleteAnnotation: vi.fn(),
      })
    );

    expect(html).toContain('BUY 100 @ $132.50');
    expect(html).toContain('BUY 100 @ $140.00');
    expect(html).not.toContain('strokeWidth="NaN"');
    expect(html).not.toContain('stroke-width="NaN"');
    expect(html).toContain('stroke-width="2"');
  });

  it('AUD-010: renders right-to-left extended TrendlinePlugin ray starting at leftmost anchor x1="150" through 400 to x2="3000"', () => {
    const hostContext = createHostContext('NVDA');
    const rtlTrendline: ChartAnnotation = {
      id: 'trend-rtl',
      ticker: 'NVDA',
      type: 'trendline',
      anchors: [
        // p1.x = (1711340000 - 1711300000) / 100 = 400, p1.y = 500 - 150 = 350
        { timestamp: 1711340000, price: 150.0 },
        // p2.x = (1711315000 - 1711300000) / 100 = 150, p2.y = 500 - 100 = 400
        { timestamp: 1711315000, price: 100.0 },
      ],
      payload: {
        color: '#38bdf8',
        lineWidth: 2,
        lineStyle: 'solid',
        extendRight: true,
        showLabel: false,
      },
      createdAt: 1711350000,
      updatedAt: 1711350000,
    };

    const html = renderToStaticMarkup(
      createElement(OverlayCanvas, {
        hostContext,
        annotations: [rtlTrendline],
        activeTool: null,
        selectedAnnotationId: null,
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn(),
        onUpdateAnnotation: vi.fn(),
        onDeleteAnnotation: vi.fn(),
      })
    );

    expect(html).toMatch(/<line[^>]*x1="150"[^>]*y1="400"[^>]*x2="3000"[^>]*y2="-170"/);
  });

  it('AUD-009: OverlayCanvas resets draft/drag state when hostContext.ticker changes', () => {
    const stateSpies: Array<{ val: unknown; setterSpy: ReturnType<typeof vi.fn> }> = [];
    const refs: Array<{ current: unknown }> = [];
    const effects: Array<{ fn: () => void | (() => void); deps?: unknown[] }> = [];
    let refIdx = 0;
    let stateIdx = 0;

    const dispatcher = {
      useRef: (initial: unknown) => {
        const idx = refIdx++;
        if (!refs[idx]) refs[idx] = { current: initial };
        return refs[idx];
      },
      useState: (initial: unknown) => {
        const idx = stateIdx++;
        if (!stateSpies[idx]) {
          const val = typeof initial === 'function' ? (initial as () => unknown)() : initial;
          const setterSpy = vi.fn((next: unknown) => {
            stateSpies[idx]!.val =
              typeof next === 'function' ? (next as (prev: unknown) => unknown)(stateSpies[idx]!.val) : next;
          });
          stateSpies[idx] = { val, setterSpy };
        }
        return [stateSpies[idx]!.val, stateSpies[idx]!.setterSpy];
      },
      useMemo: (fn: () => unknown) => fn(),
      useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
        effects.push({ fn, deps });
      },
      useCallback: (fn: unknown) => fn,
      useLayoutEffect: () => {},
      readContext: () => {},
      useContext: () => {},
      useId: () => 'id',
      useTransition: () => [false, (fn: () => void) => fn()],
    };

    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals.H;
    internals.H = dispatcher;

    try {
      const baseProps = {
        annotations: [] as ChartAnnotation[],
        activeTool: 'trendline' as const,
        selectedAnnotationId: null,
        onSelectTool: vi.fn(),
        onSelectAnnotation: vi.fn(),
        onAddAnnotation: vi.fn().mockResolvedValue(undefined),
        onUpdateAnnotation: vi.fn().mockResolvedValue(undefined),
        onDeleteAnnotation: vi.fn().mockResolvedValue(undefined),
      };

      OverlayCanvas({ ...baseProps, hostContext: createHostContext('NVDA') });
      const firstResetEffect = effects[0]!;
      expect(firstResetEffect.deps).toEqual(['trendline', 'NVDA']);

      // Simulate active draft/drag state before ticker switches
      stateSpies.forEach((s) => s.setterSpy.mockClear());
      effects.length = 0;
      refIdx = 0;
      stateIdx = 0;

      OverlayCanvas({ ...baseProps, hostContext: createHostContext('AAPL') });
      const secondResetEffect = effects[0]!;
      expect(secondResetEffect.deps).toEqual(['trendline', 'AAPL']);
      expect(secondResetEffect.deps).not.toEqual(firstResetEffect.deps);

      secondResetEffect.fn();
      // mousePoint, draftAnchors, draggingAnchor, draggedAnchorPreview setters all reset
      expect(stateSpies[0]!.setterSpy).toHaveBeenCalledWith(null);
      expect(stateSpies[1]!.setterSpy).toHaveBeenCalledWith([]);
      expect(stateSpies[2]!.setterSpy).toHaveBeenCalledWith(null);
      expect(stateSpies[3]!.setterSpy).toHaveBeenCalledWith(null);
    } finally {
      internals.H = prevH;
    }
  });

  it('AUD-010: FibonacciPlugin cleans up window mousemove/mouseup listeners on unmount mid-drag', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const prevWindow = (globalThis as unknown as { window?: unknown }).window;
    const mockWindow = {
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        listeners.get(type)?.delete(cb);
      }),
    };
    (globalThis as unknown as { window: unknown }).window = mockWindow;

    const refs: Array<{ current: unknown }> = [];
    const effects: Array<() => void | (() => void)> = [];
    let refIdx = 0;
    const dispatcher = {
      useRef: (initial: unknown) => {
        const idx = refIdx++;
        if (!refs[idx]) refs[idx] = { current: initial };
        return refs[idx];
      },
      useState: (initial: unknown) => [initial, vi.fn()],
      useMemo: (fn: () => unknown) => fn(),
      useEffect: (fn: () => void | (() => void)) => {
        effects.push(fn);
      },
      useCallback: (fn: unknown) => fn,
      useLayoutEffect: () => {},
      readContext: () => {},
      useContext: () => {},
      useId: () => 'id',
      useTransition: () => [false, (fn: () => void) => fn()],
    };

    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals.H;
    internals.H = dispatcher;

    try {
      const fibAnnotation: ChartAnnotation = {
        id: 'fib-unmount',
        ticker: 'NVDA',
        type: 'fibonacci',
        anchors: [
          { timestamp: 1711310000, price: 120 },
          { timestamp: 1711340000, price: 150 },
        ],
        payload: {},
        createdAt: 1711350000,
        updatedAt: 1711350000,
      };
      const vnode = fibonacciPlugin.renderAnnotation({
        annotation: fibAnnotation,
        payload: fibonacciPlugin.createDefaultPayload(fibAnnotation.anchors),
        isSelected: true,
        projector: createDeterministicProjector(),
        onSelect: vi.fn(),
        onUpdate: vi.fn(),
        onDelete: vi.fn(),
      }) as React.ReactElement<{ children?: React.ReactNode }>;

      const fibFn = vnode.type as (props: unknown) => React.ReactElement<{ children?: React.ReactNode }>;
      const rendered = fibFn(vnode.props);
      const unmountCleanup = effects[0]!();

      // Locate first handle div (has onMouseDown and title="Drag anchor 1")
      const findHandle = (node: unknown): ((e: unknown) => void) | null => {
        if (!React.isValidElement(node)) return null;
        const props = node.props as { title?: string; onMouseDown?: (e: unknown) => void; children?: React.ReactNode };
        if (props.title === 'Drag start anchor (0.0%)' && props.onMouseDown) {
          return props.onMouseDown;
        }
        for (const child of React.Children.toArray(props.children)) {
          const found = findHandle(child);
          if (found) return found;
        }
        return null;
      };

      const startDrag = findHandle(rendered);
      expect(startDrag).toBeTypeOf('function');
      startDrag!({ stopPropagation: vi.fn(), preventDefault: vi.fn(), clientX: 100, clientY: 200 });

      expect(listeners.get('mousemove')?.size).toBe(1);
      expect(listeners.get('mouseup')?.size).toBe(1);

      // Unmount before mouseup fires
      expect(typeof unmountCleanup).toBe('function');
      (unmountCleanup as () => void)();

      expect(listeners.get('mousemove')?.size).toBe(0);
      expect(listeners.get('mouseup')?.size).toBe(0);
    } finally {
      internals.H = prevH;
      if (prevWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: unknown }).window = prevWindow;
      }
    }
  });

  it('AUD-010: ChartContainer cleans up window pan listeners and body cursor on unmount mid-pan', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const prevWindow = (globalThis as unknown as { window?: unknown }).window;
    const prevDocument = (globalThis as unknown as { document?: unknown }).document;
    const mockBodyStyle = { cursor: '' };
    const mockWindow = {
      addEventListener: vi.fn((type: string, cb: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: EventListener) => {
        listeners.get(type)?.delete(cb);
      }),
    };
    (globalThis as unknown as { window: unknown }).window = mockWindow;
    (globalThis as unknown as { document: unknown }).document = { body: { style: mockBodyStyle } };

    const refs: Array<{ current: unknown }> = [];
    const stateSpies: Array<{ val: unknown; setterSpy: ReturnType<typeof vi.fn> }> = [];
    const effects: Array<() => void | (() => void)> = [];
    let refIdx = 0;
    let stateIdx = 0;

    const dispatcher = {
      useRef: (initial: unknown) => {
        const idx = refIdx++;
        if (!refs[idx]) refs[idx] = { current: initial };
        return refs[idx];
      },
      useState: (initial: unknown) => {
        const idx = stateIdx++;
        if (!stateSpies[idx]) {
          const val = typeof initial === 'function' ? (initial as () => unknown)() : initial;
          stateSpies[idx] = { val, setterSpy: vi.fn() };
        }
        return [stateSpies[idx]!.val, stateSpies[idx]!.setterSpy];
      },
      useMemo: (fn: () => unknown) => fn(),
      useEffect: (fn: () => void | (() => void)) => {
        effects.push(fn);
      },
      useCallback: (fn: unknown) => fn,
      useLayoutEffect: () => {},
      readContext: () => {},
      useContext: () => {},
      useId: () => 'id',
      useTransition: () => [false, (fn: () => void) => fn()],
    };

    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const prevH = internals.H;
    internals.H = dispatcher;

    try {
      const rootVnode = ChartContainer({
        ticker: 'NVDA',
        timeframe: '1M',
        candles: [],
      }) as React.ReactElement<{ onMouseDownCapture?: (e: unknown) => void }>;

      const mockTarget = {};
      refs[0]!.current = {
        contains: (t: unknown) => t === mockTarget,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }),
      };
      refs[1]!.current = {
        priceScale: () => ({
          width: () => 60,
          options: () => ({ autoScale: true }),
          applyOptions: vi.fn(),
          setAutoScale: vi.fn(),
        }),
      };

      const panUnmountCleanup = effects[effects.length - 1]!();

      rootVnode.props.onMouseDownCapture?.({
        button: 0,
        target: mockTarget,
        clientX: 200,
        clientY: 200,
      });

      expect(mockBodyStyle.cursor).toBe('grabbing');
      expect(listeners.get('mousemove')?.size).toBe(1);
      expect(listeners.get('mouseup')?.size).toBe(1);

      expect(typeof panUnmountCleanup).toBe('function');
      (panUnmountCleanup as () => void)();

      expect(mockBodyStyle.cursor).toBe('');
      expect(listeners.get('mousemove')?.size).toBe(0);
      expect(listeners.get('mouseup')?.size).toBe(0);
    } finally {
      internals.H = prevH;
      if (prevWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: unknown }).window = prevWindow;
      }
      if (prevDocument === undefined) {
        delete (globalThis as unknown as { document?: unknown }).document;
      } else {
        (globalThis as unknown as { document: unknown }).document = prevDocument;
      }
    }
  });
});
