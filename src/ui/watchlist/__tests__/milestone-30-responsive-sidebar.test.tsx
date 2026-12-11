import React, { act, createElement } from 'react';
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
import { WatchlistSidebar } from '../WatchlistSidebar';

const SAMPLE_WATCHLIST: Watchlist = {
  id: 'wl-1',
  name: 'Core Tech',
  tickers: ['AAPL', 'MSFT', 'NVDA'],
  createdAt: 1700000000,
  updatedAt: 1700000000,
};

const SAMPLE_QUOTES: Record<string, TickerQuote> = {
  AAPL: {
    ticker: 'AAPL',
    price: 225.5,
    change: 2.1,
    changePercent: 0.94,
    high: 226.4,
    low: 223.1,
    open: 223.8,
    previousClose: 223.4,
    timestamp: 1720000000,
  },
};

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
  };
  return el;
}

function initMockDom() {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;

  const mockWindow: any = {
    addEventListener: () => {},
    removeEventListener: () => {},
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
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => null,
    activeElement: null,
    defaultView: mockWindow,
  };

  mockWindow.document = mockDocument;
  (globalThis as any).window = mockWindow;
  (globalThis as any).document = mockDocument;

  return {
    mockDocument,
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

function hasText(node: any, target: string): boolean {
  if (!node) return false;
  if (node.nodeType === 3 && typeof node.nodeValue === 'string') {
    return node.nodeValue.includes(target);
  }
  if (typeof node.textContent === 'string' && node.textContent.includes(target)) {
    return true;
  }
  const props = getReactProps(node);
  if (typeof props.children === 'string' && props.children.includes(target)) {
    return true;
  }
  if (Array.isArray(node.children)) {
    return node.children.some((child: any) => hasText(child, target));
  }
  return false;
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

describe('Milestone 30 TWK-006: Responsive Watchlist Sidebar Overlay & Shortcuts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. renders watchlist-sidebar-backdrop, fixed inset-y-14 left-0 z-40 drawer classes, and lg:static desktop rail classes when responsiveOverlay and isMobileOverlayOpen are true', () => {
    const html = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [SAMPLE_WATCHLIST],
        activeWatchlistId: SAMPLE_WATCHLIST.id,
        activeTicker: 'AAPL',
        quotesByTicker: SAMPLE_QUOTES,
        onSelectWatchlist: vi.fn(),
        onCreateWatchlist: vi.fn().mockResolvedValue(undefined),
        onRenameWatchlist: vi.fn().mockResolvedValue(undefined),
        onDeleteWatchlist: vi.fn().mockResolvedValue(undefined),
        onAddTicker: vi.fn().mockResolvedValue(undefined),
        onRemoveTicker: vi.fn().mockResolvedValue(undefined),
        onSelectTicker: vi.fn(),
        isCollapsed: false,
        responsiveOverlay: true,
        isMobileOverlayOpen: true,
        onCloseMobileOverlay: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="watchlist-sidebar-backdrop"');
    expect(html).toContain('data-testid="watchlist-sidebar"');
    expect(html).toContain('fixed inset-y-14 left-0 z-40');
    expect(html).toContain('lg:static');
    expect(html).toContain('data-testid="watchlist-mobile-close-btn"');

    // When desktop is collapsed (isCollapsed=true) while mobile drawer is open,
    // aside remains visible on mobile drawer and uses lg:hidden on desktop.
    const collapsedDesktopMobileOpenHtml = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [SAMPLE_WATCHLIST],
        activeWatchlistId: SAMPLE_WATCHLIST.id,
        activeTicker: 'AAPL',
        quotesByTicker: SAMPLE_QUOTES,
        onSelectWatchlist: vi.fn(),
        onCreateWatchlist: vi.fn().mockResolvedValue(undefined),
        onRenameWatchlist: vi.fn().mockResolvedValue(undefined),
        onDeleteWatchlist: vi.fn().mockResolvedValue(undefined),
        onAddTicker: vi.fn().mockResolvedValue(undefined),
        onRemoveTicker: vi.fn().mockResolvedValue(undefined),
        onSelectTicker: vi.fn(),
        isCollapsed: true,
        responsiveOverlay: true,
        isMobileOverlayOpen: true,
        onCloseMobileOverlay: vi.fn(),
      })
    );

    expect(collapsedDesktopMobileOpenHtml).toContain('data-testid="watchlist-sidebar-backdrop"');
    expect(collapsedDesktopMobileOpenHtml).toContain('fixed inset-y-14 left-0 z-40');
    expect(collapsedDesktopMobileOpenHtml).toContain('lg:hidden');
    expect(collapsedDesktopMobileOpenHtml).not.toContain('lg:static');
  });

  it('2. invokes onCloseMobileOverlay when clicking watchlist-sidebar-backdrop or watchlist-mobile-close-btn without mutating desktop collapse state', async () => {
    const dom = initMockDom();
    const container = createMockElement('div');
    container.ownerDocument = dom.mockDocument;
    const root = createRoot(container);

    const repo = new InMemoryStorageRepository();
    const preferencesStore = createPreferencesStore(repo);
    await preferencesStore.getState().hydrate();
    expect(preferencesStore.getState().preferences.isSidebarCollapsed).toBe(false);

    const onCloseMobileOverlay = vi.fn();

    try {
      await act(async () => {
        root.render(
          createElement(WatchlistSidebar, {
            watchlists: [SAMPLE_WATCHLIST],
            activeWatchlistId: SAMPLE_WATCHLIST.id,
            activeTicker: 'AAPL',
            quotesByTicker: SAMPLE_QUOTES,
            onSelectWatchlist: vi.fn(),
            onCreateWatchlist: vi.fn().mockResolvedValue(undefined),
            onRenameWatchlist: vi.fn().mockResolvedValue(undefined),
            onDeleteWatchlist: vi.fn().mockResolvedValue(undefined),
            onAddTicker: vi.fn().mockResolvedValue(undefined),
            onRemoveTicker: vi.fn().mockResolvedValue(undefined),
            onSelectTicker: vi.fn(),
            isCollapsed: false,
            responsiveOverlay: true,
            isMobileOverlayOpen: true,
            onCloseMobileOverlay,
          })
        );
      });

      const backdrop = findElement(
        container,
        (el) => el.attributes?.['data-testid'] === 'watchlist-sidebar-backdrop'
      );
      expect(backdrop).toBeTruthy();

      await act(async () => {
        getReactProps(backdrop).onClick();
      });
      expect(onCloseMobileOverlay).toHaveBeenCalledTimes(1);

      const closeBtn = findElement(
        container,
        (el) => el.attributes?.['data-testid'] === 'watchlist-mobile-close-btn'
      );
      expect(closeBtn).toBeTruthy();

      await act(async () => {
        getReactProps(closeBtn).onClick();
      });
      expect(onCloseMobileOverlay).toHaveBeenCalledTimes(2);
      expect(preferencesStore.getState().preferences.isSidebarCollapsed).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.restore();
    }
  });

  it('3. auto-closes mobile overlay when selecting a ticker row, selecting search result, or adding a ticker while isMobileOverlayOpen is true', async () => {
    const dom = initMockDom();
    const container = createMockElement('div');
    container.ownerDocument = dom.mockDocument;
    const root = createRoot(container);

    const onSelectTicker = vi.fn();
    const onAddTicker = vi.fn().mockResolvedValue(undefined);
    const onCloseMobileOverlay = vi.fn();

    try {
      await act(async () => {
        root.render(
          createElement(WatchlistSidebar, {
            watchlists: [SAMPLE_WATCHLIST],
            activeWatchlistId: SAMPLE_WATCHLIST.id,
            activeTicker: 'AAPL',
            quotesByTicker: SAMPLE_QUOTES,
            searchResults: [
              { ticker: 'MSFT', name: 'Microsoft Corp', exchange: 'NASDAQ' },
              { ticker: 'NFLX', name: 'Netflix Inc', exchange: 'NASDAQ' },
            ],
            onSelectWatchlist: vi.fn(),
            onCreateWatchlist: vi.fn().mockResolvedValue(undefined),
            onRenameWatchlist: vi.fn().mockResolvedValue(undefined),
            onDeleteWatchlist: vi.fn().mockResolvedValue(undefined),
            onAddTicker,
            onRemoveTicker: vi.fn().mockResolvedValue(undefined),
            onSelectTicker,
            isCollapsed: false,
            responsiveOverlay: true,
            isMobileOverlayOpen: true,
            onCloseMobileOverlay,
          })
        );
      });

      // Ticker row click
      const nvdaRow = findElement(
        container,
        (el, props) =>
          el.tagName === 'DIV' &&
          typeof props.onClick === 'function' &&
          hasText(el, 'NVDA')
      );
      expect(nvdaRow).toBeTruthy();

      await act(async () => {
        getReactProps(nvdaRow).onClick();
      });
      expect(onSelectTicker).toHaveBeenCalledWith('NVDA');
      expect(onCloseMobileOverlay).toHaveBeenCalledTimes(1);

      // Search autocomplete selection (already in watchlist -> onSelectTicker + auto-close)
      const searchInput = findElement(
        container,
        (el) => el.attributes?.['data-shortcut-search'] === 'true'
      );
      expect(searchInput).toBeTruthy();

      await act(async () => {
        getReactProps(searchInput).onChange({ target: { value: 'MS' } });
      });

      const msftOption = findElement(
        container,
        (el) => el.attributes?.['data-testid'] === 'ticker-search-option-MSFT'
      );
      expect(msftOption).toBeTruthy();

      await act(async () => {
        await getReactProps(msftOption).onClick();
      });
      expect(onSelectTicker).toHaveBeenCalledWith('MSFT');
      expect(onCloseMobileOverlay).toHaveBeenCalledTimes(2);

      // Search autocomplete selection (new ticker -> onAddTicker + auto-close)
      await act(async () => {
        getReactProps(searchInput).onChange({ target: { value: 'NFLX' } });
      });

      const nflxOption = findElement(
        container,
        (el) => el.attributes?.['data-testid'] === 'ticker-search-option-NFLX'
      );
      expect(nflxOption).toBeTruthy();

      await act(async () => {
        await getReactProps(nflxOption).onClick();
      });
      expect(onAddTicker).toHaveBeenCalledWith('wl-1', 'NFLX');
      expect(onCloseMobileOverlay).toHaveBeenCalledTimes(3);

      // Form submit add ticker
      await act(async () => {
        getReactProps(searchInput).onChange({ target: { value: 'TSLA' } });
      });
      const formEl = findElement(container, (el) => el.tagName === 'FORM');
      expect(formEl).toBeTruthy();

      await act(async () => {
        await getReactProps(formEl).onSubmit({ preventDefault: vi.fn() });
      });
      expect(onAddTicker).toHaveBeenCalledWith('wl-1', 'TSLA');
      expect(onCloseMobileOverlay).toHaveBeenCalledTimes(4);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.restore();
    }
  });

  it('4. returns null when isCollapsed is true and isMobileOverlayOpen is false, and preserves legacy static aside when responsiveOverlay is false', () => {
    const collapsedClosedHtml = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [SAMPLE_WATCHLIST],
        activeWatchlistId: SAMPLE_WATCHLIST.id,
        activeTicker: 'AAPL',
        quotesByTicker: SAMPLE_QUOTES,
        onSelectWatchlist: vi.fn(),
        onCreateWatchlist: vi.fn().mockResolvedValue(undefined),
        onRenameWatchlist: vi.fn().mockResolvedValue(undefined),
        onDeleteWatchlist: vi.fn().mockResolvedValue(undefined),
        onAddTicker: vi.fn().mockResolvedValue(undefined),
        onRemoveTicker: vi.fn().mockResolvedValue(undefined),
        onSelectTicker: vi.fn(),
        isCollapsed: true,
        responsiveOverlay: true,
        isMobileOverlayOpen: false,
      })
    );
    expect(collapsedClosedHtml).toBe('');

    const legacyExpandedHtml = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [SAMPLE_WATCHLIST],
        activeWatchlistId: SAMPLE_WATCHLIST.id,
        activeTicker: 'AAPL',
        quotesByTicker: SAMPLE_QUOTES,
        onSelectWatchlist: vi.fn(),
        onCreateWatchlist: vi.fn().mockResolvedValue(undefined),
        onRenameWatchlist: vi.fn().mockResolvedValue(undefined),
        onDeleteWatchlist: vi.fn().mockResolvedValue(undefined),
        onAddTicker: vi.fn().mockResolvedValue(undefined),
        onRemoveTicker: vi.fn().mockResolvedValue(undefined),
        onSelectTicker: vi.fn(),
        isCollapsed: false,
      })
    );
    expect(legacyExpandedHtml).not.toContain('watchlist-sidebar-backdrop');
    expect(legacyExpandedHtml).not.toContain('watchlist-mobile-close-btn');
    expect(legacyExpandedHtml).toContain('flex h-full w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70');
  });

  it('5. useWorkspaceShortcuts routes b, /, and Escape to mobile callbacks when provided and falls back to preferencesStore when omitted', async () => {
    const harness = setupGlobalKeyListenerHarness();
    const prevDocument = (globalThis as any).document;
    const focusSpy = vi.fn();
    const selectSpy = vi.fn();
    (globalThis as any).document = {
      querySelector: (sel: string) => {
        if (sel === '[data-shortcut-search="true"]') {
          return { focus: focusSpy, select: selectSpy };
        }
        return null;
      },
    };

    const repo = new InMemoryStorageRepository();
    const provider = new DeterministicDemoProvider();
    const marketStore = createMarketStore(provider);
    const annotationStore = createAnnotationStore(repo);
    const preferencesStore = createPreferencesStore(repo);
    await preferencesStore.getState().hydrate();

    const internals = (React as any)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const oldH = internals?.H;
    let capturedEffect: (() => void | (() => void)) | null = null;
    if (internals) {
      internals.H = {
        useEffect: (fn: () => void | (() => void)) => {
          capturedEffect = fn;
        },
      };
    }

    try {
      const onCloseMobileSidebar = vi.fn();
      const onToggleSidebar = vi.fn();
      const onOpenSidebarForSearch = vi.fn();
      const onExitMacroView = vi.fn();

      annotationStore.getState().setActiveTool('trendline');

      // Case A: Custom callbacks provided + mobile sidebar open
      useWorkspaceShortcuts({
        activeViewMode: 'macro',
        annotationStore,
        marketStore,
        preferencesStore,
        onToggleSplitPanel: vi.fn(),
        onSelectDaily1D: vi.fn(),
        onSelectHistoricalTimeframe: vi.fn(),
        onExitMacroView,
        isMobileSidebarOpen: true,
        onCloseMobileSidebar,
        onToggleSidebar,
        onOpenSidebarForSearch,
      });

      const cleanupA = capturedEffect!();
      const handlersA = Array.from(harness.listeners.get('keydown') ?? []);
      const dispatchA = (key: string) => {
        const event = {
          key,
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          defaultPrevented: false,
          preventDefault: vi.fn(),
        };
        handlersA.forEach((fn) => fn(event));
      };

      dispatchA('b');
      expect(onToggleSidebar).toHaveBeenCalledTimes(1);
      expect(preferencesStore.getState().preferences.isSidebarCollapsed).toBe(false);

      dispatchA('/');
      expect(onOpenSidebarForSearch).toHaveBeenCalledTimes(1);

      dispatchA('Escape');
      expect(onCloseMobileSidebar).toHaveBeenCalledTimes(1);
      // Escape consumed by mobile sidebar dismiss should not exit macro view or clear activeTool
      expect(onExitMacroView).not.toHaveBeenCalled();
      expect(annotationStore.getState().activeTool).toBe('trendline');

      if (typeof cleanupA === 'function') cleanupA();

      // Case B: Omitted callbacks -> falls back to preferencesStore
      useWorkspaceShortcuts({
        activeViewMode: 'historical',
        annotationStore,
        marketStore,
        preferencesStore,
        onToggleSplitPanel: vi.fn(),
        onSelectDaily1D: vi.fn(),
        onSelectHistoricalTimeframe: vi.fn(),
      });

      const cleanupB = capturedEffect!();
      const handlersB = Array.from(harness.listeners.get('keydown') ?? []);
      const dispatchB = (key: string) => {
        const event = {
          key,
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          defaultPrevented: false,
          preventDefault: vi.fn(),
        };
        handlersB.forEach((fn) => fn(event));
      };

      dispatchB('b');
      await new Promise((r) => setTimeout(r, 10));
      expect(preferencesStore.getState().preferences.isSidebarCollapsed).toBe(true);

      dispatchB('/');
      await new Promise((r) => setTimeout(r, 10));
      expect(preferencesStore.getState().preferences.isSidebarCollapsed).toBe(false);
      expect(focusSpy).toHaveBeenCalled();
      expect(selectSpy).toHaveBeenCalled();

      if (typeof cleanupB === 'function') cleanupB();
    } finally {
      if (internals) internals.H = oldH;
      (globalThis as any).document = prevDocument;
      harness.restore();
    }
  });
});
