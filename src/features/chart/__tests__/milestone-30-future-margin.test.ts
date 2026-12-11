import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OHLCVCandle } from '../../../core/schemas/market';
import {
  ChartAnnotationSchema,
  LogicalAnchorSchema,
} from '../../../core/schemas/annotation';
import {
  DAILY_BAR_DURATION_SEC,
  DEFAULT_FUTURE_RIGHT_MARGIN_BARS,
  MAX_FUTURE_EXTRAPOLATION_BARS,
  computeFutureLogicalIndex,
  extrapolateFutureTimestamp,
} from '../../../core/indicators/futureCoordinates';
import type { ChartOverlayHostContext } from '../types';

const mockChartState = {
  lastCreateChartOptions: null as any,
  setVisibleLogicalRangeCalls: [] as Array<{ from: number; to: number }>,
  fitContentCalls: 0,
  coordinateToTimeImpl: vi.fn((_x: number): number | null => null),
  coordinateToLogicalImpl: vi.fn((_x: number): number | null => null),
  timeToCoordinateImpl: vi.fn((_ts: number): number | null => null),
  logicalToCoordinateImpl: vi.fn((_logical: number): number | null => null),
  coordinateToPriceImpl: vi.fn((_y: number): number | null => 212.345),
  priceToCoordinateImpl: vi.fn((_price: number): number | null => 180),
};

vi.mock('lightweight-charts', () => {
  const createSeries = () => ({
    setData: vi.fn(),
    applyOptions: vi.fn(),
    priceScale: () => ({
      applyOptions: vi.fn(),
      setAutoScale: vi.fn(),
    }),
    coordinateToPrice: (y: number) => mockChartState.coordinateToPriceImpl(y),
    priceToCoordinate: (price: number) => mockChartState.priceToCoordinateImpl(price),
  });

  const timeScale = {
    subscribeVisibleLogicalRangeChange: vi.fn(),
    subscribeSizeChange: vi.fn(),
    setVisibleLogicalRange: vi.fn((range: { from: number; to: number }) => {
      mockChartState.setVisibleLogicalRangeCalls.push(range);
    }),
    getVisibleLogicalRange: vi.fn(() => {
      const last =
        mockChartState.setVisibleLogicalRangeCalls[
          mockChartState.setVisibleLogicalRangeCalls.length - 1
        ];
      return last ?? null;
    }),
    fitContent: vi.fn(() => {
      mockChartState.fitContentCalls += 1;
    }),
    timeToCoordinate: (ts: number) => mockChartState.timeToCoordinateImpl(ts),
    coordinateToTime: (x: number) => mockChartState.coordinateToTimeImpl(x),
    coordinateToLogical: (x: number) => mockChartState.coordinateToLogicalImpl(x),
    logicalToCoordinate: (logical: number) => mockChartState.logicalToCoordinateImpl(logical),
  };

  return {
    CandlestickSeries: 'CandlestickSeries',
    HistogramSeries: 'HistogramSeries',
    LineSeries: 'LineSeries',
    ColorType: { Solid: 'solid' },
    CrosshairMode: { Normal: 0 },
    createChart: vi.fn((_container: unknown, options: unknown) => {
      mockChartState.lastCreateChartOptions = options;
      return {
        addSeries: vi.fn(() => createSeries()),
        timeScale: () => timeScale,
        applyOptions: vi.fn(),
        priceScale: vi.fn(() => ({
          applyOptions: vi.fn(),
          setAutoScale: vi.fn(),
          options: () => ({ autoScale: true }),
          width: () => 60,
        })),
        remove: vi.fn(),
      };
    }),
  };
});

import { ChartContainer } from '../ChartContainer';

function generateDailyCandles(
  count: number,
  basePrice = 180,
  startEpochSec = 1720000000
): OHLCVCandle[] {
  const candles: OHLCVCandle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i += 1) {
    const timestamp = startEpochSec + i * DAILY_BAR_DURATION_SEC;
    const open = price;
    const close = Math.round((price + (i % 2 === 0 ? 1.5 : -0.7)) * 100) / 100;
    candles.push({
      timestamp,
      open,
      high: Math.max(open, close) + 1.2,
      low: Math.min(open, close) - 1.1,
      close,
      volume: 10_000_000 + i * 100_000,
    });
    price = close;
  }
  return candles;
}

