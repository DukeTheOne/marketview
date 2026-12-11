import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IndicatorId } from '../../../core/indicators/technicalIndicators';
import type { OHLCVCandle, TickerQuote } from '../../../core/schemas/market';
import { DEFAULT_USER_PREFERENCES } from '../../../core/schemas/preferences';
import { createAnnotationStore } from '../../../core/stores/annotationStore';
import { createMarketStore } from '../../../core/stores/marketStore';
import { createPreferencesStore } from '../../../core/stores/preferencesStore';
import { createWatchlistStore } from '../../../core/stores/watchlistStore';
import { InMemoryStorageRepository } from '../../../core/repositories/InMemoryStorageRepository';
import { DeterministicDemoProvider } from '../../../core/providers/DeterministicDemoProvider';
import { CloudSyncPopover } from '../../../ui/sync/CloudSyncPopover';
import { TopHeaderBar } from '../../../ui/layout/TopHeaderBar';
import { WatchlistSidebar } from '../../../ui/watchlist/WatchlistSidebar';
import { ChartContainer } from '../ChartContainer';
import {
  DailySessionSplitView,
  StockDetailSplitPanel,
} from '../DailySessionSplitView';
import { useCloudSync, type UseCloudSyncResult } from '../../workspace/useCloudSync';
import { useWorkspaceShortcuts } from '../../workspace/useWorkspaceShortcuts';

function generateDailyCandles(
  count: number,
  basePrice = 180,
  startEpochSec = 1720000000
): OHLCVCandle[] {
  const candles: OHLCVCandle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i += 1) {
    const timestamp = startEpochSec + i * 86400;
    const open = price;
    const close = Math.round((price + (i % 2 === 0 ? 1.8 : -0.9)) * 100) / 100;
    const high = Math.max(open, close) + 1.5;
    const low = Math.min(open, close) - 1.3;
    candles.push({
      timestamp,
      open,
      high,
      low,
      close,
      volume: 20_000_000 + i * 250_000,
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

  return { dispatcher, refs, stateSpies, effects, resetIndices };
}

function setupGlobalKeyListenerHarness() {
  const listeners = new Map<string, Set<(e: any) => void>>();
  const prevAdd = (globalThis as any).addEventListener;
  const prevRemove = (globalThis as any).removeEventListener;

  (globalThis as any).addEventListener = (evt: string, cb: (e: any) => void) => {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt)!.add(cb);
  };
  (globalThis as any).removeEventListener = (evt: string, cb: (e: any) => void) => {
    listeners.get(evt)?.delete(cb);
  };

  return {
    listeners,
    restore: () => {
      (globalThis as any).addEventListener = prevAdd;
      (globalThis as any).removeEventListener = prevRemove;
    },
  };
}

function createMockElement(tag = 'div') {
  const el: any = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    style: {},
    attributes: {} as Record<string, string>,
    children: [] as any[],
    ownerDocument: null as any,
    parentNode: null as any,
    contains: (node: any): boolean => {
      if (node === el) return true;
      return el.children.some((c: any) => c.contains?.(node));
    },
    setAttribute: (k: string, v: string) => {
      el.attributes[k] = v;
    },
    removeAttribute: (k: string) => {
      delete el.attributes[k];
    },
    getAttribute: (k: string) => el.attributes[k],
    appendChild: (c: any) => {
      el.children.push(c);
      c.parentNode = el;
      return c;
    },
    removeChild: (c: any) => {
      const idx = el.children.indexOf(c);
      if (idx !== -1) el.children.splice(idx, 1);
      c.parentNode = null;
      return c;
    },
    insertBefore: (n: any, ref: any) => {
      const idx = el.children.indexOf(ref);
      if (idx !== -1) el.children.splice(idx, 0, n);
      else el.children.push(n);
      n.parentNode = el;
      return n;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
      right: 800,
      bottom: 600,
    }),
  };
  return el;
}

