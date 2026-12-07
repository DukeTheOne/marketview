import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeterministicDemoNewsProvider } from '../../../core/providers/DeterministicDemoNewsProvider';
import type { NewsDataProvider } from '../../../core/providers/NewsDataProvider';
import { DeterministicDemoProvider } from '../../../core/providers/DeterministicDemoProvider';
import { InMemoryStorageRepository } from '../../../core/repositories/InMemoryStorageRepository';
import type { OHLCVCandle } from '../../../core/schemas/market';
import {
  NEWS_TAB_CATALOG,
  type MarketNewsSnapshot,
  type NewsStory,
  type TickerNewsSnapshot,
} from '../../../core/schemas/news';
import { createAnnotationStore } from '../../../core/stores/annotationStore';
import { createMarketStore } from '../../../core/stores/marketStore';
import { createNewsStore } from '../../../core/stores/newsStore';
import { createPreferencesStore } from '../../../core/stores/preferencesStore';
import { TopHeaderBar } from '../../../ui/layout/TopHeaderBar';
import {
  DEFAULT_BYOK_LLM_CONFIG,
  LOCAL_LLM_CONFIG_STORAGE_KEY,
  clearLocalLlmConfig,
  loadLocalLlmConfig,
  saveLocalLlmConfig,
} from '../../../ui/news/localLlmSettings';
import { KeyboardShortcutsPopover } from '../../../ui/shortcuts/KeyboardShortcutsPopover';
import { StockDetailSplitPanel } from '../../chart/DailySessionSplitView';
import { useWorkspaceShortcuts } from '../../workspace/useWorkspaceShortcuts';
import { NewsAiSettingsModal } from '../NewsAiSettingsModal';
import { NewsDashboardView } from '../NewsDashboardView';
import { StockNewsSection } from '../StockNewsSection';

function generateSampleDailyCandles(count = 25): OHLCVCandle[] {
  const candles: OHLCVCandle[] = [];
  let price = 135;
  for (let i = 0; i < count; i += 1) {
    const timestamp = 1729728000 + i * 86400;
    const open = price;
    const close = Number((price + (i % 2 === 0 ? 1.8 : -0.9)).toFixed(2));
    candles.push({
      timestamp,
      open,
      high: Math.max(open, close) + 1.1,
      low: Math.min(open, close) - 0.8,
      close,
      volume: 12_000_000 + i * 250_000,
    });
    price = close;
  }
  return candles;
}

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