function createMemoAwareHookDispatcher() {
  const refs: Array<{ current: any }> = [];
  const stateSpies: Array<{ val: any; setterSpy: ReturnType<typeof vi.fn> }> = [];
  const memos: Array<{ deps: any[] | undefined; val: any }> = [];
  const effects: Array<() => void | (() => void)> = [];
  let refIdx = 0;
  let stateIdx = 0;
  let memoIdx = 0;

  const resetIndices = () => {
    refIdx = 0;
    stateIdx = 0;
    memoIdx = 0;
  };

  const dispatcher: any = {
    useRef: (initial: any) => {
      const idx = refIdx++;
      if (!refs[idx]) refs[idx] = { current: initial };
      return refs[idx];
    },
    useState: (initial: any) => {
      const idx = stateIdx++;
      if (!stateSpies[idx]) {
        const val = typeof initial === 'function' ? initial() : initial;
        const setterSpy = vi.fn((next: any) => {
          stateSpies[idx]!.val =
            typeof next === 'function' ? next(stateSpies[idx]!.val) : next;
        });
        stateSpies[idx] = { val, setterSpy };
      }
      return [stateSpies[idx]!.val, stateSpies[idx]!.setterSpy];
    },
    useMemo: (fn: any, deps?: any[]) => {
      const idx = memoIdx++;
      const prev = memos[idx];
      const depsUnchanged =
        prev !== undefined &&
        deps !== undefined &&
        prev.deps !== undefined &&
        deps.length === prev.deps.length &&
        deps.every((d, i) => Object.is(d, prev.deps![i]));
      if (depsUnchanged) {
        return prev!.val;
      }
      const val = fn();
      memos[idx] = { deps, val };
      return val;
    },
    useEffect: (fn: any) => {
      effects.push(fn);
    },
    useCallback: (fn: any) => fn,
    useLayoutEffect: () => {},
    readContext: () => {},
    useContext: () => {},
    useId: () => 'id',
    useTransition: () => [false, (fn: any) => fn()],
  };

  return { dispatcher, refs, effects, resetIndices };
}

