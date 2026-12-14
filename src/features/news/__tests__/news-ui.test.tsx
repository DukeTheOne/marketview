import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeterministicDemoNewsProvider } from '../../../core/providers/DeterministicDemoNewsProvider';
import type { NewsDataProvider } from '../../../core/providers/NewsDataProvider';
import { DeterministicDemoProvider } from '../../../core/providers/DeterministicDemoProvider';
import { InMemoryStorageRepository } from '../../../core/repositories/InMemoryStorageRepository';
import type { OHLCVCandle } from '../../../core/schemas/market';
import { buildMarketNewsBriefsByTab } from '../../../core/analytics/newsScoring';
import {
  NEWS_TAB_CATALOG,
  type MarketNewsSnapshot,
  type NewsStory,
  type StorySummaryResult,
  type TickerEarningsSnapshot,
  type TickerNewsSnapshot,
} from '../../../core/schemas/news';
import { createAnnotationStore } from '../../../core/stores/annotationStore';
import { createMarketStore } from '../../../core/stores/marketStore';
import {
  createNewsStore,
  selectStoriesForNewsTab,
} from '../../../core/stores/newsStore';
import { createPreferencesStore } from '../../../core/stores/preferencesStore';
import { TopHeaderBar } from '../../../ui/layout/TopHeaderBar';
import { WatchlistSidebar } from '../../../ui/watchlist/WatchlistSidebar';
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
import { NewsBriefStrip } from '../NewsBriefStrip';
import { NewsDashboardView } from '../NewsDashboardView';
import { NewsStoryInspector } from '../NewsStoryInspector';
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

  it('renders loading state initially and NewsDashboardView list mode with brief, all 7 topic tabs, and single-line feed before opening detail view', async () => {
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
    expect(store.getState().selectedStoryId).toBeNull();

    const listHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );

    expect(listHtml).toContain('data-testid="news-brief-strip"');
    expect(listHtml).toContain('data-testid="news-overall-tone-badge"');
    expect(listHtml).toContain('data-testid="news-curation-mode-badge"');
    expect(listHtml).toContain('DEMO · Offline Sample');
    expect(listHtml).toContain('data-testid="news-refresh-btn"');
    expect(listHtml).toContain('data-testid="news-back-to-chart-btn"');

    for (const tab of NEWS_TAB_CATALOG) {
      expect(listHtml).toContain(`data-testid="news-tab-${tab.id}"`);
    }

    expect(listHtml).toContain('data-testid="news-story-feed"');
    expect(listHtml).not.toContain('data-testid="news-story-inspector"');
    expect(listHtml).not.toContain('data-testid="news-detail-back-btn"');

    // Switch to Tech & AI tab and verify NVDA/GOOG ticker pills appear on list rows
    store.getState().setSelectedTab('tech_ai');
    const techListHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(techListHtml).toContain('NVDA');
    expect(techListHtml).toContain('GOOG');

    // Select a story to enter Detail Mode
    const techStories = selectStoriesForNewsTab(
      store.getState().marketStories,
      'tech_ai'
    );
    store.getState().setSelectedStoryId(techStories[0]!.id);
    const detailHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(detailHtml).toContain('data-testid="news-detail-header"');
    expect(detailHtml).toContain('data-testid="news-detail-back-btn"');
    expect(detailHtml).toContain('Back to News');
    expect(detailHtml).toContain('data-testid="news-story-inspector"');
    expect(detailHtml).toContain('Market Impact');
    expect(detailHtml).toContain('Article Summary');
    expect(detailHtml).toContain('Signal Breakdown');
    expect(detailHtml).toContain('Coverage Cluster');
    expect(detailHtml).toContain('Sector Mover');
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
      articleSummary:
        'Federal Reserve officials stressed data dependence ahead of the next FOMC meeting. Policymakers highlighted sticky services inflation as a reason for patience. Treasury yields held steady near 4.25%.',
      summaryAccessStatus: 'full',
      summarySource: 'Federal Reserve',
      summaryCurationMode: 'llm_gemini',
      summaryModelLabel: 'gemini-2.5-flash',
    };

    const llmProvider: NewsDataProvider = {
      id: 'proxy-news-llm',
      getMarketNews: async (): Promise<MarketNewsSnapshot> => {
        const baseBriefs = buildMarketNewsBriefsByTab([sampleStory], {
          nowSec,
          isEstimated: false,
        });
        return {
          stories: [sampleStory],
          briefsByTab: {
            ...baseBriefs,
            headline: {
              tabId: 'headline',
              overallTone: 'Cautious',
              keyPoints: [
                'Fed officials reiterated a data-dependent rate stance ahead of upcoming CPI data.',
              ],
              marketImpact:
                'Treasury yields remain the primary equity valuation anchor.',
              summary:
                'Fed officials reiterated a data-dependent rate stance while Treasury yields remain the primary equity valuation anchor.',
              storyCount24h: 1,
              isQuiet: false,
              curationMode: 'llm_gemini',
              modelLabel: 'gemini-2.5-flash',
              updatedAt: nowSec,
            },
          },
          fetchedAt: nowSec,
          isEstimated: false,
          providerId: 'proxy-news-llm',
          curationNotice: null,
        };
      },
      getTickerNews: async (ticker): Promise<TickerNewsSnapshot> => ({
        ticker,
        stories: [],
        aiBrief: null,
        fetchedAt: nowSec,
        isEstimated: false,
        providerId: 'proxy-news-llm',
      }),
      getTickerEarnings: async (ticker): Promise<TickerEarningsSnapshot> => ({
        ticker,
        latestFiling: null,
        secSearchUrl: 'https://www.sec.gov/edgar/searchedgar/companysearch',
        nextEarningsDate: null,
        nextEarningsTiming: 'unknown',
        isNextEarningsEstimated: true,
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
      getStorySummary: async (story): Promise<StorySummaryResult> => ({
        storyId: story.id,
        articleSummary: story.articleSummary ?? 'Extracted summary prose.',
        whyItMatters: story.whyItMatters,
        accessStatus: 'full',
        sourceUsed: story.primarySource,
        curationMode: 'llm_gemini',
        modelLabel: 'gemini-2.5-flash',
        fetchedAt: nowSec,
      }),
    };

    const store = createNewsStore(llmProvider);
    await store.getState().loadMarketNews();

    const listHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(listHtml).toContain('AI Curated · Gemini');
    expect(listHtml).toContain('Cautious');
    expect(listHtml).not.toContain('DEMO · Offline Sample');

    // Detail mode renders AI Enriched badge in NewsStoryInspector
    store.getState().setSelectedStoryId(sampleStory.id);
    const detailHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(detailHtml).toContain('AI Enriched');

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
    expect(emptyTabHtml).not.toContain('data-testid="news-story-inspector"');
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
        briefsByTab: buildMarketNewsBriefsByTab([], {
          nowSec,
          isEstimated: false,
        }),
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
            articleSummary: null,
            summaryAccessStatus: 'none',
            summarySource: null,
            summaryCurationMode: null,
            summaryModelLabel: null,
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
      getTickerEarnings: async (ticker): Promise<TickerEarningsSnapshot> => ({
        ticker,
        latestFiling: null,
        secSearchUrl: 'https://www.sec.gov/edgar/searchedgar/companysearch',
        nextEarningsDate: null,
        nextEarningsTiming: 'unknown',
        isNextEarningsEstimated: true,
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
      getStorySummary: async (story): Promise<StorySummaryResult> => ({
        storyId: story.id,
        articleSummary: 'Extracted summary prose.',
        whyItMatters: story.whyItMatters,
        accessStatus: 'full',
        sourceUsed: story.primarySource,
        curationMode: 'deterministic',
        modelLabel: null,
        fetchedAt: nowSec,
      }),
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

function makeUiNewsStory(
  overrides: Partial<NewsStory> & Pick<NewsStory, 'id' | 'impactTier'>
): NewsStory {
  const nowSec = 1765000000;
  return {
    title: `Headline ${overrides.id}`,
    summary: `Summary for ${overrides.id}.`,
    primaryUrl: `https://example.com/articles/${overrides.id}`,
    primarySource: 'CNBC',
    sources: [
      {
        sourceName: 'CNBC',
        sourceId: 'cnbc_tech',
        sourceTier: 1,
        title: `Headline ${overrides.id}`,
        url: `https://example.com/articles/${overrides.id}`,
        publishedAt: nowSec - 600,
      },
    ],
    sourceCount: 1,
    publishedAt: nowSec - 600,
    importanceScore:
      overrides.impactTier === 'critical'
        ? 92
        : overrides.impactTier === 'high'
          ? 74
          : overrides.impactTier === 'notable'
            ? 54
            : overrides.impactTier === 'routine'
              ? 32
              : 12,
    tone: 'neutral',
    catalyst: 'market_move',
    sectors: ['tech_ai'],
    relatedTickers: ['NVDA'],
    placementScope: 'both',
    isSystemicPromotion: false,
    whyItMatters: `UniqueWhyItMatters_${overrides.id}`,
    signalTrace: 'Tier-1 · Market Move',
    isLlmEnriched: false,
    isEstimated: false,
    articleSummary: null,
    summaryAccessStatus: 'none',
    summarySource: null,
    summaryCurationMode: null,
    summaryModelLabel: null,
    ...overrides,
  };
}

function makeUiNewsProvider(
  marketStories: NewsStory[],
  tickerStoriesBySymbol: Record<string, NewsStory[]>,
  earningsBySymbol: Record<string, Partial<TickerEarningsSnapshot>> = {}
): NewsDataProvider {
  const nowSec = 1765000000;
  return {
    id: 'm25-ui-test-provider',
    getMarketNews: async () => ({
      stories: marketStories,
      briefsByTab: buildMarketNewsBriefsByTab(marketStories, {
        nowSec,
        isEstimated: false,
      }),
      fetchedAt: nowSec,
      isEstimated: false,
      providerId: 'm25-ui-test-provider',
      curationNotice: null,
    }),
    getTickerNews: async (ticker) => ({
      ticker,
      stories: tickerStoriesBySymbol[ticker] ?? [],
      aiBrief: null,
      fetchedAt: nowSec,
      isEstimated: false,
      providerId: 'm25-ui-test-provider',
    }),
    getTickerEarnings: async (ticker) => ({
      ticker,
      latestFiling: {
        form: '10-Q',
        filingDate: '2026-11-20',
        reportDate: '2026-10-25',
        url: 'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000199/nvda-20261025.htm',
      },
      secSearchUrl: 'https://www.sec.gov/edgar/browse/?CIK=0001045810',
      nextEarningsDate: '2027-02-24',
      nextEarningsTiming: 'unknown',
      isNextEarningsEstimated: true,
      fetchedAt: nowSec,
      isEstimated: false,
      providerId: 'm25-ui-test-provider',
      ...earningsBySymbol[ticker],
    }),
    getLlmStatus: async () => ({
      serverLlmConfigured: false,
      provider: 'none',
      model: null,
    }),
    generateTickerAiBrief: async () => null,
    getStorySummary: async (story): Promise<StorySummaryResult> => ({
      storyId: story.id,
      articleSummary:
        'Full extracted article sentence one with concrete figures. Sentence two detailing management outlook. Sentence three covering competitive positioning.',
      whyItMatters: story.whyItMatters,
      accessStatus: 'full',
      sourceUsed: story.primarySource,
      curationMode: 'deterministic',
      modelLabel: null,
      fetchedAt: nowSec,
    }),
  };
}

describe('Milestone 25: List-to-Detail Flow & Impact Filtering UI', () => {
  it('renders unified list mode without inspector/routine/noise stories, and hides brief/tabs/feed in detail mode', async () => {
    const highTech = makeUiNewsStory({
      id: 'tech-high-1',
      impactTier: 'high',
      importanceScore: 76,
      sectors: ['tech_ai'],
      relatedTickers: ['NVDA', 'AMD'],
    });
    const notableTech = makeUiNewsStory({
      id: 'tech-notable-1',
      impactTier: 'notable',
      importanceScore: 55,
      sectors: ['tech_ai'],
      relatedTickers: ['AVGO'],
    });
    const routineTech = makeUiNewsStory({
      id: 'tech-routine-1',
      impactTier: 'routine',
      importanceScore: 30,
      sectors: ['tech_ai'],
      relatedTickers: ['INTC'],
    });

    const store = createNewsStore(
      makeUiNewsProvider([highTech, notableTech, routineTech], {})
    );
    await store.getState().loadMarketNews();

    // 1. List Mode on Headline tab
    const listHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(listHtml).toContain('data-testid="news-brief-strip"');
    expect(listHtml).toContain('data-testid="news-story-feed"');
    expect(listHtml).toContain('data-testid="news-unified-list"');
    expect(listHtml).not.toContain('data-testid="news-spotlight-section"');
    expect(listHtml).not.toContain('Top Catalysts');
    expect(listHtml).not.toContain('Other Notable Stories');
    expect(listHtml).toContain('data-testid="news-story-card-tech-high-1"');
    expect(listHtml).toContain('data-testid="news-story-card-tech-notable-1"');
    expect(listHtml).not.toContain('data-testid="news-story-inspector"');
    expect(listHtml).not.toContain('data-testid="news-detail-back-btn"');
    // Unified single-line rows omit whyItMatters in list mode
    expect(listHtml).not.toContain('UniqueWhyItMatters_tech-high-1');
    expect(listHtml).not.toContain('UniqueWhyItMatters_tech-notable-1');

    // Sector tab must also exclude routine stories
    store.getState().setSelectedTab('tech_ai');
    const techListHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(techListHtml).toContain('data-testid="news-story-card-tech-high-1"');
    expect(techListHtml).not.toContain('data-testid="news-story-card-tech-routine-1"');

    // 2. Detail Mode when selectedStoryId is set
    store.getState().setSelectedTab('headline');
    store.getState().setSelectedStoryId('tech-high-1');
    const detailHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(detailHtml).toContain('data-testid="news-detail-header"');
    expect(detailHtml).toContain('data-testid="news-detail-back-btn"');
    expect(detailHtml).toContain('Back to News');
    expect(detailHtml).toContain('data-testid="news-story-inspector"');
    expect(detailHtml).toContain('Market Impact');
    expect(detailHtml).toContain('Article Summary');
    expect(detailHtml).toContain('Signal Breakdown');
    expect(detailHtml).toContain('Coverage Cluster');
    expect(detailHtml).toContain('UniqueWhyItMatters_tech-high-1');

    expect(detailHtml).not.toContain('data-testid="news-brief-strip"');
    expect(detailHtml).not.toContain('data-testid="news-tab-headline"');
    expect(detailHtml).not.toContain('data-testid="news-story-feed"');
  });

  it('caps StockNewsSection to top 3 actionable stories with Show more and handles Routine-only filtered empty state', async () => {
    const nvdaStories: NewsStory[] = [
      makeUiNewsStory({ id: 'nvda-h1', impactTier: 'critical', importanceScore: 95 }),
      makeUiNewsStory({ id: 'nvda-h2', impactTier: 'high', importanceScore: 78 }),
      makeUiNewsStory({ id: 'nvda-m1', impactTier: 'notable', importanceScore: 60 }),
      makeUiNewsStory({ id: 'nvda-m2', impactTier: 'notable', importanceScore: 55 }),
      makeUiNewsStory({ id: 'nvda-m3', impactTier: 'notable', importanceScore: 50 }),
      makeUiNewsStory({ id: 'nvda-l1', impactTier: 'routine', importanceScore: 30 }),
      makeUiNewsStory({ id: 'nvda-l2', impactTier: 'noise', importanceScore: 15 }),
    ];

    const aaplRoutineOnly: NewsStory[] = [
      makeUiNewsStory({
        id: 'aapl-l1',
        impactTier: 'routine',
        importanceScore: 32,
        relatedTickers: ['AAPL'],
      }),
      makeUiNewsStory({
        id: 'aapl-l2',
        impactTier: 'routine',
        importanceScore: 28,
        relatedTickers: ['AAPL'],
      }),
    ];

    const store = createNewsStore(
      makeUiNewsProvider([], {
        NVDA: nvdaStories,
        AAPL: aaplRoutineOnly,
      })
    );
    await store.getState().loadTickerNews('NVDA');
    await store.getState().loadTickerNews('AAPL');

    // 5 Actionable + 1 Routine + 1 Noise -> renders top 3 Actionable + Show more (2 more)
    const nvdaHtml = renderToStaticMarkup(
      createElement(StockNewsSection, {
        ticker: 'NVDA',
        newsStore: store,
        onSelectTicker: vi.fn(),
      })
    );
    const articleMatches = nvdaHtml.match(/data-testid="stock-news-story-/g) ?? [];
    expect(articleMatches).toHaveLength(3);
    expect(nvdaHtml).toContain('data-testid="stock-news-story-nvda-h1"');
    expect(nvdaHtml).toContain('data-testid="stock-news-story-nvda-h2"');
    expect(nvdaHtml).toContain('data-testid="stock-news-story-nvda-m1"');
    expect(nvdaHtml).not.toContain('data-testid="stock-news-story-nvda-m2"');
    expect(nvdaHtml).not.toContain('data-testid="stock-news-story-nvda-l1"');
    expect(nvdaHtml).toContain('data-testid="stock-news-show-more-btn"');
    expect(nvdaHtml).toContain('2 more');
    expect(nvdaHtml).toContain('target="_blank"');
    expect(nvdaHtml).toContain('rel="noopener noreferrer"');

    // 0 Actionable + 2 Routine -> renders filtered-empty state with Show 2 routine headlines
    const aaplHtml = renderToStaticMarkup(
      createElement(StockNewsSection, {
        ticker: 'AAPL',
        newsStore: store,
        onSelectTicker: vi.fn(),
      })
    );
    expect(aaplHtml).toContain('data-testid="stock-news-filtered-empty"');
    expect(aaplHtml).toContain(
      'No critical, high, or notable news for AAPL right now.'
    );
    expect(aaplHtml).toContain('data-testid="stock-news-show-low-impact-btn"');
    expect(aaplHtml).toContain('Show 2 routine headlines');
    expect(aaplHtml).not.toContain('data-testid="stock-news-story-');
  });
});

describe('Milestone 26: Compact Watchlist, Spotlight Hierarchy & SEC Earnings Strip UI', () => {
  it('renders compact w-56 WatchlistSidebar with icon-only Add ticker button', () => {
    const html = renderToStaticMarkup(
      createElement(WatchlistSidebar, {
        watchlists: [
          {
            id: 'wl-1',
            name: 'Core',
            tickers: ['NVDA', 'AAPL'],
            createdAt: 1765000000,
            updatedAt: 1765000000,
          },
        ],
        activeWatchlistId: 'wl-1',
        activeTicker: 'NVDA',
        quotesByTicker: {},
        onSelectWatchlist: vi.fn(),
        onCreateWatchlist: vi.fn(async () => {}),
        onRenameWatchlist: vi.fn(async () => {}),
        onDeleteWatchlist: vi.fn(async () => {}),
        onAddTicker: vi.fn(async () => {}),
        onRemoveTicker: vi.fn(async () => {}),
        onSelectTicker: vi.fn(),
      })
    );

    expect(html).toContain('w-56');
    expect(html).toContain('data-shortcut-search="true"');
    expect(html).toContain('Add ticker (e.g. NVDA, NFLX)...');
    expect(html).toContain('aria-label="Add ticker"');
    expect(html).not.toContain('<span>Add</span>');
  });

  it('renders NewsDashboardView unified list with 10-item cap Show more, catalyst pills, and signalTrace badge tooltips', async () => {
    const marketStories: NewsStory[] = [
      makeUiNewsStory({
        id: 'crit-1',
        impactTier: 'critical',
        importanceScore: 95,
        catalyst: 'central_bank',
        signalTrace: 'Official primary release · Central Bank · High-magnitude shock',
      }),
      makeUiNewsStory({
        id: 'high-1',
        impactTier: 'high',
        importanceScore: 78,
        catalyst: 'earnings',
        signalTrace: '2-source convergence · Earnings · Bellwether (NVDA)',
      }),
      makeUiNewsStory({
        id: 'high-2',
        impactTier: 'high',
        importanceScore: 72,
      }),
      ...Array.from({ length: 10 }, (_, idx) =>
        makeUiNewsStory({
          id: `notable-${idx + 1}`,
          impactTier: 'notable',
          importanceScore: 60 - idx,
        })
      ),
    ];

    const store = createNewsStore(makeUiNewsProvider(marketStories, {}));
    await store.getState().loadMarketNews();

    const html = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="news-unified-list"');
    expect(html).not.toContain('data-testid="news-spotlight-section"');
    expect(html).not.toContain('Top Catalysts');
    expect(html).not.toContain('Other Notable Stories');
    expect(html).not.toContain('UniqueWhyItMatters_crit-1');
    expect(html).not.toContain('UniqueWhyItMatters_notable-1');
    expect(html).toContain('Central Bank');
    expect(html).toContain('Earnings');
    expect(html).toContain('data-testid="news-feed-show-more-btn"');
    expect(html).toContain('3 more');
    expect(html).toContain(
      'Why Critical: Official primary release · Central Bank · High-magnitude shock'
    );
  });

  it('renders StockEarningsStrip for stocks (NVDA, AAPL) and hides it for ETFs (SPY, QQQ)', async () => {
    const dailyCandles = generateSampleDailyCandles(25);
    const store = createNewsStore(
      makeUiNewsProvider([], {}, {
        AAPL: {
          nextEarningsDate: '2027-01-28',
          nextEarningsTiming: 'amc',
          isNextEarningsEstimated: false,
        },
      })
    );
    await store.getState().loadTickerEarnings('NVDA');
    await store.getState().loadTickerEarnings('AAPL');

    const nvdaHtml = renderToStaticMarkup(
      createElement(StockDetailSplitPanel, {
        ticker: 'NVDA',
        dailyCandles,
        minimalistMode: true,
        newsStore: store,
      })
    );
    expect(nvdaHtml).toContain('data-testid="stock-earnings-strip"');
    expect(nvdaHtml).toContain('data-testid="stock-latest-earnings-link"');
    expect(nvdaHtml).toContain('10-Q · Nov 20, 2026');
    expect(nvdaHtml).toContain('data-testid="stock-next-earnings-date"');
    expect(nvdaHtml).toContain('data-testid="stock-next-earnings-est-badge"');
    expect(nvdaHtml).toContain('Est.');

    const aaplHtml = renderToStaticMarkup(
      createElement(StockDetailSplitPanel, {
        ticker: 'AAPL',
        dailyCandles,
        minimalistMode: true,
        newsStore: store,
      })
    );
    expect(aaplHtml).toContain('data-testid="stock-earnings-strip"');
    expect(aaplHtml).toContain('data-testid="stock-next-earnings-timing-badge"');
    expect(aaplHtml).toContain('AMC');

    for (const etf of ['SPY', 'QQQ']) {
      const etfHtml = renderToStaticMarkup(
        createElement(StockDetailSplitPanel, {
          ticker: etf,
          dailyCandles,
          minimalistMode: true,
          newsStore: store,
        })
      );
      expect(etfHtml).not.toContain('data-testid="stock-earnings-strip"');
      expect(etfHtml).toContain('data-testid="stock-news-section"');
    }
  });
});

describe('Milestone 27: Per-Category 24h Briefs & Unified 48h Feed UI', () => {
  it('updates NewsBriefStrip per tab, renders Quiet-day state for 25h-47h categories, and enforces 48h cap in tab counts and feed', async () => {
    const nowSec = 1765000000;
    const tech24h = makeUiNewsStory({
      id: 'tech-24h-1',
      title: 'Nvidia Launches Enterprise AI Rack Architecture',
      impactTier: 'high',
      importanceScore: 80,
      tone: 'bullish',
      catalyst: 'product_launch',
      sectors: ['tech_ai'],
      relatedTickers: ['NVDA'],
      publishedAt: nowSec - 2 * 3600,
    });
    const health30h = makeUiNewsStory({
      id: 'health-30h-1',
      title: 'Eli Lilly Outlines Manufacturing Expansion Schedule',
      impactTier: 'notable',
      importanceScore: 58,
      tone: 'bullish',
      catalyst: 'sector_trend',
      sectors: ['healthcare'],
      relatedTickers: ['LLY'],
      publishedAt: nowSec - 30 * 3600,
    });
    const energy50h = makeUiNewsStory({
      id: 'energy-50h-stale',
      title: 'Old Energy Headline Beyond 48 Hours',
      impactTier: 'critical',
      importanceScore: 95,
      tone: 'bearish',
      catalyst: 'geopolitics',
      sectors: ['energy'],
      relatedTickers: ['XOM'],
      publishedAt: nowSec - 50 * 3600,
    });

    const store = createNewsStore(
      makeUiNewsProvider([tech24h, health30h, energy50h], {})
    );
    await store.getState().loadMarketNews();

    // 1. Headline tab: shows 48h stories (tech24h + health30h = 2), excludes 50h energy story
    const headlineHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(headlineHtml).toContain('data-testid="news-brief-heading"');
    expect(headlineHtml).toContain("Headline · Today&#x27;s Brief");
    expect(headlineHtml).toContain('data-testid="news-brief-count"');
    expect(headlineHtml).toContain('1 story · 24h');
    expect(headlineHtml).toContain('data-testid="news-brief-keypoints"');
    expect(headlineHtml).toContain('data-testid="news-brief-market-impact"');
    expect(headlineHtml).toContain('Headline (2)');
    expect(headlineHtml).toContain('Tech &amp; AI (1)');
    expect(headlineHtml).toContain('Healthcare (1)');
    expect(headlineHtml).toContain('Energy (0)');
    expect(headlineHtml).not.toContain('Old Energy Headline Beyond 48 Hours');
    expect(headlineHtml).not.toContain(
      'Nvidia Launches Enterprise AI Rack Architecture (CNBC)'
    );

    // 2. Tech & AI tab: updates heading & narrative for Tech & AI
    store.getState().setSelectedTab('tech_ai');
    const techHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(techHtml).toContain("Tech &amp; AI · Today&#x27;s Brief");
    expect(techHtml).toContain('1 story · 24h');
    expect(techHtml).toContain('NVDA');

    // 3. Healthcare tab: 0 stories within 24h -> Quiet badge + Quiet day message, while 30h story remains in 48h unified feed
    store.getState().setSelectedTab('healthcare');
    const healthHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(healthHtml).toContain("Healthcare · Today&#x27;s Brief");
    expect(healthHtml).toContain('Quiet');
    expect(healthHtml).toContain('0 stories · 24h');
    expect(healthHtml).toContain(
      'Quiet day in Healthcare — no major catalysts in the last 24h.'
    );
    expect(healthHtml).toContain('data-testid="news-unified-list"');
    expect(healthHtml).toContain('data-testid="news-story-card-health-30h-1"');

    // 4. Energy tab: only 50h stale story -> excluded from 48h feed, shows 48h empty copy
    store.getState().setSelectedTab('energy');
    const energyHtml = renderToStaticMarkup(
      createElement(NewsDashboardView, {
        newsStore: store,
        onSelectTicker: vi.fn(),
        onBackToChart: vi.fn(),
      })
    );
    expect(energyHtml).toContain('data-testid="news-tab-empty"');
    expect(energyHtml).toContain(
      'No actionable stories in the last 48 hours for this topic.'
    );
  });
});

describe('Milestone 28: Full-Article Story Summaries & High-Signal Briefs UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('NewsBriefStrip renders concrete keyPoints bullets + Market Impact with zero meta-filler, and italic quiet-day message when empty', () => {
    const activeHtml = renderToStaticMarkup(
      createElement(NewsBriefStrip, {
        brief: {
          tabId: 'macro_policy',
          overallTone: 'Cautious',
          keyPoints: [
            'Fed held the target range at 4.25%-4.50% citing sticky shelter inflation.',
            '10-year Treasury yields steadied at 4.28% after payrolls surprised to the upside.',
          ],
          marketImpact:
            'Higher-for-longer policy pricing keeps Treasury yields and long-duration tech multiples sensitive.',
          summary: 'Joined summary text.',
          storyCount24h: 2,
          isQuiet: false,
          curationMode: 'deterministic',
          modelLabel: null,
          updatedAt: 1765000000,
        },
        tabLabel: 'Macro & Policy',
        isEstimated: false,
      })
    );

    expect(activeHtml).toContain('data-testid="news-brief-keypoints"');
    expect(activeHtml).toContain('data-testid="news-brief-market-impact"');
    expect(activeHtml).toContain('Market Impact');
    expect(activeHtml).toContain('4.25%-4.50%');
    expect(activeHtml).not.toMatch(/coverage over the last 24 hours/i);
    expect(activeHtml).not.toContain('data-testid="news-brief-summary"');

    const quietHtml = renderToStaticMarkup(
      createElement(NewsBriefStrip, {
        brief: {
          tabId: 'energy',
          overallTone: 'Quiet',
          keyPoints: [],
          marketImpact: null,
          summary: 'Quiet day in Energy — no major catalysts in the last 24h.',
          storyCount24h: 0,
          isQuiet: true,
          curationMode: 'deterministic',
          modelLabel: null,
          updatedAt: 1765000000,
        },
        tabLabel: 'Energy',
        isEstimated: false,
      })
    );

    expect(quietHtml).toContain('data-testid="news-brief-summary"');
    expect(quietHtml).toContain('italic');
    expect(quietHtml).toContain(
      'Quiet day in Energy — no major catalysts in the last 24h.'
    );
    expect(quietHtml).not.toContain('data-testid="news-brief-keypoints"');
  });

  it('NewsStoryInspector renders Market Impact, Article Summary, source provenance, paywall badge, loading skeleton, and error retry', () => {
    const fullStory = makeUiNewsStory({
      id: 'full-1',
      impactTier: 'critical',
      whyItMatters:
        'Accelerates Blackwell GPU capex cycle for NVDA and TSMC suppliers.',
      articleSummary:
        'Nvidia unveiled next-generation Rubin rack systems for Q3 2026 deployment. Hyperscalers committed $14 billion in initial capacity reservations. Management lifted gross margin guidance by 120 bps to 75.4%.',
      summaryAccessStatus: 'full',
      summarySource: 'CNBC',
      summaryCurationMode: 'deterministic',
    });

    const fullHtml = renderToStaticMarkup(
      createElement(NewsStoryInspector, {
        story: fullStory,
        onSelectTicker: vi.fn(),
      })
    );
    expect(fullHtml).toContain('data-testid="inspector-why-it-matters"');
    expect(fullHtml).toContain('Market Impact');
    expect(fullHtml).not.toContain('Why It Matters');
    expect(fullHtml).toContain('data-testid="inspector-article-summary"');
    expect(fullHtml).toContain('Article Summary');
    expect(fullHtml).toContain('data-testid="inspector-summary-source"');
    expect(fullHtml).toContain('via CNBC');
    expect(fullHtml).toContain('data-testid="inspector-article-summary-text"');
    expect(fullHtml).toContain('$14 billion in initial capacity reservations');
    expect(fullHtml).not.toContain('data-testid="inspector-summary-paywall-badge"');

    const paywalledStory = makeUiNewsStory({
      id: 'paywall-1',
      impactTier: 'high',
      articleSummary:
        'Related reporting highlights steady aerospace delivery schedules across North America. Boeing and suppliers expect stable Q4 output.',
      summaryAccessStatus: 'paywalled_fallback',
      summarySource: null,
    });
    const paywallHtml = renderToStaticMarkup(
      createElement(NewsStoryInspector, {
        story: paywalledStory,
        onSelectTicker: vi.fn(),
      })
    );
    expect(paywallHtml).toContain('data-testid="inspector-summary-paywall-badge"');
    expect(paywallHtml).toContain('Preview only (paywalled)');

    const loadingStory = makeUiNewsStory({
      id: 'loading-1',
      impactTier: 'notable',
      articleSummary: null,
      summaryAccessStatus: 'none',
    });
    const loadingHtml = renderToStaticMarkup(
      createElement(NewsStoryInspector, {
        story: loadingStory,
        onSelectTicker: vi.fn(),
        isLoadingSummary: true,
      })
    );
    expect(loadingHtml).toContain('data-testid="inspector-summary-loading"');
    expect(loadingHtml).toContain('Reading full article and generating summary...');

    const onRetry = vi.fn();
    const errorHtml = renderToStaticMarkup(
      createElement(NewsStoryInspector, {
        story: loadingStory,
        onSelectTicker: vi.fn(),
        isLoadingSummary: false,
        summaryError: 'Upstream timeout',
        onRetrySummary: onRetry,
      })
    );
    expect(errorHtml).toContain('data-testid="inspector-summary-retry-btn"');
    expect(errorHtml).toContain('Retry summary');
    expect(errorHtml).toContain('Upstream timeout');
  });

  it('NewsDashboardView skips getStorySummary for prefetched stories and auto-triggers on-demand summary once for non-prefetched stories', async () => {
    const nowSec = 1765000000;
    const prefetchedStory = makeUiNewsStory({
      id: 'prefetched-crit',
      title: 'Prefetched Fed Rate Decision',
      impactTier: 'critical',
      importanceScore: 95,
      articleSummary:
        'Federal Reserve kept policy rates unchanged at 4.25%-4.50%. Officials flagged sticky services inflation. Treasury yields held steady.',
      summaryAccessStatus: 'full',
      summarySource: 'Federal Reserve',
      summaryCurationMode: 'deterministic',
    });
    const lazyStory = makeUiNewsStory({
      id: 'lazy-notable',
      title: 'Apple Schedules Developer Preview',
      impactTier: 'notable',
      importanceScore: 55,
      articleSummary: null,
      summaryAccessStatus: 'none',
    });

    const getStorySummarySpy = vi.fn(
      async (story: NewsStory): Promise<StorySummaryResult> => ({
        storyId: story.id,
        articleSummary:
          'Apple announced a Q1 developer preview for localized on-device productivity workflows. Engineers detailed lower latency on M-series neural engines. Enterprise IT teams gain new deployment controls.',
        whyItMatters:
          'Supports Apple Silicon ecosystem stickiness across enterprise deployments.',
        accessStatus: 'full',
        sourceUsed: 'CNBC',
        curationMode: 'deterministic',
        modelLabel: null,
        fetchedAt: nowSec,
      })
    );

    const provider: NewsDataProvider = {
      ...makeUiNewsProvider([prefetchedStory, lazyStory], {}),
      getStorySummary: getStorySummarySpy,
    };

    const store = createNewsStore(provider);
    await store.getState().loadMarketNews();

    const internals = (React as any)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const oldH = internals?.H;
    const capturedEffects: Array<() => void> = [];

    const runViewWithEffectCapture = () => {
      capturedEffects.length = 0;
      if (internals) {
        internals.H = {
          ...(oldH ?? {}),
          useState: <T,>(init: T | (() => T)) => [
            typeof init === 'function' ? (init as () => T)() : init,
            vi.fn(),
          ],
          useMemo: <T,>(fn: () => T) => fn(),
          useSyncExternalStore: <T,>(
            _sub: (cb: () => void) => () => void,
            getSnap: () => T
          ) => getSnap(),
          useEffect: (fn: () => void) => {
            capturedEffects.push(fn);
          },
        };
      }
      try {
        NewsDashboardView({
          newsStore: store,
          onSelectTicker: vi.fn(),
          onBackToChart: vi.fn(),
        });
      } finally {
        if (internals) internals.H = oldH;
      }
      return renderToStaticMarkup(
        createElement(NewsDashboardView, {
          newsStore: store,
          onSelectTicker: vi.fn(),
          onBackToChart: vi.fn(),
        })
      );
    };

    try {
      // 1. Open prefetched story -> immediate render, zero getStorySummary calls
      store.getState().setSelectedStoryId('prefetched-crit');
      const prefetchedHtml = runViewWithEffectCapture();
      for (const eff of capturedEffects) eff();
      await Promise.resolve();

      expect(getStorySummarySpy).not.toHaveBeenCalled();
      expect(prefetchedHtml).toContain('via Federal Reserve');
      expect(prefetchedHtml).toContain(
        'Federal Reserve kept policy rates unchanged at 4.25%-4.50%.'
      );

      // 2. Open non-prefetched story -> auto-triggers getStorySummary once and hydrates Article Summary
      store.getState().setSelectedStoryId('lazy-notable');
      runViewWithEffectCapture();
      for (const eff of capturedEffects) eff();
      await new Promise((r) => setTimeout(r, 15));

      expect(getStorySummarySpy).toHaveBeenCalledTimes(1);
      expect(getStorySummarySpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'lazy-notable' }),
        expect.anything()
      );

      const hydratedHtml = runViewWithEffectCapture();
      expect(hydratedHtml).toContain('via CNBC');
      expect(hydratedHtml).toContain(
        'Apple announced a Q1 developer preview for localized on-device productivity workflows.'
      );
    } finally {
      if (internals) internals.H = oldH;
    }
  });
});

