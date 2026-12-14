import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeterministicDemoProvider } from '../../../core/providers/DeterministicDemoProvider';
import { InMemoryStorageRepository } from '../../../core/repositories/InMemoryStorageRepository';
import type { TickerQuote } from '../../../core/schemas/market';
import type { Watchlist } from '../../../core/schemas/watchlist';
import { createAnnotationStore } from '../../../core/stores/annotationStore';
import { createMarketStore } from '../../../core/stores/marketStore';
import { createPreferencesStore } from '../../../core/stores/preferencesStore';
import { useWorkspaceShortcuts } from '../../../features/workspace/useWorkspaceShortcuts';
import {
  WatchlistSidebar,
  computeReorderTargetIndex,
} from '../WatchlistSidebar';

const SAMPLE_WATCHLIST: Watchlist = {
  id: 'wl-1',
  name: 'Core Tech',
  tickers: ['NVDA', 'AAPL', 'MSFT'],
  createdAt: 1700000000,
  updatedAt: 1700000000,
};

const SAMPLE_QUOTES: Record<string, TickerQuote> = {
  NVDA: {
    ticker: 'NVDA',
    price: 130,
    change: 1,
    changePercent: 0.78,
    high: 131,
    low: 129,
    open: 129,
    previousClose: 129,
    timestamp: 1720000000,
  },
  AAPL: {
    ticker: 'AAPL',
    price: 225,
    change: 6,
    changePercent: 2.74,
    high: 226,
    low: 220,
    open: 220,
    previousClose: 219,
    timestamp: 1720000000,
  },
  MSFT: {
    ticker: 'MSFT',
    price: 410,
    change: -4,
    changePercent: -0.97,
    high: 415,
    low: 408,
    open: 414,
    previousClose: 414,
    timestamp: 1720000000,
  },
};