describe('Milestone 30 (TWK-004): Future Right-Margin Coordinates & Breathing Room', () => {
  afterEach(() => {
    mockChartState.lastCreateChartOptions = null;
    mockChartState.setVisibleLogicalRangeCalls.length = 0;
    mockChartState.fitContentCalls = 0;
    mockChartState.coordinateToTimeImpl.mockReset();
    mockChartState.coordinateToLogicalImpl.mockReset();
    mockChartState.timeToCoordinateImpl.mockReset();
    mockChartState.logicalToCoordinateImpl.mockReset();
    mockChartState.coordinateToPriceImpl.mockReset();
    mockChartState.priceToCoordinateImpl.mockReset();
    mockChartState.coordinateToPriceImpl.mockImplementation(() => 212.345);
    mockChartState.priceToCoordinateImpl.mockImplementation(() => 180);
  });

  it('1. extrapolateFutureTimestamp returns null for logicalIndex <= lastCandleIndex or invalid/non-finite inputs', () => {
    const lastTs = 1720000000;
    const lastIdx = 99;

    expect(extrapolateFutureTimestamp(lastTs, lastIdx, lastIdx)).toBeNull();
    expect(extrapolateFutureTimestamp(lastTs, lastIdx, lastIdx - 1)).toBeNull();
    expect(extrapolateFutureTimestamp(lastTs, lastIdx, 0)).toBeNull();
    expect(extrapolateFutureTimestamp(lastTs, lastIdx, -5)).toBeNull();

    expect(extrapolateFutureTimestamp(0, lastIdx, lastIdx + 1)).toBeNull();
    expect(extrapolateFutureTimestamp(-100, lastIdx, lastIdx + 1)).toBeNull();
    expect(extrapolateFutureTimestamp(lastTs, -1, 5)).toBeNull();

    expect(extrapolateFutureTimestamp(Number.NaN, lastIdx, lastIdx + 2)).toBeNull();
    expect(extrapolateFutureTimestamp(lastTs, Number.NaN, lastIdx + 2)).toBeNull();
    expect(extrapolateFutureTimestamp(lastTs, lastIdx, Number.NaN)).toBeNull();
    expect(extrapolateFutureTimestamp(lastTs, lastIdx, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('2. extrapolateFutureTimestamp extrapolates +5.5 bars as lastTs + Math.round(5.5 * 86400) and clamps > 365 bars to 365', () => {
    const lastTs = 1720000000;
    const lastIdx = 120;

    expect(extrapolateFutureTimestamp(lastTs, lastIdx, lastIdx + 5.5)).toBe(
      lastTs + Math.round(5.5 * DAILY_BAR_DURATION_SEC)
    );

    const maxTs = lastTs + MAX_FUTURE_EXTRAPOLATION_BARS * DAILY_BAR_DURATION_SEC;
    expect(extrapolateFutureTimestamp(lastTs, lastIdx, lastIdx + 500)).toBe(maxTs);
    expect(extrapolateFutureTimestamp(lastTs, lastIdx, lastIdx + 10_000)).toBe(maxTs);
  });

  it('3. computeFutureLogicalIndex round-trips cleanly with extrapolateFutureTimestamp', () => {
    const lastTs = 1720000000;
    const lastIdx = 250;

    for (const offset of [0.25, 1, 4, 5.5, 10, 42.75, 365]) {
      const logicalIdx = lastIdx + offset;
      const futureTs = extrapolateFutureTimestamp(lastTs, lastIdx, logicalIdx);
      expect(futureTs).not.toBeNull();
      const roundTrip = computeFutureLogicalIndex(lastTs, lastIdx, futureTs!);
      expect(roundTrip).not.toBeNull();
      expect(Math.abs(roundTrip! - logicalIdx)).toBeLessThan(1e-4);
    }

    expect(computeFutureLogicalIndex(lastTs, lastIdx, lastTs)).toBeNull();
    expect(computeFutureLogicalIndex(lastTs, lastIdx, lastTs - 86400)).toBeNull();
    expect(computeFutureLogicalIndex(lastTs, lastIdx, Number.NaN)).toBeNull();
  });

  it('4. extrapolated anchors pass LogicalAnchorSchema.parse and ChartAnnotationSchema.parse', () => {
    const lastTs = 1729728000;
    const lastIdx = 99;
    const futureTs = extrapolateFutureTimestamp(lastTs, lastIdx, lastIdx + 6);
    expect(futureTs).not.toBeNull();

    const parsedAnchor = LogicalAnchorSchema.parse({
      timestamp: futureTs,
      price: 245.67,
    });
    expect(parsedAnchor.timestamp).toBe(futureTs);
    expect(parsedAnchor.price).toBe(245.67);

    const parsedSticker = ChartAnnotationSchema.parse({
      id: 'future-sticker-1',
      ticker: 'aapl',
      type: 'sticker',
      anchors: [parsedAnchor],
      payload: { markdown: 'Future target', color: 'emerald' },
      createdAt: lastTs,
      updatedAt: lastTs,
    });
    expect(parsedSticker.anchors[0]!.timestamp).toBe(futureTs);

    const parsedTrendline = ChartAnnotationSchema.parse({
      id: 'future-trendline-1',
      ticker: 'AAPL',
      type: 'trendline',
      anchors: [
        { timestamp: lastTs - 10 * DAILY_BAR_DURATION_SEC, price: 210.5 },
        parsedAnchor,
      ],
      payload: { color: '#38bdf8', extendRight: true },
      createdAt: lastTs,
      updatedAt: lastTs,
    });
    expect(parsedTrendline.anchors[1]!.timestamp).toBe(futureTs);
  });

  it('5 & 6. ChartContainer sets rightOffset: 10, extends Branch A range by +10 bars, and projects future anchors via screenToLogical & logicalToScreen', () => {
    const { dispatcher, refs, effects, resetIndices } = createMemoAwareHookDispatcher();
    const internals = (React as any)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const oldH = internals.H;
    internals.H = dispatcher;

    const prevRaf = (globalThis as any).requestAnimationFrame;
    const prevCancelRaf = (globalThis as any).cancelAnimationFrame;
    const prevResizeObserver = (globalThis as any).ResizeObserver;

    (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };
    (globalThis as any).cancelAnimationFrame = () => {};
    (globalThis as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };

    let cleanup: (() => void) | void = undefined;
    try {
      const candles = generateDailyCandles(120);
      const lastIdx = candles.length - 1;
      const lastCandle = candles[lastIdx]!;

      let capturedCtx: ChartOverlayHostContext | null = null;
      const captureOverlay = (ctx: ChartOverlayHostContext) => {
        capturedCtx = ctx;
        return null;
      };

      ChartContainer({
        ticker: 'AAPL',
        timeframe: '3M',
        candles,
        focusRevision: 1,
        renderOverlayLayer: captureOverlay,
      });

      refs[0]!.current = { clientWidth: 1000, clientHeight: 500 };

      cleanup = effects[0]!.call(undefined);
      effects[1]!.call(undefined);

      // Assertion 6a: createChart timeScale has rightOffset: 10
      expect(DEFAULT_FUTURE_RIGHT_MARGIN_BARS).toBe(10);
      expect(mockChartState.lastCreateChartOptions?.timeScale?.rightOffset).toBe(
        DEFAULT_FUTURE_RIGHT_MARGIN_BARS
      );

      // Assertion 6b: Branch A setVisibleLogicalRange extends `to` by +10 beyond sorted.length - 1
      expect(mockChartState.setVisibleLogicalRangeCalls.length).toBeGreaterThanOrEqual(1);
      const branchARange = mockChartState.setVisibleLogicalRangeCalls[0]!;
      expect(branchARange.to).toBe(lastIdx + DEFAULT_FUTURE_RIGHT_MARGIN_BARS);
      expect(refs[12]!.current).toEqual({
        from: branchARange.from,
        to: lastIdx + DEFAULT_FUTURE_RIGHT_MARGIN_BARS,
        barCount: candles.length,
      });

      // Re-render to capture updated projector after effects
      effects.length = 0;
      resetIndices();
      ChartContainer({
        ticker: 'AAPL',
        timeframe: '3M',
        candles,
        focusRevision: 1,
        renderOverlayLayer: captureOverlay,
      });

      expect(capturedCtx).not.toBeNull();
      const projector = capturedCtx!.projector;

      // Assertion 5a: screenToLogical extrapolates when coordinateToTime returns null and coordinateToLogical returns lastIdx + 4
      mockChartState.coordinateToTimeImpl.mockImplementation(() => null);
      mockChartState.coordinateToLogicalImpl.mockImplementation(() => lastIdx + 4);
      mockChartState.coordinateToPriceImpl.mockImplementation(() => 248.126);

      const extrapolatedAnchor = projector.screenToLogical({ x: 920, y: 140 });
      expect(extrapolatedAnchor).toEqual({
        timestamp: lastCandle.timestamp + 4 * DAILY_BAR_DURATION_SEC,
        price: 248.13,
      });

      // Assertion 5b: logicalToScreen projects future timestamp via logicalToCoordinate instead of snapping to lastCandle
      mockChartState.timeToCoordinateImpl.mockImplementation((ts: number) =>
        ts === lastCandle.timestamp ? 800 : null
      );
      mockChartState.logicalToCoordinateImpl.mockImplementation((logical: number) =>
        Math.abs(logical - (lastIdx + 4)) < 1e-4 ? 920 : null
      );
      mockChartState.priceToCoordinateImpl.mockImplementation(() => 140);

      const projectedPoint = projector.logicalToScreen(extrapolatedAnchor!);
      expect(mockChartState.logicalToCoordinateImpl).toHaveBeenCalledWith(lastIdx + 4);
      expect(projectedPoint).toEqual({ x: 920, y: 140 });
      expect(projectedPoint!.x).not.toBe(800);
    } finally {
      if (typeof cleanup === 'function') {
        cleanup();
      }
      internals.H = oldH;
      (globalThis as any).requestAnimationFrame = prevRaf;
      (globalThis as any).cancelAnimationFrame = prevCancelRaf;
      (globalThis as any).ResizeObserver = prevResizeObserver;
    }
  });
});