describe('Milestone 29 (AUD-016): Layered Escape Dismissal for Modals & Popovers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as any).document;
  });

  it('closes NewsAiSettingsModal via capture-phase Escape without invoking onExitNewsView / onExitMacroView, and blocks Escape when [aria-modal="true"] or [data-testid="popover-backdrop"] is active', () => {
    type ListenerEntry = { cb: (e: any) => void; capture: boolean };
    const entries: ListenerEntry[] = [];
    const prevAdd = (globalThis as any).addEventListener;
    const prevRemove = (globalThis as any).removeEventListener;
    const prevDocument = (globalThis as any).document;

    (globalThis as any).addEventListener = (
      evt: string,
      cb: (e: any) => void,
      options?: boolean | { capture?: boolean }
    ) => {
      if (evt !== 'keydown') return;
      const capture =
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      entries.push({ cb, capture });
    };
    (globalThis as any).removeEventListener = (
      evt: string,
      cb: (e: any) => void,
      options?: boolean | { capture?: boolean }
    ) => {
      if (evt !== 'keydown') return;
      const capture =
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      const idx = entries.findIndex(
        (item) => item.cb === cb && item.capture === capture
      );
      if (idx >= 0) entries.splice(idx, 1);
    };

    const internals = (React as any)
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const oldH = internals?.H;
    const capturedEffects: Array<() => void | (() => void)> = [];
    const cleanups: Array<() => void> = [];

    if (internals) {
      internals.H = {
        ...(oldH ?? {}),
        useState: <T,>(init: T | (() => T)) => [
          typeof init === 'function' ? (init as () => T)() : init,
          vi.fn(),
        ],
        useEffect: (fn: () => void | (() => void)) => {
          capturedEffects.push(fn);
        },
      };
    }

    const repo = new InMemoryStorageRepository();
    const marketStore = createMarketStore(new DeterministicDemoProvider());
    const annotationStore = createAnnotationStore(repo);
    const preferencesStore = createPreferencesStore(repo);

    const onCloseModal = vi.fn();
    const onExitNewsView = vi.fn();
    const onExitMacroView = vi.fn();

    try {
      // 1. Mount NewsAiSettingsModal (isOpen: true) + useWorkspaceShortcuts (news mode)
      NewsAiSettingsModal({
        isOpen: true,
        serverLlmStatus: {
          serverLlmConfigured: false,
          provider: 'none',
          model: null,
        },
        byokConfig: DEFAULT_BYOK_LLM_CONFIG,
        onSave: vi.fn(),
        onClear: vi.fn(),
        onClose: onCloseModal,
      });

      useWorkspaceShortcuts({
        activeViewMode: 'news',
        annotationStore,
        marketStore,
        preferencesStore,
        onToggleSplitPanel: vi.fn(),
        onSelectDaily1D: vi.fn(),
        onSelectHistoricalTimeframe: vi.fn(),
        onExitNewsView,
        onExitMacroView,
      });

      for (const eff of capturedEffects) {
        const cleanup = eff();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      }

      // Modal registered a capture-phase keydown listener on globalThis
      expect(entries.some((item) => item.capture === true)).toBe(true);
      expect(entries.some((item) => item.capture === false)).toBe(true);

      const dispatchEscape = () => {
        const evt = {
          key: 'Escape',
          target: null,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          defaultPrevented: false,
          propagationStopped: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
          stopPropagation() {
            this.propagationStopped = true;
          },
        };
        for (const entry of entries.filter((e) => e.capture)) {
          entry.cb(evt);
        }
        for (const entry of entries.filter((e) => !e.capture)) {
          entry.cb(evt);
        }
        return evt;
      };

      const modalEscapeEvt = dispatchEscape();
      expect(modalEscapeEvt.defaultPrevented).toBe(true);
      expect(modalEscapeEvt.propagationStopped).toBe(true);
      expect(onCloseModal).toHaveBeenCalledTimes(1);
      expect(onExitNewsView).not.toHaveBeenCalled();
      expect(onExitMacroView).not.toHaveBeenCalled();

      // Clean up modal + shortcut listeners before testing popover/macro guards
      while (cleanups.length > 0) {
        cleanups.pop()?.();
      }
      expect(entries).toHaveLength(0);

      // 2. Test [data-testid="popover-backdrop"] / [aria-modal="true"] guard in macro mode
      capturedEffects.length = 0;
      let activeOverlaySelectorMatch: Record<string, unknown> | null = {
        dataset: { testid: 'popover-backdrop' },
      };
      (globalThis as any).document = {
        querySelector: vi.fn((selector: string) => {
          expect(selector).toContain('[aria-modal="true"]');
          expect(selector).toContain('[data-testid="popover-backdrop"]');
          return activeOverlaySelectorMatch;
        }),
      };

      useWorkspaceShortcuts({
        activeViewMode: 'macro',
        annotationStore,
        marketStore,
        preferencesStore,
        onToggleSplitPanel: vi.fn(),
        onSelectDaily1D: vi.fn(),
        onSelectHistoricalTimeframe: vi.fn(),
        onExitNewsView,
        onExitMacroView,
      });

      for (const eff of capturedEffects) {
        const cleanup = eff();
        if (typeof cleanup === 'function') cleanups.push(cleanup);
      }

      // While popover-backdrop is active, Escape does NOT exit macro view
      dispatchEscape();
      expect(onExitMacroView).not.toHaveBeenCalled();

      // Once popover-backdrop is dismissed, Escape exits macro view cleanly
      activeOverlaySelectorMatch = null;
      dispatchEscape();
      expect(onExitMacroView).toHaveBeenCalledTimes(1);
    } finally {
      while (cleanups.length > 0) {
        cleanups.pop()?.();
      }
      if (internals) internals.H = oldH;
      (globalThis as any).addEventListener = prevAdd;
      (globalThis as any).removeEventListener = prevRemove;
      if (prevDocument === undefined) {
        delete (globalThis as any).document;
      } else {
        (globalThis as any).document = prevDocument;
      }
    }
  });

  it('omits clickable dead article links and synthetic SEC accession links when rendering offline demo fallback stories', async () => {
    const demoProvider = new DeterministicDemoNewsProvider();
    const store = createNewsStore(demoProvider);
    await store.getState().loadMarketNews();
    await store.getState().loadTickerNews('NVDA');
    await store.getState().loadTickerEarnings('NVDA');

    const demoMarketStory = store.getState().marketStories[0]!;
    expect(demoMarketStory.isEstimated).toBe(true);

    const inspectorHtml = renderToStaticMarkup(
      createElement(NewsStoryInspector, {
        story: demoMarketStory,
        onSelectTicker: vi.fn(),
      })
    );
    expect(inspectorHtml).toContain('Offline sample');
    expect(inspectorHtml).not.toContain('data-testid="inspector-source-link-0"');
    expect(inspectorHtml).not.toContain('/demo/');

    const stockPanelHtml = renderToStaticMarkup(
      createElement(StockDetailSplitPanel, {
        ticker: 'NVDA',
        dailyCandles: generateSampleDailyCandles(),
        minimalistMode: true,
        newsStore: store,
      })
    );
    expect(stockPanelHtml).not.toContain('stock-news-external-link-');
    expect(stockPanelHtml).toContain('https://www.sec.gov/edgar/browse/?CIK=');
    expect(stockPanelHtml).not.toContain('/000104581026000');
  });
});