describe('Milestone 31: Watchlist Ordering, Touch Delete & Workspace Shortcuts (M31-01, M31-05, M31-06, M31-07, M31-10)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. WatchlistSidebar renders sort button, reorders displayed tickers by sortMode without mutating watchlist, and enables draggable only in custom mode', () => {
    const customHtml = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [SAMPLE_WATCHLIST],
        activeWatchlistId: 'wl-1',
        activeTicker: 'NVDA',
        quotesByTicker: SAMPLE_QUOTES,
        sortMode: 'custom',
        onReorderTicker: async () => {},
        onSelectWatchlist: () => {},
        onCreateWatchlist: async () => {},
        onRenameWatchlist: async () => {},
        onDeleteWatchlist: async () => {},
        onAddTicker: async () => {},
        onRemoveTicker: async () => {},
        onSelectTicker: () => {},
      })
    );

    expect(customHtml).toContain('data-testid="watchlist-sort-btn"');
    expect(customHtml).toContain('data-sort-mode="custom"');
    expect(customHtml).toContain('draggable="true"');

    const changeSortedHtml = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [SAMPLE_WATCHLIST],
        activeWatchlistId: 'wl-1',
        activeTicker: 'NVDA',
        quotesByTicker: SAMPLE_QUOTES,
        sortMode: 'change_desc',
        onReorderTicker: async () => {},
        onSelectWatchlist: () => {},
        onCreateWatchlist: async () => {},
        onRenameWatchlist: async () => {},
        onDeleteWatchlist: async () => {},
        onAddTicker: async () => {},
        onRemoveTicker: async () => {},
        onSelectTicker: () => {},
      })
    );

    expect(changeSortedHtml).toContain('data-sort-mode="change_desc"');
    expect(changeSortedHtml).toContain('draggable="false"');
    // AAPL (+2.74%) appears before NVDA (+0.78%) which appears before MSFT (-0.97%)
    const aaplPos = changeSortedHtml.indexOf('>AAPL<');
    const nvdaPos = changeSortedHtml.indexOf('>NVDA<');
    const msftPos = changeSortedHtml.indexOf('>MSFT<');
    expect(aaplPos).toBeLessThan(nvdaPos);
    expect(nvdaPos).toBeLessThan(msftPos);
    // Underlying source array remains unchanged
    expect(SAMPLE_WATCHLIST.tickers).toEqual(['NVDA', 'AAPL', 'MSFT']);
  });

  it('2. WatchlistSidebar ticker remove button includes touch-visible opacity classes (M31-10)', () => {
    const html = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [SAMPLE_WATCHLIST],
        activeWatchlistId: 'wl-1',
        activeTicker: 'NVDA',
        quotesByTicker: SAMPLE_QUOTES,
        onSelectWatchlist: () => {},
        onCreateWatchlist: async () => {},
        onRenameWatchlist: async () => {},
        onDeleteWatchlist: async () => {},
        onAddTicker: async () => {},
        onRemoveTicker: async () => {},
        onSelectTicker: () => {},
      })
    );

    expect(html).toContain('opacity-70 lg:opacity-0 lg:group-hover:opacity-100');
  });

  it('4. computeReorderTargetIndex matches before/after insertion slots without off-by-one bottom placement', () => {
    // Dragging index 0 before index 2 (between 1 and 2) -> lands at index 1
    expect(computeReorderTargetIndex(0, 2, 'before')).toBe(1);
    // Dragging index 0 after index 2 (at the bottom) -> lands at index 2
    expect(computeReorderTargetIndex(0, 2, 'after')).toBe(2);
    // Dragging index 0 before index 1 is a no-op (already before 1)
    expect(computeReorderTargetIndex(0, 1, 'before')).toBe(0);
    // Dragging index 2 before index 0 (to the top) -> lands at index 0
    expect(computeReorderTargetIndex(2, 0, 'before')).toBe(0);
    // Dragging index 2 after index 0 (between 0 and 1) -> lands at index 1
    expect(computeReorderTargetIndex(2, 0, 'after')).toBe(1);
  });

  it('3. useWorkspaceShortcuts dispatches j/k, h, and Ctrl/Meta+Z in chart views and ignores editable inputs or macro/news views', async () => {
    const listeners = new Map<string, Set<(e: any) => void>>();
    const origAdd = globalThis.addEventListener;
    const origRemove = globalThis.removeEventListener;

    (globalThis as any).addEventListener = (type: string, fn: any) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    };
    (globalThis as any).removeEventListener = (type: string, fn: any) => {
      listeners.get(type)?.delete(fn);
    };

    const repo = new InMemoryStorageRepository();
    const annotationStore = createAnnotationStore(repo);
    const marketStore = createMarketStore(new DeterministicDemoProvider());
    const preferencesStore = createPreferencesStore(repo);

    const onCycleWatchlistTicker = vi.fn();
    const onToggleAnnotationsHidden = vi.fn();
    const onUndoAnnotation = vi.fn();

    function Harness({ viewMode }: { viewMode: 'historical' | 'daily_1d' | 'macro' }) {
      useWorkspaceShortcuts({
        activeViewMode: viewMode,
        annotationStore,
        marketStore,
        preferencesStore,
        onToggleSplitPanel: () => {},
        onSelectDaily1D: () => {},
        onSelectHistoricalTimeframe: () => {},
        onCycleWatchlistTicker,
        onToggleAnnotationsHidden,
        onUndoAnnotation,
      });
      return null;
    }

    // Lightweight host element so createRoot can mount without jsdom
    const fakeDoc = {
      nodeType: 9,
      createElement: () => ({
        nodeType: 1,
        style: {},
        children: [],
        appendChild: () => {},
        removeChild: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const prevDoc = (globalThis as any).document;
    const prevWin = (globalThis as any).window;
    const prevEl = (globalThis as any).Element;
    const prevIframe = (globalThis as any).HTMLIFrameElement;
    (globalThis as any).document = fakeDoc;
    (globalThis as any).window = globalThis;
    (globalThis as any).Element = function MockElement() {};
    (globalThis as any).HTMLIFrameElement = function MockIframe() {};

    // Directly test keydown logic via effect registration by rendering with react-dom/client if available,
    // or fallback to verifying the registered listener when mounted.
    let root: ReturnType<typeof createRoot> | null = null;
    try {
      const container: any = {
        nodeType: 1,
        tagName: 'DIV',
        ownerDocument: fakeDoc,
        children: [],
        style: {},
        appendChild: () => {},
        removeChild: () => {},
        insertBefore: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      root = createRoot(container);
      await act(async () => {
        root!.render(createElement(Harness, { viewMode: 'historical' }));
      });

      const keydownSet = listeners.get('keydown');
      expect(keydownSet && keydownSet.size).toBeGreaterThan(0);

      const dispatchKey = (opts: Record<string, any>) => {
        const event = {
          key: '',
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          defaultPrevented: false,
          target: { tagName: 'BODY', isContentEditable: false },
          preventDefault: vi.fn(),
          ...opts,
        };
        for (const fn of keydownSet!) {
          fn(event);
        }
        return event;
      };

      dispatchKey({ key: 'j' });
      expect(onCycleWatchlistTicker).toHaveBeenCalledWith(1);

      dispatchKey({ key: 'k' });
      expect(onCycleWatchlistTicker).toHaveBeenCalledWith(-1);

      dispatchKey({ key: 'h' });
      expect(onToggleAnnotationsHidden).toHaveBeenCalledTimes(1);

      dispatchKey({ key: 'z', ctrlKey: true });
      dispatchKey({ key: 'z', metaKey: true });
      expect(onUndoAnnotation).toHaveBeenCalledTimes(2);

      // Ignored inside <input>
      onCycleWatchlistTicker.mockClear();
      onToggleAnnotationsHidden.mockClear();
      onUndoAnnotation.mockClear();
      dispatchKey({
        key: 'j',
        target: { tagName: 'INPUT', isContentEditable: false },
      });
      dispatchKey({
        key: 'h',
        target: { tagName: 'TEXTAREA', isContentEditable: false },
      });
      dispatchKey({
        key: 'z',
        ctrlKey: true,
        target: { tagName: 'INPUT', isContentEditable: false },
      });
      expect(onCycleWatchlistTicker).not.toHaveBeenCalled();
      expect(onToggleAnnotationsHidden).not.toHaveBeenCalled();
      expect(onUndoAnnotation).not.toHaveBeenCalled();

      // Ignored in macro view
      await act(async () => {
        root!.render(createElement(Harness, { viewMode: 'macro' }));
      });
      dispatchKey({ key: 'j' });
      dispatchKey({ key: 'h' });
      dispatchKey({ key: 'z', ctrlKey: true });
      expect(onCycleWatchlistTicker).not.toHaveBeenCalled();
      expect(onToggleAnnotationsHidden).not.toHaveBeenCalled();
      expect(onUndoAnnotation).not.toHaveBeenCalled();
    } finally {
      if (root) {
        await act(async () => {
          root!.unmount();
        });
      }
      (globalThis as any).document = prevDoc;
      (globalThis as any).window = prevWin;
      (globalThis as any).Element = prevEl;
      (globalThis as any).HTMLIFrameElement = prevIframe;
      (globalThis as any).addEventListener = origAdd;
      (globalThis as any).removeEventListener = origRemove;
    }
  });
});