describe('Milestone 24: Market News Window, Stock Catalysts, Header & Shortcuts UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as any).window;
  });

  it('renders loading state initially and full NewsDashboardView with brief, all 7 topic tabs, feed, and inspector', async () => {
    const store = createNewsStore(new DeterministicDemoNewsProvider());
    store.setState({ isLoadingMarket: true });

    const loadingHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(loadingHtml).toContain('data-testid="news-dashboard-view"');
    expect(loadingHtml).toContain('data-testid="news-loading-state"');

    await store.getState().loadMarketNews();

    const html = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="news-brief-strip"');
    expect(html).toContain('data-testid="news-overall-tone-badge"');
    expect(html).toContain('data-testid="news-curation-mode-badge"');
    expect(html).toContain('DEMO · Offline Sample');
    expect(html).toContain('data-testid="news-refresh-btn"');
    expect(html).toContain('data-testid="news-back-to-chart-btn"');

    for (const tab of NEWS_TAB_CATALOG) {
      expect(html).toContain(`data-testid="news-tab-${tab.id}"`);
    }

    expect(html).toContain('data-testid="news-story-feed"');
    expect(html).toContain('data-testid="news-story-inspector"');
    expect(html).toContain('Why It Matters');
    expect(html).toContain('Signal Breakdown');

    // Switch to Tech & AI tab and verify Sector Mover + NVDA/GOOG pills appear
    store.getState().setSelectedTab('tech_ai');
    const techHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(techHtml).toContain('Sector Mover');
    expect(techHtml).toContain('NVDA');
    expect(techHtml).toContain('GOOG');
  });

  it('renders AI Curated · Gemini badge when marketBrief is LLM-curated and renders empty tab state cleanly', async () => {
    const nowSec = 1733558400;
    const sampleStory: NewsStory = {
      id: 'cluster-fed-rates',
      title: 'Federal Reserve Signals Patient Path on Policy Rates',
      summary: 'Officials emphasized data dependence ahead of next FOMC meeting.',
      primaryUrl: 'https://www.federalreserve.gov/newsevents/pressreleases.htm',
      primarySource: 'Federal Reserve',
      sources: [
        {
          sourceName: 'Federal Reserve',
          sourceId: 'fed_press',
          sourceTier: 1,
          title: 'Federal Reserve Signals Patient Path on Policy Rates',
          url: 'https://www.federalreserve.gov/newsevents/pressreleases.htm',
          publishedAt: nowSec,
        },
      ],
      sourceCount: 1,
      publishedAt: nowSec,
      importanceScore: 86,
      impactTier: 'high',
      tone: 'mixed',
      catalyst: 'central_bank',
      sectors: ['macro_policy'],
      relatedTickers: [],
      placementScope: 'market_only',
      isSystemicPromotion: false,
      whyItMatters: 'Rate path uncertainty keeps Treasury yields and growth multiples sensitive.',
      signalTrace: 'Tier-1 official release · Central Bank',
      isLlmEnriched: true,
      isEstimated: false,
    };

    const llmProvider: NewsDataProvider = {
      id: 'proxy-news-llm',
      getMarketNews: async (): Promise<MarketNewsSnapshot> => ({
        stories: [sampleStory],
        brief: {
          overallTone: 'Cautious',
          bullets: [
            'Fed officials reiterated data-dependent rate stance.',
            'Treasury yields remain the primary equity valuation anchor.',
          ],
          curationMode: 'llm_gemini',
          modelLabel: 'gemini-2.5-flash',
          updatedAt: nowSec,
        },
        fetchedAt: nowSec,
        isEstimated: false,
        providerId: 'proxy-news-llm',
        curationNotice: null,
      }),
      getTickerNews: async (ticker): Promise<TickerNewsSnapshot> => ({
        ticker,
        stories: [],
        aiBrief: null,
        fetchedAt: nowSec,
        isEstimated: false,
        providerId: 'proxy-news-llm',
      }),
      getLlmStatus: async () => ({
        serverLlmConfigured: true,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      }),
      generateTickerAiBrief: async () => null,
    };

    const store = createNewsStore(llmProvider);
    await store.getState().loadMarketNews();

    const html = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(html).toContain('AI Curated · Gemini');
    expect(html).toContain('Cautious');
    expect(html).toContain('AI Enriched');
    expect(html).not.toContain('DEMO · Offline Sample');

    // Switch to healthcare where no stories exist
    store.getState().setSelectedTab('healthcare');
    const emptyTabHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(emptyTabHtml).toContain('data-testid="news-tab-empty"');
    expect(emptyTabHtml).toContain('data-testid="news-story-inspector-empty"');
  });

  it('preserves StockDetailSplitPanel lower placeholder when newsStore is omitted and renders StockNewsSection when wired', async () => {
    const dailyCandles = generateSampleDailyCandles(25);

    const legacyHtml = renderToStaticMarkup(
      createElement(StockDetailSplitPanel, {
        ticker: 'NVDA',
        dailyCandles,
      })
    );
    expect(legacyHtml).toContain('data-testid="split-panel-lower-reserved"');
    expect(legacyHtml).not.toContain('data-testid="stock-news-section"');

    const store = createNewsStore(new DeterministicDemoNewsProvider());
    await store.getState().loadMarketNews();
    await store.getState().loadTickerNews('NVDA');

    const wiredHtml = renderToStaticMarkup(
      createElement(StockDetailSplitPanel, {
        ticker: 'NVDA',
        dailyCandles,
        minimalistMode: true,
        newsStore: store,
        onSelectTicker: vi.fn(),
      })
    );
    expect(wiredHtml).not.toContain('data-testid="split-panel-lower-reserved"');
    expect(wiredHtml).toContain('data-testid="stock-news-section"');
    expect(wiredHtml).toContain('News &amp; Catalysts');
    expect(wiredHtml).toContain('Sector Mover');
    // Co-mentioned ticker pill (GOOG on NVDA's panel)
    expect(wiredHtml).toContain('data-testid="stock-news-co-ticker-GOOG"');
    // AI Brief button hidden when neither server LLM nor BYOK is configured
    expect(wiredHtml).not.toContain('data-testid="stock-ai-brief-btn"');
  });

  it('renders AI Brief button and Stock AI Brief card when LLM is enabled and aiBrief is populated', async () => {
    const nowSec = 1733558400;
    const provider: NewsDataProvider = {
      id: 'proxy-news',
      getMarketNews: async (): Promise<MarketNewsSnapshot> => ({
        stories: [],
        brief: {
          overallTone: 'Mixed',
          bullets: ['Market awaiting catalysts.'],
          curationMode: 'deterministic',
          modelLabel: null,
          updatedAt: nowSec,
        },
        fetchedAt: nowSec,
        isEstimated: false,
        providerId: 'proxy-news',
        curationNotice: null,
      }),
      getTickerNews: async (ticker): Promise<TickerNewsSnapshot> => ({
        ticker,
        stories: [
          {
            id: 'nvda-earnings-1',
            title: 'Nvidia Beats Data Center Revenue Expectations',
            summary: 'Hyperscaler demand drove strong quarter-over-quarter growth.',
            primaryUrl: 'https://www.cnbc.com/nvidia-earnings',
            primarySource: 'CNBC',
            sources: [
              {
                sourceName: 'CNBC',
                sourceId: 'cnbc_tech',
                sourceTier: 1,
                title: 'Nvidia Beats Data Center Revenue Expectations',
                url: 'https://www.cnbc.com/nvidia-earnings',
                publishedAt: nowSec,
              },
            ],
            sourceCount: 1,
            publishedAt: nowSec,
            importanceScore: 84,
            impactTier: 'high',
            tone: 'bullish',
            catalyst: 'earnings',
            sectors: ['tech_ai'],
            relatedTickers: ['NVDA'],
            placementScope: 'stock_only',
            isSystemicPromotion: false,
            whyItMatters: 'Confirms sustained enterprise AI capex momentum.',
            signalTrace: 'Tier-1 · Earnings · Bellwether (NVDA)',
            isLlmEnriched: false,
            isEstimated: false,
          },
        ],
        aiBrief: {
          bullets: [
            'Data center demand continues to outpace supply expectations.',
            'Watch gross margin trajectory into next quarter guidance.',
          ],
          tone: 'bullish',
          modelLabel: 'gemini-2.5-flash',
          updatedAt: nowSec,
        },
        fetchedAt: nowSec,
        isEstimated: false,
        providerId: 'proxy-news',
      }),
      getLlmStatus: async () => ({
        serverLlmConfigured: true,
        provider: 'gemini',
        model: 'gemini-2.5-flash',
      }),
      generateTickerAiBrief: async () => null,
    };

    const store = createNewsStore(provider);
    await store.getState().checkLlmStatus();
    await store.getState().loadTickerNews('NVDA');

    const html = renderToStaticMarkup(
      createElement(StockNewsSection, {
        ticker: 'NVDA',
        newsStore: store,
        onSelectTicker: vi.fn(),
      })
    );
    expect(html).toContain('data-testid="stock-ai-brief-btn"');
    expect(html).toContain('data-testid="stock-ai-brief-card"');
    expect(html).toContain('NVDA AI Catalyst Brief');
    expect(html).toContain('Data center demand continues to outpace supply expectations.');
  });

  it('renders NewsAiSettingsModal with local-only notice and persists BYOK config strictly to localStorage', () => {
    const closedHtml = renderToStaticMarkup(
      createElement(NewsAiSettingsModal, {
        isOpen: false,
        serverLlmStatus: {
          serverLlmConfigured: false,
          provider: 'none',
          model: null,
        },
        byokConfig: DEFAULT_BYOK_LLM_CONFIG,
        onSave: vi.fn(),
        onClear: vi.fn(),
        onClose: vi.fn(),
      })
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      createElement(NewsAiSettingsModal, {
        isOpen: true,
        serverLlmStatus: {
          serverLlmConfigured: false,
          provider: 'none',
          model: null,
        },
        byokConfig: {
          enabled: true,
          provider: 'openai_compatible',
          apiKey: 'sk-test-1234',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
        },
        onSave: vi.fn(),
        onClear: vi.fn(),
        onClose: vi.fn(),
      })
    );
    expect(openHtml).toContain('data-testid="news-ai-settings-modal"');
    expect(openHtml).toContain('data-testid="news-byok-local-notice"');
    expect(openHtml).toContain(
      'Stored locally in this browser only — never uploaded to Cloud Sync.'
    );
    expect(openHtml).toContain('data-testid="news-byok-base-url-input"');

    // Test browser-local helper with mocked localStorage
    const storageMap = new Map<string, string>();
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
      },
    };

    const saved = saveLocalLlmConfig({
      enabled: true,
      provider: 'gemini',
      apiKey: 'AIzaTestKey',
      baseUrl: '',
      model: 'gemini-2.5-flash',
    });
    expect(saved.enabled).toBe(true);
    expect(storageMap.has(LOCAL_LLM_CONFIG_STORAGE_KEY)).toBe(true);
    expect(loadLocalLlmConfig()).toEqual(saved);

    const cleared = clearLocalLlmConfig();
    expect(cleared).toEqual(DEFAULT_BYOK_LLM_CONFIG);
    expect(loadLocalLlmConfig()).toEqual(DEFAULT_BYOK_LLM_CONFIG);
  });

  it('renders TopHeaderBar News toggle button, KeyboardShortcutsPopover n entry, and wires n / Escape shortcuts', () => {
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
        onToggleNewsView: vi.fn(),
      })
    );
    expect(inactiveHtml).toContain('data-testid="toggle-news-view-btn"');
    expect(inactiveHtml).toMatch(
      /data-testid="toggle-news-view-btn"[^>]*aria-pressed="false"/
    );
    expect(inactiveHtml).toMatch(
      /data-testid="toggle-split-panel-btn"[^>]*aria-pressed="true"/
    );

    const activeHtml = renderToStaticMarkup(
      createElement(TopHeaderBar, {
        activeTicker: 'AAPL',
        activeViewMode: 'news',
        quote: undefined,
        providerId: 'yahoo',
        isLoading: false,
        isSplitPanelOpen: true,
        onToggleSplitPanel: vi.fn(),
        onSelectTimeframe: vi.fn(),
        onRefresh: vi.fn(),
        onToggleMacroView: vi.fn(),
        onToggleNewsView: vi.fn(),
        onExitNewsToChart: vi.fn(),
      })
    );
    expect(activeHtml).toMatch(
      /data-testid="toggle-news-view-btn"[^>]*aria-pressed="true"/
    );
    expect(activeHtml).toMatch(
      /data-testid="toggle-split-panel-btn"[^>]*aria-pressed="false"/
    );
    expect(activeHtml).toContain('data-testid="header-ticker-exit-news-btn"');

    const shortcutsHtml = renderToStaticMarkup(
      createElement(KeyboardShortcutsPopover, {
        isOpen: true,
        onClose: vi.fn(),
        minimalistMode: true,
      })
    );
    expect(shortcutsHtml).toContain('Toggle Market News');

    // Shortcut hook verification
    const harness = setupGlobalKeyListenerHarness();
    const repo = new InMemoryStorageRepository();
    const provider = new DeterministicDemoProvider();
    const marketStore = createMarketStore(provider);
    const annotationStore = createAnnotationStore(repo);
    const preferencesStore = createPreferencesStore(repo);

    const onToggleNewsView = vi.fn();
    const onExitNewsView = vi.fn();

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
        activeViewMode: 'news',
        annotationStore,
        marketStore,
        preferencesStore,
        onToggleSplitPanel: vi.fn(),
        onSelectDaily1D: vi.fn(),
        onSelectHistoricalTimeframe: vi.fn(),
        onToggleNewsView,
        onExitNewsView,
      });

      capturedEffect!();
      const handlers = Array.from(harness.listeners.get('keydown') ?? []);
      expect(handlers.length).toBeGreaterThan(0);

      const preventN = vi.fn();
      handlers.forEach((fn) =>
        fn({
          key: 'n',
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: preventN,
        })
      );
      expect(onToggleNewsView).toHaveBeenCalledTimes(1);
      expect(preventN).toHaveBeenCalledTimes(1);

      // Drawing shortcuts s/t are suppressed in 'news' mode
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

      // Escape exits 'news' mode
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
      expect(onExitNewsView).toHaveBeenCalledTimes(1);
    } finally {
      if (internals) internals.H = oldH;
      harness.restore();
    }
  });
});