function initMockDom() {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  const docListeners = new Map<string, Set<(e: any) => void>>();
  const winListeners = new Map<string, Set<(e: any) => void>>();
  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;

  const mockWindow: any = {
    addEventListener: (evt: string, cb: any) => {
      if (!winListeners.has(evt)) winListeners.set(evt, new Set());
      winListeners.get(evt)!.add(cb);
    },
    removeEventListener: (evt: string, cb: any) => {
      winListeners.get(evt)?.delete(cb);
    },
    setTimeout: global.setTimeout,
    clearTimeout: global.clearTimeout,
    HTMLIFrameElement: class {},
  };

  const mockDocument: any = {
    nodeType: 9,
    visibilityState: 'visible',
    createElement: (tag: string) => {
      const el = createMockElement(tag);
      el.ownerDocument = mockDocument;
      return el;
    },
    createElementNS: (_ns: string, tag: string) => {
      const el = createMockElement(tag);
      el.ownerDocument = mockDocument;
      return el;
    },
    createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text }),
    createComment: () => ({ nodeType: 8 }),
    documentElement: createMockElement('html'),
    addEventListener: (evt: string, cb: any) => {
      if (!docListeners.has(evt)) docListeners.set(evt, new Set());
      docListeners.get(evt)!.add(cb);
    },
    removeEventListener: (evt: string, cb: any) => {
      docListeners.get(evt)?.delete(cb);
    },
    activeElement: null,
    defaultView: mockWindow,
  };

  mockWindow.document = mockDocument;
  (globalThis as any).window = mockWindow;
  (globalThis as any).document = mockDocument;

  return {
    mockDocument,
    docListeners,
    restore: () => {
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
    },
  };
}

function getReactProps(el: any) {
  if (!el) return {};
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  return key ? el[key] : {};
}

function findElement(root: any, predicate: (el: any, props: any) => boolean): any {
  if (!root) return null;
  const props = getReactProps(root);
  if (predicate(root, props)) return root;
  if (root.children && Array.isArray(root.children)) {
    for (const child of root.children) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  }
  return null;
}

