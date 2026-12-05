import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeterministicDemoMacroProvider } from '../../../core/providers/DeterministicDemoMacroProvider';
import type { MacroDataProvider } from '../../../core/providers/MacroDataProvider';
import { DeterministicDemoProvider } from '../../../core/providers/DeterministicDemoProvider';
import { InMemoryStorageRepository } from '../../../core/repositories/InMemoryStorageRepository';
import {
  MACRO_INDICATOR_CATALOG,
  type MacroIndicatorId,
  type MacroSeriesSnapshot,
} from '../../../core/schemas/macro';
import { createAnnotationStore } from '../../../core/stores/annotationStore';
import { createMacroStore } from '../../../core/stores/macroStore';
import { createMarketStore } from '../../../core/stores/marketStore';
import { createPreferencesStore } from '../../../core/stores/preferencesStore';
import { TopHeaderBar } from '../../../ui/layout/TopHeaderBar';
import { useWorkspaceShortcuts } from '../../workspace/useWorkspaceShortcuts';
import { InfoHubView } from '../InfoHubView';

function setupGlobalKeyListenerHarness() {
  const listeners = new Map<string, Set<(e: any) => void>>();
  const prevAdd = (globalThis as any).addEventListener;
  const prevRemove = (globalThis as any).removeEventListener;

  (globalThis as any).addEventListener = (evt: string, cb: (e: any) => void) => {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt)!.add(cb);
  };
  (globalThis as any).removeEventListener = (
    evt: string,
    cb: (e: any) => void
  ) => {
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

describe('Milestone 23: Zero-Scroll Macro Scorecard, Inline Drawer, Header & Shortcuts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders MacroPulseStrip, all 12 scorecard rows collapsed by default, and inline drawer on expansion', async () => {
    const store = createMacroStore(new DeterministicDemoMacroProvider());
    await store.getState().loadAll();

    const html = renderToStaticMarkup(
      createElement(InfoHubView, {
        macroStore: store,
        onBackToChart: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="info-hub-view"');
    expect(html).toContain('data-testid="macro-source-badge"');
    expect(html).toContain('DEMO · Offline Sample');
    expect(html).toContain('data-testid="macro-category-all"');
    expect(html).toContain('data-testid="macro-category-inflation"');
    expect(html).toContain('data-testid="macro-category-labor"');
    expect(html).toContain('data-testid="macro-category-rates"');
    expect(html).toContain('data-testid="macro-category-growth"');
    expect(html).toContain('data-testid="macro-back-to-chart-btn"');
    expect(html).toContain('data-testid="macro-refresh-btn"');

    // Macro Pulse strip with Stocks, USD, Bonds
    expect(html).toContain('data-testid="macro-pulse-strip"');
    expect(html).toContain('data-testid="macro-pulse-stocks"');
    expect(html).toContain('data-testid="macro-pulse-usd"');
    expect(html).toContain('data-testid="macro-pulse-bonds"');

    // Full-width 12-row scorecard table
    expect(html).toContain('data-testid="macro-scorecard-table"');
    for (const def of MACRO_INDICATOR_CATALOG) {
      expect(html).toContain(`data-testid="macro-row-${def.id}"`);
    }

    // Daily-updated Treasury series appear first
    const pos10Y = html.indexOf('data-testid="macro-row-TREASURY_10Y"');
    const posSpread = html.indexOf('data-testid="macro-row-YIELD_SPREAD_10Y2Y"');
    const posCpi = html.indexOf('data-testid="macro-row-CPI_YOY"');
    expect(pos10Y).toBeGreaterThan(-1);
    expect(posSpread).toBeGreaterThan(pos10Y);
    expect(posCpi).toBeGreaterThan(posSpread);

    // Zero expanded drawers by default (zero-scroll layout)
    expect(html).not.toContain('data-testid="macro-expanded-drawer-');

    // Expanding CPI_YOY opens inline drawer with ruleTrace, Fed 2% Target, compact 176px SVG chart, and 5 recent readings
    store.getState().toggleExpandedIndicator('CPI_YOY');
    const cpiHtml = renderToStaticMarkup(
      createElement(InfoHubView, {
        macroStore: store,
        onBackToChart: vi.fn(),
      })
    );

    expect(cpiHtml).toContain('data-testid="macro-expanded-drawer-CPI_YOY"');
    expect(cpiHtml).toContain('Why this signal fired');
    expect(cpiHtml).toContain('Fed 2% Target');
    expect(cpiHtml).toContain('data-testid="macro-history-chart"');
    expect(cpiHtml).toContain('<svg');
    expect(cpiHtml).not.toContain('preserveAspectRatio="none"');
    expect(cpiHtml).toContain('viewBox="0 0 760 176"');
    expect(cpiHtml).toContain('data-testid="macro-horizon-btn-1Y"');
    expect(cpiHtml).toContain('data-testid="macro-horizon-btn-5Y"');
    expect(cpiHtml).toContain('data-testid="macro-horizon-btn-10Y"');
    expect(cpiHtml).toContain('data-testid="macro-horizon-btn-MAX"');
    expect(cpiHtml).toContain('data-testid="macro-recent-readings-table"');

    const tbodyMatch = cpiHtml.match(
      /data-testid="macro-recent-readings-table"[\s\S]*?<tbody[^>]*>([\s\S]*?)<\/tbody>/
    );
    expect(tbodyMatch).not.toBeNull();
    const recentRowCount = (tbodyMatch![1]!.match(/<tr/g) ?? []).length;
    expect(recentRowCount).toBe(5);
  });

  it('renders loading state before series arrive and renders zero-anchored bar charts for expanded NONFARM_PAYROLLS_MOM', async () => {
    const store = createMacroStore(new DeterministicDemoMacroProvider());
    store.setState({ isLoading: true });
    const loadingHtml = renderToStaticMarkup(
      createElement(InfoHubView, {
        macroStore: store,
        onBackToChart: vi.fn(),
      })
    );
    expect(loadingHtml).toContain('data-testid="macro-loading-state"');

    await store.getState().loadAll();
    store.getState().setSelectedCategory('labor');
    store.getState().toggleExpandedIndicator('NONFARM_PAYROLLS_MOM');

    const barHtml = renderToStaticMarkup(
      createElement(InfoHubView, {
        macroStore: store,
        onBackToChart: vi.fn(),
      })
    );
    expect(barHtml).toContain('data-testid="macro-expanded-drawer-NONFARM_PAYROLLS_MOM"');
    expect(barHtml).toContain('0 Jobs');
    expect(barHtml).toContain('<rect');
    expect(barHtml).toContain('data-testid="macro-row-UNEMPLOYMENT_RATE"');
    expect(barHtml).toContain('data-testid="macro-row-INITIAL_JOBLESS_CLAIMS"');
    expect(barHtml).not.toContain('data-testid="macro-row-CPI_YOY"');
  });

  it('renders FRED · Official badge when backed by live FRED snapshots and FRED + DEMO when mixed', async () => {
    const demo = new DeterministicDemoMacroProvider();
    const demoAll = await demo.getAllSeries();

    const fredAll = Object.fromEntries(
      Object.entries(demoAll).map(([k, v]) => [
        k,
        { ...v, source: 'fred', isEstimated: false },
      ])
    ) as Record<MacroIndicatorId, MacroSeriesSnapshot>;

    const fredProvider: MacroDataProvider = {
      id: 'fred',
      getSeries: async (id) => fredAll[id],
      getAllSeries: async () => fredAll,
    };

    const fredStore = createMacroStore(fredProvider);
    await fredStore.getState().loadAll();

    const fredHtml = renderToStaticMarkup(
      createElement(InfoHubView, {
        macroStore: fredStore,
        onBackToChart: vi.fn(),
      })
    );
    expect(fredHtml).toContain('FRED · Official');
    expect(fredHtml).not.toContain('DEMO · Offline Sample');

    const mixedAll = {
      ...fredAll,
      CPI_YOY: demoAll.CPI_YOY,
    };
    const mixedProvider: MacroDataProvider = {
      id: 'mixed',
      getSeries: async (id) => mixedAll[id],
      getAllSeries: async () => mixedAll,
    };
    const mixedStore = createMacroStore(mixedProvider);
    await mixedStore.getState().loadAll();

    const mixedHtml = renderToStaticMarkup(
      createElement(InfoHubView, {
        macroStore: mixedStore,
        onBackToChart: vi.fn(),
      })
    );
    expect(mixedHtml).toContain('FRED + DEMO');
  });

  it('renders TopHeaderBar toggle-macro-view-btn with aria-pressed="true" when activeViewMode === "macro" and never highlights Info alongside Macro', () => {
    const inactiveHtml = renderToStaticMarkup(
      createElement(TopHeaderBar, {
        activeTicker: 'AAPL',
        activeViewMode: 'historical',
        quote: undefined,
        providerId: 'yahoo',
        isLoading: false,
        isSplitPanelOpen: true,
        onToggleSplitPanel: vi.fn(),
        onSelectTimeframe: vi.fn(),
        onRefresh: vi.fn(),
        onToggleMacroView: vi.fn(),
      })
    );
    expect(inactiveHtml).toContain('data-testid="toggle-macro-view-btn"');
    expect(inactiveHtml).toMatch(/data-testid="toggle-macro-view-btn"[^>]*aria-pressed="false"/);
    expect(inactiveHtml).toMatch(/data-testid="toggle-split-panel-btn"[^>]*aria-pressed="true"/);

    const activeHtml = renderToStaticMarkup(
      createElement(TopHeaderBar, {
        activeTicker: 'AAPL',
        activeViewMode: 'macro',
        quote: undefined,
        providerId: 'yahoo',
        isLoading: false,
        isSplitPanelOpen: true,
        onToggleSplitPanel: vi.fn(),
        onSelectTimeframe: vi.fn(),
        onRefresh: vi.fn(),
        onToggleMacroView: vi.fn(),
        onExitMacroToChart: vi.fn(),
      })
    );
    expect(activeHtml).toContain('data-testid="toggle-macro-view-btn"');
    expect(activeHtml).toMatch(/data-testid="toggle-macro-view-btn"[^>]*aria-pressed="true"/);
    expect(activeHtml).toMatch(/data-testid="toggle-split-panel-btn"[^>]*aria-pressed="false"/);
    expect(activeHtml).toContain('data-testid="header-ticker-exit-macro-btn"');
  });

  it('wires m toggle, Escape exit from macro mode, and suppresses s/t drawing shortcuts in macro mode', () => {
    const harness = setupGlobalKeyListenerHarness();
    const repo = new InMemoryStorageRepository();
    const provider = new DeterministicDemoProvider();
    const marketStore = createMarketStore(provider);
    const annotationStore = createAnnotationStore(repo);
    const preferencesStore = createPreferencesStore(repo);

    const onToggleMacroView = vi.fn();
    const onExitMacroView = vi.fn();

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
        activeViewMode: 'macro',
        annotationStore,
        marketStore,
        preferencesStore,
        onToggleSplitPanel: vi.fn(),
        onSelectDaily1D: vi.fn(),
        onSelectHistoricalTimeframe: vi.fn(),
        onToggleMacroView,
        onExitMacroView,
      });

      capturedEffect!();
      const handlers = Array.from(harness.listeners.get('keydown') ?? []);
      expect(handlers.length).toBeGreaterThan(0);

      const preventM = vi.fn();
      handlers.forEach((fn) =>
        fn({
          key: 'm',
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: preventM,
        })
      );
      expect(onToggleMacroView).toHaveBeenCalledTimes(1);
      expect(preventM).toHaveBeenCalledTimes(1);

      handlers.forEach((fn) =>
        fn({
          key: 's',
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: vi.fn(),
        })
      );
      handlers.forEach((fn) =>
        fn({
          key: 't',
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: vi.fn(),
        })
      );
      expect(annotationStore.getState().activeTool).toBeNull();

      handlers.forEach((fn) =>
        fn({
          key: 'Escape',
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: vi.fn(),
        })
      );
      expect(onExitMacroView).toHaveBeenCalledTimes(1);
    } finally {
      if (internals) internals.H = oldH;
      harness.restore();
    }
  });
});