describe('Milestone 21: Minimalist UI, Lazy Sync & Chart Performance Suite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Minimalist StockDetailSplitPanel (Clamped Layout & Honest ETF Data)', () => {
    it('uses clamped desktop column width, hides duplicate Historical Range (<=400 bars), badges ETF breadth Est., and shows — for unquoted holdings', () => {
      const dailyCandles = generateDailyCandles(365, 500);
      const msftQuote: TickerQuote = {
        ticker: 'MSFT',
        price: 430,
        change: 4.5,
        changePercent: 1.06,
        high: 432,
        low: 425,
        open: 426,
        previousClose: 425.5,
        timestamp: 1720000000,
      };

      const html = renderToStaticMarkup(
        createElement(StockDetailSplitPanel, {
          ticker: 'SPY',
          dailyCandles,
          quotesByTicker: { MSFT: msftQuote },
          minimalistMode: true,
        })
      );

      expect(html).toContain('lg:w-[400px]');
      expect(html).not.toContain('lg:w-1/2');
      expect(html).toContain('data-testid="daily-1d-report-52w-card"');
      expect(html).not.toContain('data-testid="daily-1d-report-history-high-card"');
      expect(html).toContain('data-testid="daily-1d-etf-estimated-badge"');
      expect(html).toContain('>Est.<');
      expect(html).toContain('data-testid="etf-holding-unquoted-AAPL"');
      expect(html).toContain('>—<');
      expect(html).toContain('+1.06%');
    });

    it('preserves full Milestone 19 layout and Historical Range when minimalistMode is false (default)', () => {
      const dailyCandles = generateDailyCandles(30, 500);
      const html = renderToStaticMarkup(
        createElement(StockDetailSplitPanel, {
          ticker: 'SPY',
          dailyCandles,
        })
      );

      expect(html).toContain('lg:w-1/2');
      expect(html).toContain('data-testid="daily-1d-report-history-high-card"');
      expect(html).not.toContain('data-testid="daily-1d-etf-estimated-badge"');
    });
  });

  describe('2. Crisp Non-Distorted 1D SVG Chart', () => {
    it('omits preserveAspectRatio="none" and renders domain price tick labels', () => {
      const dailyCandles = generateDailyCandles(25, 190);
      const html = renderToStaticMarkup(
        createElement(DailySessionSplitView, {
          ticker: 'AAPL',
          dailyCandles,
          showSplitPanel: false,
        })
      );

      expect(html).toContain('<svg');
      expect(html).not.toContain('preserveAspectRatio="none"');
      expect(html).toContain('viewBox="0 0 900 420"');
      expect(html).toMatch(/\$\d+\.\d{2}/);
    });
  });

  describe('3. Minimalist & Lazy CloudSyncPopover', () => {
    const baseSyncProps = {
      onClose: vi.fn(),
      authSession: {
        uid: 'uid-test-123',
        email: 'minimal@example.com',
        idToken: 'token',
        refreshToken: 'refresh',
        expiresAtMs: Date.now() + 3600_000,
      },
      preferences: DEFAULT_USER_PREFERENCES,
      entityCounts: {
        watchlists: 2,
        annotations: 4,
        trades: 0,
        alerts: 0,
        tombstones: 1,
      },
      isSyncing: false,
      syncError: null,
      onSignIn: vi.fn(),
      onSignUp: vi.fn(),
      onSignOut: vi.fn(),
      onSyncNow: vi.fn(),
      onDeleteCloudVault: vi.fn(),
      onExportLocalJson: vi.fn(),
      onImportLocalJson: vi.fn(),
      onUpdateFirebaseConfig: vi.fn(),
    };

    it('invokes getWorkspaceBytes 0 times when closed and 1 time when open, while hiding Trades & Alerts in minimalistMode', () => {
      const getBytesSpy = vi.fn(() => 2048);

      const closedHtml = renderToStaticMarkup(
        createElement(CloudSyncPopover, {
          ...baseSyncProps,
          isOpen: false,
          minimalistMode: true,
          getWorkspaceBytes: getBytesSpy,
        })
      );
      expect(closedHtml).toBe('');
      expect(getBytesSpy).toHaveBeenCalledTimes(0);

      const openHtml = renderToStaticMarkup(
        createElement(CloudSyncPopover, {
          ...baseSyncProps,
          isOpen: true,
          minimalistMode: true,
          getWorkspaceBytes: getBytesSpy,
        })
      );
      expect(getBytesSpy).toHaveBeenCalledTimes(1);
      expect(openHtml).toContain('2.0 KB');
      expect(openHtml).toContain('Watchlists:');
      expect(openHtml).toContain('Annotations:');
      expect(openHtml).not.toContain('Trades:');
      expect(openHtml).not.toContain('Alerts:');
    });
  });

  describe('4. ChartContainer Side-Effect Isolation & Memoized Projector Stability', () => {
    it('invokes onActiveIndicatorsChange once outside the state updater and preserves projector identity across renders', () => {
      const { dispatcher, stateSpies, resetIndices } = createMemoAwareHookDispatcher();
      const internals = (React as any)
        .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const oldH = internals.H;
      internals.H = dispatcher;

      try {
        const candles = generateDailyCandles(10, 150);
        const onActiveIndicatorsChange = vi.fn();

        let projector1: unknown = null;
        let indicatorToggleFn: ((id: IndicatorId) => void) | null = null;

        const vnode1 = ChartContainer({
          ticker: 'AAPL',
          timeframe: '3M',
          candles,
          onActiveIndicatorsChange,
          renderOverlayLayer: (ctx) => {
            projector1 = ctx.projector;
            return null;
          },
        });

        const children1 = React.Children.toArray(vnode1.props.children) as React.ReactElement<any>[];
        const toolbarEl = children1.find(
          (el) => React.isValidElement(el) && typeof (el.props as any)?.onToggleIndicator === 'function'
        );
        expect(toolbarEl).toBeDefined();
        indicatorToggleFn = (toolbarEl!.props as any).onToggleIndicator;

        // Second render with identical candles: projector reference must stay identical
        resetIndices();
        let projector2: unknown = null;
        ChartContainer({
          ticker: 'AAPL',
          timeframe: '3M',
          candles,
          onActiveIndicatorsChange,
          renderOverlayLayer: (ctx) => {
            projector2 = ctx.projector;
            return null;
          },
        });
        expect(projector2).toBe(projector1);

        // Toggle SMA_20: state setter receives concrete array (not updater callback)
        indicatorToggleFn!('SMA_20');
        expect(stateSpies[3]!.setterSpy).toHaveBeenCalledTimes(1);
        const passedState = stateSpies[3]!.setterSpy.mock.calls[0]![0];
        expect(typeof passedState).not.toBe('function');
        expect(passedState).toEqual(['CANDLES', 'VOLUME', 'SMA_20']);
        expect(onActiveIndicatorsChange).toHaveBeenCalledTimes(1);
        expect(onActiveIndicatorsChange).toHaveBeenCalledWith(['CANDLES', 'VOLUME', 'SMA_20']);
      } finally {
        internals.H = oldH;
      }
    });

    it('re-applies the requested 3M focus window across StrictMode teardown and remount (1D -> 3M transition)', () => {
      const { dispatcher, refs, effects, resetIndices } = createMemoAwareHookDispatcher();
      const internals = (React as any)
        .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const oldH = internals.H;
      internals.H = dispatcher;

      const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
      const makeCtx = () =>
        new Proxy(
          { font: '', lineWidth: 1, fillStyle: '', strokeStyle: '' },
          {
            get: (t: any, k: string | symbol) =>
              k === 'measureText'
                ? () => ({ width: 50, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 })
                : k === 'createLinearGradient'
                  ? () => ({ addColorStop: () => {} })
                  : k in t
                    ? t[k]
                    : () => {},
          }
        );

      const makeChartDomEl = (tag: string) => {
        const el: any = {
          tagName: tag.toUpperCase(),
          nodeType: 1,
          style: {},
          classList: { add() {}, remove() {}, contains: () => false },
          clientWidth: 1200,
          clientHeight: 600,
          width: 1200,
          height: 600,
          children: [],
          childNodes: [],
          parentElement: null,
          ownerDocument: null,
          appendChild(c: any) {
            this.children.push(c);
            this.childNodes.push(c);
            c.parentElement = this;
            return c;
          },
          insertBefore(c: any) {
            return this.appendChild(c);
          },
          replaceChild(c: any) {
            return c;
          },
          removeChild(c: any) {
            return c;
          },
          addEventListener() {},
          removeEventListener() {},
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 600 }),
          getClientRects: () => [{ left: 0, top: 0, width: 1200, height: 600 }],
          getContext: () => makeCtx(),
          setAttribute() {},
          removeAttribute() {},
          toggleAttribute() {},
          contains: () => false,
          querySelectorAll: () => [],
        };
        return el;
      };

      const prevGlobals = {
        window: (globalThis as any).window,
        document: (globalThis as any).document,
        location: (globalThis as any).location,
        devicePixelRatio: (globalThis as any).devicePixelRatio,
        requestAnimationFrame: (globalThis as any).requestAnimationFrame,
        cancelAnimationFrame: (globalThis as any).cancelAnimationFrame,
        getComputedStyle: (globalThis as any).getComputedStyle,
        matchMedia: (globalThis as any).matchMedia,
        ResizeObserver: (globalThis as any).ResizeObserver,
      };

      const mockLocation = { href: 'http://localhost:5173/', hostname: 'localhost' };
      const mockWindow: any = {
        devicePixelRatio: 1,
        location: mockLocation,
        navigator: {
          platform: 'Linux x86_64',
          userAgent: 'Mozilla/5.0',
          language: 'en-US',
          languages: ['en-US'],
        },
        getComputedStyle: () => ({ color: 'rgb(0, 0, 0)' }),
        addEventListener() {},
        removeEventListener() {},
        matchMedia: () => ({
          matches: false,
          addListener() {},
          removeListener() {},
          addEventListener() {},
          removeEventListener() {},
        }),
        requestAnimationFrame: (cb: FrameRequestCallback) => {
          const id = rafQueue.length + 1;
          rafQueue.push({ id, cb });
          return id;
        },
        cancelAnimationFrame: (id: number) => {
          const idx = rafQueue.findIndex((item) => item.id === id);
          if (idx !== -1) rafQueue.splice(idx, 1);
        },
        ResizeObserver: class {
          observe() {}
          disconnect() {}
        },
      };
      const mockBody = makeChartDomEl('body');
      const mockDocument: any = {
        body: mockBody,
        defaultView: mockWindow,
        addEventListener() {},
        removeEventListener() {},
        createElement: (tag: string) => {
          const el = makeChartDomEl(tag);
          el.ownerDocument = mockDocument;
          return el;
        },
      };

      (globalThis as any).window = mockWindow;
      (globalThis as any).document = mockDocument;
      (globalThis as any).location = mockLocation;
      (globalThis as any).devicePixelRatio = 1;
      (globalThis as any).requestAnimationFrame = mockWindow.requestAnimationFrame;
      (globalThis as any).cancelAnimationFrame = mockWindow.cancelAnimationFrame;
      (globalThis as any).getComputedStyle = mockWindow.getComputedStyle;
      (globalThis as any).matchMedia = mockWindow.matchMedia;
      (globalThis as any).ResizeObserver = mockWindow.ResizeObserver;

      const flushRaf = () => {
        let guard = 0;
        while (rafQueue.length > 0 && guard++ < 25) {
          const next = rafQueue.shift()!;
          next.cb(performance.now());
        }
      };

      let finalCleanup: (() => void) | void = undefined;
      try {
        const candles = generateDailyCandles(365, 180);

        // Initial remount render (simulating clicking 3M after viewing 1D, with cached 365 bars)
        ChartContainer({
          ticker: 'AAPL',
          timeframe: '3M',
          candles,
          focusRevision: 1,
        });

        const containerEl = makeChartDomEl('div');
        containerEl.ownerDocument = mockDocument;
        refs[0]!.current = containerEl;

        // First StrictMode mount effects: create Chart #1 and set initial 3M focus
        const cleanup1 = effects[0]!.call(undefined);
        refs[1]!.current.applyOptions({ localization: { locale: 'en-US' } });
        effects[1]!.call(undefined);
        expect(typeof cleanup1).toBe('function');

        // StrictMode simulated teardown: destroys Chart #1 and must reset focus tracking refs
        (cleanup1 as () => void)();
        rafQueue.length = 0;
        expect(refs[13]!.current).toBe(0); // sortedCandlesLengthRef
        expect(refs[14]!.current).toBe(''); // lastAppliedTickerRef
        expect(refs[15]!.current).toBe(-1); // lastAppliedFocusRevisionRef

        // Second StrictMode mount render & effects with identical props (same focusRevision=1)
        effects.length = 0;
        resetIndices();
        ChartContainer({
          ticker: 'AAPL',
          timeframe: '3M',
          candles,
          focusRevision: 1,
        });
        finalCleanup = effects[0]!.call(undefined);
        refs[1]!.current.applyOptions({ localization: { locale: 'en-US' } });
        effects[1]!.call(undefined);
        flushRaf();

        const liveRange = refs[1]!.current.timeScale().getVisibleLogicalRange();
        expect(liveRange).not.toBeNull();
        // 3M focus covers ~90 calendar days (~90 bars on daily continuous candles: from ~274 to 364)
        // plus +10 future right-margin bars (to 374), NOT default barSpacing=6 (~1Y / ~200 bars).
        expect(liveRange.to).toBe(374);
        expect(liveRange.from).toBeGreaterThanOrEqual(270);
        expect(liveRange.to - liveRange.from).toBeLessThanOrEqual(105);
      } finally {
        if (typeof finalCleanup === 'function') {
          finalCleanup();
        }
        internals.H = oldH;
        Object.entries(prevGlobals).forEach(([k, v]) => {
          (globalThis as any)[k] = v;
        });
      }
    });
  });

  describe('5. TopHeaderBar Shortcuts (? / Esc) & 1D Drawing Guard', () => {
    it('closes open popovers on Escape and toggles shortcuts popover on ? via global keydown listener', () => {
      const harness = setupGlobalKeyListenerHarness();

      const setAlerts = vi.fn();
      const setProvider = vi.fn();
      const setShortcuts = vi.fn();
      const setSync = vi.fn();

      const internals = (React as any)
        .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const oldH = internals?.H;
      let stateIdx = 0;
      const capturedEffects: Array<() => void> = [];

      if (internals) {
        internals.H = {
          useState: (initial: any) => {
            stateIdx += 1;
            if (stateIdx === 1) return [true, setAlerts];
            if (stateIdx === 2) return [false, setProvider];
            if (stateIdx === 3) return [false, setShortcuts];
            if (stateIdx === 4) return [false, setSync];
            return [initial, vi.fn()];
          },
          useRef: (initial: any) => ({ current: initial }),
          useEffect: (fn: () => void) => {
            capturedEffects.push(fn);
          },
        };
      }

      try {
        TopHeaderBar({
          activeTicker: 'AAPL',
          quote: undefined,
          providerId: 'demo',
          isLoading: false,
          onSelectTimeframe: vi.fn(),
          onRefresh: vi.fn(),
        });

        expect(capturedEffects.length).toBeGreaterThanOrEqual(2);
        capturedEffects.forEach((fn) => fn());

        const keyHandlers = Array.from(harness.listeners.get('keydown') ?? []);
        expect(keyHandlers.length).toBeGreaterThan(0);

        const preventDefault = vi.fn();
        keyHandlers.forEach((fn) =>
          fn({ key: '?', target: null, metaKey: false, ctrlKey: false, altKey: false, preventDefault })
        );
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(setShortcuts).toHaveBeenCalled();
        expect(setAlerts).toHaveBeenCalledWith(false);
        expect(setProvider).toHaveBeenCalledWith(false);
        expect(setSync).toHaveBeenCalledWith(false);

        setShortcuts.mockClear();
        setAlerts.mockClear();
        keyHandlers.forEach((fn) => fn({ key: 'Escape', target: null }));
        expect(setShortcuts).toHaveBeenCalledWith(false);
        expect(setAlerts).toHaveBeenCalledWith(false);
      } finally {
        if (internals) internals.H = oldH;
        harness.restore();
      }
    });

    it('guards s and t drawing shortcuts when activeViewMode is daily_1d', () => {
      const harness = setupGlobalKeyListenerHarness();

      const repo = new InMemoryStorageRepository();
      const provider = new DeterministicDemoProvider();
      const marketStore = createMarketStore(provider);
      const annotationStore = createAnnotationStore(repo);
      const preferencesStore = createPreferencesStore(repo);

      const internals = (React as any)
        .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const oldH = internals?.H;
      let capturedEffect: (() => void) | null = null;
      if (internals) {
        internals.H = {
          useEffect: (fn: () => void) => {
            capturedEffect = fn;
          },
        };
      }

      try {
        useWorkspaceShortcuts({
          activeViewMode: 'daily_1d',
          annotationStore,
          marketStore,
          preferencesStore,
          onToggleSplitPanel: vi.fn(),
          onSelectDaily1D: vi.fn(),
          onSelectHistoricalTimeframe: vi.fn(),
        });

        capturedEffect!();
        const handlers = Array.from(harness.listeners.get('keydown') ?? []);
        handlers.forEach((fn) =>
          fn({ key: 's', target: null, metaKey: false, ctrlKey: false, altKey: false, preventDefault: vi.fn() })
        );
        handlers.forEach((fn) =>
          fn({ key: 't', target: null, metaKey: false, ctrlKey: false, altKey: false, preventDefault: vi.fn() })
        );

        expect(annotationStore.getState().activeTool).toBeNull();
      } finally {
        if (internals) internals.H = oldH;
        harness.restore();
      }
    });
  });

  describe('6. WatchlistSidebar Keyboard Navigation & useCloudSync Mutex', () => {
    it('supports ArrowDown / ArrowUp / Enter keyboard selection in WatchlistSidebar autocomplete', async () => {
      const dom = initMockDom();
      const container = createMockElement('div');
      container.ownerDocument = dom.mockDocument;
      const root = createRoot(container);
      const onAddTicker = vi.fn().mockResolvedValue(undefined);

      try {
        await act(async () => {
          root.render(
            createElement(WatchlistSidebar, {
              watchlists: [
                {
                  id: 'wl-1',
                  name: 'Core',
                  tickers: ['AAPL'],
                  createdAt: 1700000000,
                  updatedAt: 1700000000,
                },
              ],
              activeWatchlistId: 'wl-1',
              activeTicker: 'AAPL',
              quotesByTicker: {},
              searchResults: [
                { ticker: 'NVDA', name: 'NVIDIA Corp', exchange: 'NASDAQ' },
                { ticker: 'NVAX', name: 'Novavax Inc', exchange: 'NASDAQ' },
              ],
              onSelectWatchlist: vi.fn(),
              onCreateWatchlist: vi.fn().mockResolvedValue(undefined),
              onRenameWatchlist: vi.fn().mockResolvedValue(undefined),
              onDeleteWatchlist: vi.fn().mockResolvedValue(undefined),
              onAddTicker,
              onRemoveTicker: vi.fn().mockResolvedValue(undefined),
              onSelectTicker: vi.fn(),
            })
          );
        });

        const inputEl = findElement(
          container,
          (el) => el.attributes?.['data-shortcut-search'] === 'true'
        );
        expect(inputEl).toBeDefined();

        // Type 'NV' to open dropdown
        await act(async () => {
          getReactProps(inputEl).onChange({ target: { value: 'NV' } });
        });

        // ArrowDown twice -> index 1 (NVAX), ArrowUp -> index 0 (NVDA), Enter -> selects NVDA
        await act(async () => {
          getReactProps(inputEl).onKeyDown({ key: 'ArrowDown', preventDefault: vi.fn() });
        });
        await act(async () => {
          getReactProps(inputEl).onKeyDown({ key: 'ArrowDown', preventDefault: vi.fn() });
        });
        await act(async () => {
          getReactProps(inputEl).onKeyDown({ key: 'ArrowUp', preventDefault: vi.fn() });
        });
        await act(async () => {
          getReactProps(inputEl).onKeyDown({ key: 'Enter', preventDefault: vi.fn() });
        });

        expect(onAddTicker).toHaveBeenCalledTimes(1);
        expect(onAddTicker).toHaveBeenCalledWith('wl-1', 'NVDA');
      } finally {
        await act(async () => {
          root.unmount();
        });
        dom.restore();
      }
    });

    it('prevents overlapping concurrent syncs via isSyncingRef mutex and reuses persistent FirebaseSyncClient', async () => {
      const dom = initMockDom();
      const container = createMockElement('div');
      container.ownerDocument = dom.mockDocument;
      const root = createRoot(container);

      const repo = new InMemoryStorageRepository();
      const provider = new DeterministicDemoProvider();
      const marketStore = createMarketStore(provider);
      const watchlistStore = createWatchlistStore(repo);
      const annotationStore = createAnnotationStore(repo);
      const preferencesStore = createPreferencesStore(repo, {
        firebaseApiKey: 'test-firebase-key',
        firebaseProjectId: 'test-firebase-project',
      });
      await watchlistStore.getState().hydrate();

      let resolvePull: ((res: any) => void) | null = null;
      let getPullCount = 0;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
        const method = init?.method ?? 'GET';
        if (method === 'GET' && String(url).includes('/workspaces/')) {
          getPullCount += 1;
          if (getPullCount === 1) {
            return new Promise((resolve) => {
              resolvePull = () =>
                resolve({
                  ok: false,
                  status: 404,
                  text: async () => 'Not found',
                } as unknown as Response);
            });
          }
          return Promise.resolve({
            ok: false,
            status: 404,
            text: async () => 'Not found',
          } as unknown as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => '{}',
        } as unknown as Response);
      });

      let syncApi: UseCloudSyncResult | null = null;
      function HookHarness() {
        syncApi = useCloudSync({
          repo,
          marketStore,
          watchlistStore,
          annotationStore,
          preferencesStore,
          isHydrated: true,
          createProvider: () => provider,
          onProviderAdopted: vi.fn(),
        });
        return null;
      }

      try {
        await act(async () => {
          root.render(createElement(HookHarness));
        });

        const session = {
          uid: 'user-mutex-1',
          email: 'mutex@example.com',
          idToken: 'token-123',
          refreshToken: 'refresh-123',
          expiresAtMs: Date.now() + 3600_000,
        };

        // Fire two overlapping handleSyncNow calls concurrently
        let firstSyncPromise: Promise<void>;
        let secondSyncPromise: Promise<void>;
        await act(async () => {
          firstSyncPromise = syncApi!.handleSyncNow(session);
          secondSyncPromise = syncApi!.handleSyncNow(session);
        });

        // Only 1 GET pull should have started due to isSyncingRef mutex
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        resolvePull!({});
        await act(async () => {
          await Promise.all([firstSyncPromise!, secondSyncPromise!]);
        });

        // 1 GET pull + 1 PATCH push = 2 total fetches (not 4!)
        expect(fetchSpy).toHaveBeenCalledTimes(2);

        // Second sync with identical state reuses persistent FirebaseSyncClient so PATCH push is deduplicated!
        await act(async () => {
          await syncApi!.handleSyncNow(session);
        });
        // Only 1 additional GET pull (PATCH push skipped by persistent client's lastPushedHash)
        expect(fetchSpy).toHaveBeenCalledTimes(3);
        expect(fetchSpy.mock.calls[2]?.[1]?.method ?? 'GET').toBe('GET');
      } finally {
        await act(async () => {
          root.unmount();
        });
        dom.restore();
      }
    });
  });
});
