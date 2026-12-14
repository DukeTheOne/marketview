import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  CachedMacroDataProvider,
  CachedMarketDataProvider,
  CachedNewsDataProvider,
  DEFAULT_INITIAL_TIMEFRAME,
  DeterministicDemoMacroProvider,
  DeterministicDemoNewsProvider,
  DeterministicDemoProvider,
  FinnhubProvider,
  FredMacroProvider,
  IndexedDBStorageRepository,
  ProxyNewsProvider,
  ResilientMacroDataProvider,
  ResilientMarketDataProvider,
  ResilientNewsDataProvider,
  YahooFinanceProvider,
  computeWorkspaceContentHash,
  createAnnotationStore,
  createMacroStore,
  createMarketStore,
  createNewsStore,
  createPreferencesStore,
  createWatchlistStore,
  formatWorkspaceDocumentTitle,
  getCandleSeriesKey,
  sortWatchlistTickers,
  type MacroDataProvider,
  type MarketDataProvider,
  type NewsDataProvider,
  type Timeframe,
  type WatchlistSortMode,
  type WorkspaceBackup,
  type WorkspaceViewMode,
} from './core';
import { ChartContainer } from './features/chart/ChartContainer';
import {
  DailySessionSplitView,
  StockDetailSplitPanel,
} from './features/chart/DailySessionSplitView';
import { ChartToolbar } from './features/chart/overlays/ChartToolbar';
import { OverlayCanvasCore } from './features/chart/overlays/OverlayCanvasCore';
import { InfoHubView } from './features/info/InfoHubView';
import { NewsDashboardView } from './features/news/NewsDashboardView';
import { useCloudSync } from './features/workspace/useCloudSync';
import { useWorkspaceShortcuts } from './features/workspace/useWorkspaceShortcuts';
import { TopHeaderBarCore } from './ui/layout/TopHeaderBarCore';
import { UndoToast, type UndoToastItem } from './ui/feedback/UndoToast';
import { loadLocalLlmConfig } from './ui/news/localLlmSettings';
import type { ProviderMode } from './ui/providers/ProviderSettingsPopover';
import { WatchlistSidebar } from './ui/watchlist/WatchlistSidebar';

function isStaticHostingWithoutBackend(): boolean {
  if (typeof window === 'undefined') return false;
  const hostname = window.location.hostname.toLowerCase();
  return (
    hostname.endsWith('github.io') ||
    hostname.endsWith('pages.dev') ||
    hostname.endsWith('gitlab.io')
  );
}

function createConfiguredProvider(
  mode: ProviderMode,
  finnhubKey: string
): MarketDataProvider {
  const demoFallback = new DeterministicDemoProvider();
  const onStaticHost = isStaticHostingWithoutBackend();

  // On static hosting (e.g. GitHub Pages), avoid triggering 404 console errors for /api/yahoo/*
  const yahooFetcher = onStaticHost
    ? async () => {
        throw new Error(
          'GitHub Pages is a static host without a /api/yahoo backend proxy. Enter a free Finnhub API key in Settings.'
        );
      }
    : undefined;

  const yahooWithFallback = new ResilientMarketDataProvider(
    new YahooFinanceProvider(yahooFetcher),
    demoFallback
  );

  let baseProvider: MarketDataProvider;
  if (mode === 'finnhub' && finnhubKey.trim().length > 0) {
    baseProvider = new ResilientMarketDataProvider(
      new FinnhubProvider(finnhubKey.trim()),
      yahooWithFallback
    );
  } else if (mode === 'yahoo') {
    baseProvider = yahooWithFallback;
  } else {
    baseProvider = demoFallback;
  }

  return new CachedMarketDataProvider(baseProvider, {
    quoteTtlMs: 12_000,
    candlesTtlMs: 60_000,
    maxRequestsPerMinute: 120,
  });
}

function createConfiguredMacroProvider(): MacroDataProvider {
  const demoFallback = new DeterministicDemoMacroProvider();
  if (isStaticHostingWithoutBackend()) {
    return new CachedMacroDataProvider(demoFallback, {
      seriesTtlMs: 3_600_000,
    });
  }
  return new CachedMacroDataProvider(
    new ResilientMacroDataProvider(new FredMacroProvider(), demoFallback),
    { seriesTtlMs: 3_600_000, fallbackTtlMs: 60_000 }
  );
}

function createConfiguredNewsProvider(): NewsDataProvider {
  const demoFallback = new DeterministicDemoNewsProvider();
  if (isStaticHostingWithoutBackend()) {
    return new CachedNewsDataProvider(demoFallback, {
      marketTtlMs: 600_000,
      tickerTtlMs: 600_000,
    });
  }
  return new CachedNewsDataProvider(
    new ResilientNewsDataProvider(new ProxyNewsProvider(), demoFallback),
    {
      marketTtlMs: 600_000,
      tickerTtlMs: 600_000,
      fallbackTtlMs: 60_000,
    }
  );
}

export function App() {
  const initialEnvKey =
    (import.meta.env.VITE_FINNHUB_API_KEY as string | undefined)?.trim() ?? '';
  const initialMode: ProviderMode =
    initialEnvKey.length > 0 ? 'finnhub' : 'yahoo';

  const [focusRevision, setFocusRevision] = useState(0);
  const [activeViewMode, setActiveViewMode] = useState<WorkspaceViewMode>('historical');
  const lastChartViewModeRef = useRef<'historical' | 'daily_1d'>('historical');
  const [isSplitPanelOpen, setIsSplitPanelOpen] = useState(false);
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(max-width: 1023px)').matches;
  });
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [watchlistSortMode, setWatchlistSortMode] = useState<WatchlistSortMode>('custom');
  const [areAnnotationsHidden, setAreAnnotationsHidden] = useState(false);
  const [undoToast, setUndoToast] = useState<UndoToastItem | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const isHydratedRef = useRef(false);

  const {
    repo,
    marketStore,
    macroStore,
    newsStore,
    watchlistStore,
    annotationStore,
    preferencesStore,
  } = useMemo(() => {
    const cachedProvider = createConfiguredProvider(initialMode, initialEnvKey);
    const cachedMacroProvider = createConfiguredMacroProvider();
    const cachedNewsProvider = createConfiguredNewsProvider();
    const idbRepo = new IndexedDBStorageRepository();
    const createdNewsStore = createNewsStore(cachedNewsProvider);
    const localLlmConfig = loadLocalLlmConfig();
    if (localLlmConfig.enabled || localLlmConfig.apiKey) {
      createdNewsStore.getState().setByokLlmConfig(localLlmConfig);
    }

    return {
      repo: idbRepo,
      marketStore: createMarketStore(cachedProvider, 'AAPL', DEFAULT_INITIAL_TIMEFRAME, 365),
      macroStore: createMacroStore(cachedMacroProvider),
      newsStore: createdNewsStore,
      watchlistStore: createWatchlistStore(idbRepo),
      annotationStore: createAnnotationStore(idbRepo),
      preferencesStore: createPreferencesStore(idbRepo, {
        providerMode: initialMode,
        finnhubApiKey: initialEnvKey,
        pollIntervalSec: 0,
        activeIndicators: ['CANDLES', 'VOLUME'],
      }),
    };
  }, [initialMode, initialEnvKey]);

  const activeTicker = useStore(marketStore, (s) => s.activeTicker);
  const activeTimeframe = useStore(marketStore, (s) => s.activeTimeframe);
  const quotesByTicker = useStore(marketStore, (s) => s.quotesByTicker);
  const candlesByKey = useStore(marketStore, (s) => s.candlesByKey);
  const intradayCandlesByTicker = useStore(
    marketStore,
    (s) => s.intradayCandlesByTicker
  );
  const searchResults = useStore(marketStore, (s) => s.searchResults);
  const isLoadingCandles = useStore(marketStore, (s) => s.isLoadingCandles);
  const isLoadingMacro = useStore(macroStore, (s) => s.isLoading);
  const isLoadingMarketNews = useStore(newsStore, (s) => s.isLoadingMarket);
  const providerId = useStore(marketStore, (s) => s.providerId);
  const marketError = useStore(marketStore, (s) => s.error);

  const watchlists = useStore(watchlistStore, (s) => s.watchlists);
  const activeWatchlistId = useStore(watchlistStore, (s) => s.activeWatchlistId);

  const annotations = useStore(annotationStore, (s) => s.annotations);
  const activeTool = useStore(annotationStore, (s) => s.activeTool);
  const selectedAnnotationId = useStore(
    annotationStore,
    (s) => s.selectedAnnotationId
  );
  const canUndoAnnotation = useStore(
    annotationStore,
    (s) => s.undoStack.length > 0
  );

  const savedPreferences = useStore(preferencesStore, (s) => s.preferences);

  const activeWatchlist =
    watchlists.find((w) => w.id === activeWatchlistId) ?? watchlists[0];
  const displayedWatchlistTickers = useMemo(
    () =>
      sortWatchlistTickers(
        activeWatchlist?.tickers ?? [],
        watchlistSortMode,
        quotesByTicker
      ),
    [activeWatchlist, watchlistSortMode, quotesByTicker]
  );

  const bumpFocusRevision = useCallback(() => {
    setFocusRevision((rev) => rev + 1);
  }, []);

  const cloudSync = useCloudSync({
    repo,
    marketStore,
    watchlistStore,
    annotationStore,
    preferencesStore,
    isHydrated,
    createProvider: createConfiguredProvider,
    onProviderAdopted: bumpFocusRevision,
  });

  const { setLastSyncedHash, handleSyncNow, authSession } = cloudSync;
  const initialAuthSessionRef = useRef(authSession);

  useEffect(() => {
    if (isHydratedRef.current) return;
    isHydratedRef.current = true;

    void (async () => {
      const [hydratedWatchlists, , hydratedPrefs] = await Promise.all([
        watchlistStore.getState().hydrate(),
        annotationStore.getState().hydrate(),
        preferencesStore.getState().hydrate(),
      ]);

      if (
        hydratedPrefs.providerMode !== initialMode ||
        hydratedPrefs.finnhubApiKey !== initialEnvKey
      ) {
        const restoredProvider = createConfiguredProvider(
          hydratedPrefs.providerMode,
          hydratedPrefs.finnhubApiKey
        );
        await marketStore.getState().setProvider(restoredProvider);
      }

      if (
        hydratedWatchlists.some((w) => w.id === hydratedPrefs.activeWatchlistId)
      ) {
        watchlistStore
          .getState()
          .selectWatchlist(hydratedPrefs.activeWatchlistId);
      }

      await marketStore
        .getState()
        .setActiveTicker(hydratedPrefs.activeTicker, { skipQuoteRefresh: true });
      await marketStore
        .getState()
        .setActiveTimeframe(DEFAULT_INITIAL_TIMEFRAME);

      const selectedList =
        hydratedWatchlists.find(
          (w) => w.id === hydratedPrefs.activeWatchlistId
        ) ?? hydratedWatchlists[0];
      const initialTickers = Array.from(
        new Set([
          ...(selectedList?.tickers ?? []),
          hydratedPrefs.activeTicker,
        ])
      );
      await marketStore.getState().refreshQuotes(initialTickers);

      const initialBackup: WorkspaceBackup = {
        version: 1,
        exportedAt: Math.floor(Date.now() / 1000),
        watchlists: hydratedWatchlists,
        annotations: annotationStore.getState().annotations,
        trades: [],
        alerts: [],
        deletedIds: hydratedPrefs.deletedIds ?? {},
        preferences: hydratedPrefs,
      };
      setLastSyncedHash(computeWorkspaceContentHash(initialBackup));

      setIsHydrated(true);
      if (initialAuthSessionRef.current) {
        setTimeout(() => void handleSyncNow(), 100);
      }
    })();
  }, [
    marketStore,
    watchlistStore,
    annotationStore,
    preferencesStore,
    initialMode,
    initialEnvKey,
    setLastSyncedHash,
    handleSyncNow,
  ]);

  // Visibility-Aware Live Stream Auto-Polling
  useEffect(() => {
    const intervalSec = savedPreferences.pollIntervalSec;
    if (intervalSec <= 0) return;

    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void marketStore.getState().refreshActiveCandles();
        const currentTickers = activeWatchlist?.tickers ?? [activeTicker];
        if (currentTickers.length > 0) {
          void marketStore.getState().refreshQuotes(currentTickers);
        }
      }
    }, intervalSec * 1000);

    return () => clearInterval(intervalId);
  }, [savedPreferences.pollIntervalSec, marketStore, activeTicker, activeWatchlist]);

  // Lazy intraday candles fetching for 1D view or 15m intraday overlay
  useEffect(() => {
    if (!isHydrated) return;
    const needsIntraday =
      activeViewMode === 'daily_1d' ||
      savedPreferences.activeIndicators.includes('PRICE_15M');
    if (needsIntraday) {
      void marketStore.getState().ensureIntradayCandles(activeTicker);
    }
  }, [
    isHydrated,
    activeTicker,
    activeViewMode,
    savedPreferences.activeIndicators,
    marketStore,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(max-width: 1023px)');
    const handleChange = (e: MediaQueryListEvent) => {
      setIsNarrowViewport(e.matches);
      if (!e.matches) {
        setIsMobileSidebarOpen(false);
      }
    };
    setIsNarrowViewport(mql.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => mql.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (activeViewMode === 'historical' || activeViewMode === 'daily_1d') {
      lastChartViewModeRef.current = activeViewMode;
    }
  }, [activeViewMode]);

  useEffect(() => {
    if (activeViewMode === 'macro') {
      void macroStore.getState().loadAll();
    } else if (activeViewMode === 'news') {
      void newsStore.getState().checkLlmStatus();
      void newsStore.getState().loadMarketNews({
        finnhubApiKey: savedPreferences.finnhubApiKey,
      });
    }
  }, [activeViewMode, macroStore, newsStore, savedPreferences.finnhubApiKey]);

  useEffect(() => {
    if (
      isSplitPanelOpen &&
      activeViewMode !== 'macro' &&
      activeViewMode !== 'news'
    ) {
      void newsStore.getState().checkLlmStatus();
    }
  }, [isSplitPanelOpen, activeViewMode, newsStore]);

  const handleToggleMacroView = useCallback(() => {
    if (activeViewMode === 'macro') {
      setActiveViewMode(lastChartViewModeRef.current);
      return;
    }
    if (activeViewMode === 'news') {
      newsStore.getState().setSelectedStoryId(null);
    }
    setIsSplitPanelOpen(false);
    setActiveViewMode('macro');
  }, [activeViewMode, newsStore]);

  const handleExitMacroView = useCallback(() => {
    setActiveViewMode((prev) =>
      prev === 'macro' ? lastChartViewModeRef.current : prev
    );
  }, []);

  const handleToggleNewsView = useCallback(() => {
    if (activeViewMode === 'news') {
      newsStore.getState().setSelectedStoryId(null);
      setActiveViewMode(lastChartViewModeRef.current);
      return;
    }
    setIsSplitPanelOpen(false);
    setActiveViewMode('news');
  }, [activeViewMode, newsStore]);

  const handleExitNewsView = useCallback(() => {
    newsStore.getState().setSelectedStoryId(null);
    setActiveViewMode((prev) =>
      prev === 'news' ? lastChartViewModeRef.current : prev
    );
  }, [newsStore]);

  const handleEscapeNewsView = useCallback(() => {
    if (newsStore.getState().selectedStoryId !== null) {
      newsStore.getState().setSelectedStoryId(null);
      return;
    }
    handleExitNewsView();
  }, [newsStore, handleExitNewsView]);

  const handleToggleSplitPanel = useCallback(() => {
    if (activeViewMode === 'macro' || activeViewMode === 'news') {
      if (activeViewMode === 'news') {
        newsStore.getState().setSelectedStoryId(null);
      }
      setActiveViewMode(lastChartViewModeRef.current);
      setIsSplitPanelOpen(true);
      return;
    }
    setIsSplitPanelOpen((prev) => !prev);
  }, [activeViewMode, newsStore]);

  const handleSelectTickerFromNews = useCallback(
    (ticker: string) => {
      void marketStore.getState().setActiveTicker(ticker);
      void preferencesStore
        .getState()
        .updatePreferences({ activeTicker: ticker });
      newsStore.getState().setSelectedStoryId(null);
      setActiveViewMode(lastChartViewModeRef.current);
    },
    [marketStore, preferencesStore, newsStore]
  );

  const handleSelectCoTickerFromSplitPanel = useCallback(
    (ticker: string) => {
      void marketStore.getState().setActiveTicker(ticker);
      void preferencesStore
        .getState()
        .updatePreferences({ activeTicker: ticker });
    },
    [marketStore, preferencesStore]
  );

  const handleSelectDaily1D = useCallback(() => {
    newsStore.getState().setSelectedStoryId(null);
    setActiveViewMode('daily_1d');
  }, [newsStore]);

  const handleSelectHistoricalTimeframe = useCallback(
    (tf: Timeframe) => {
      newsStore.getState().setSelectedStoryId(null);
      setActiveViewMode('historical');
      setFocusRevision((rev) => rev + 1);
      void marketStore.getState().setActiveTimeframe(tf);
    },
    [marketStore, newsStore]
  );

  const handleToggleSidebar = useCallback(() => {
    if (isNarrowViewport) {
      setIsMobileSidebarOpen((prev) => !prev);
      return;
    }
    const current = preferencesStore.getState().preferences.isSidebarCollapsed;
    void preferencesStore.getState().updatePreferences({
      isSidebarCollapsed: !current,
    });
  }, [isNarrowViewport, preferencesStore]);

  const handleOpenSidebarForSearch = useCallback(() => {
    if (isNarrowViewport) {
      setIsMobileSidebarOpen(true);
      return;
    }
    if (preferencesStore.getState().preferences.isSidebarCollapsed) {
      void preferencesStore.getState().updatePreferences({
        isSidebarCollapsed: false,
      });
    }
  }, [isNarrowViewport, preferencesStore]);

  const handleCycleWatchlistTicker = useCallback(
    (direction: 1 | -1) => {
      if (displayedWatchlistTickers.length === 0) {
        return;
      }
      const currentIdx = displayedWatchlistTickers.indexOf(activeTicker);
      const nextIdx =
        currentIdx === -1
          ? 0
          : (currentIdx + direction + displayedWatchlistTickers.length) %
            displayedWatchlistTickers.length;
      const nextTicker = displayedWatchlistTickers[nextIdx];
      if (!nextTicker || nextTicker === activeTicker) {
        return;
      }
      void marketStore.getState().setActiveTicker(nextTicker);
      void preferencesStore
        .getState()
        .updatePreferences({ activeTicker: nextTicker });
    },
    [displayedWatchlistTickers, activeTicker, marketStore, preferencesStore]
  );

  const handleToggleAnnotationsHidden = useCallback(() => {
    setAreAnnotationsHidden((prev) => !prev);
  }, []);

  const handleSelectAnnotationTool = useCallback(
    (tool: Parameters<ReturnType<typeof annotationStore.getState>['setActiveTool']>[0]) => {
      annotationStore.getState().setActiveTool(tool);
      if (tool !== null) {
        setAreAnnotationsHidden(false);
      }
    },
    [annotationStore]
  );

  const handleUndoAnnotation = useCallback(async () => {
    const result = await annotationStore.getState().undoLastAction();
    if (!result) {
      return;
    }
    if (result.restoredId) {
      await preferencesStore.getState().clearTombstone(result.restoredId);
    }
    if (result.deletedId) {
      await preferencesStore.getState().recordTombstone(result.deletedId);
    }
  }, [annotationStore, preferencesStore]);

  // Minimalist Keyboard-First Workflow Shortcuts
  useWorkspaceShortcuts({
    activeViewMode,
    annotationStore,
    marketStore,
    preferencesStore,
    onToggleSplitPanel: handleToggleSplitPanel,
    onSelectDaily1D: handleSelectDaily1D,
    onSelectHistoricalTimeframe: handleSelectHistoricalTimeframe,
    onToggleMacroView: handleToggleMacroView,
    onExitMacroView: handleExitMacroView,
    onToggleNewsView: handleToggleNewsView,
    onExitNewsView: handleEscapeNewsView,
    isMobileSidebarOpen,
    onCloseMobileSidebar: () => setIsMobileSidebarOpen(false),
    onToggleSidebar: handleToggleSidebar,
    onOpenSidebarForSearch: handleOpenSidebarForSearch,
    onCycleWatchlistTicker: handleCycleWatchlistTicker,
    onToggleAnnotationsHidden: handleToggleAnnotationsHidden,
    onUndoAnnotation: () => {
      void handleUndoAnnotation();
    },
  });

  useEffect(() => {
    if (!isHydrated) return;
    const selectedList =
      watchlistStore.getState().watchlists.find((w) => w.id === activeWatchlistId) ??
      watchlistStore.getState().watchlists[0];
    if (selectedList && selectedList.tickers.length > 0) {
      void marketStore.getState().refreshQuotes(selectedList.tickers);
    }
  }, [activeWatchlistId, isHydrated, watchlistStore, marketStore]);

  const handleSelectProviderMode = (
    nextMode: ProviderMode,
    nextFinnhubKey?: string
  ) => {
    const resolvedKey =
      nextFinnhubKey !== undefined
        ? nextFinnhubKey.trim()
        : savedPreferences.finnhubApiKey;

    const changed =
      nextMode !== savedPreferences.providerMode ||
      resolvedKey !== savedPreferences.finnhubApiKey;

    if (!changed) return;

    void preferencesStore.getState().updatePreferences({
      providerMode: nextMode,
      finnhubApiKey: resolvedKey,
    });
    const nextProvider = createConfiguredProvider(nextMode, resolvedKey);
    setFocusRevision((rev) => rev + 1);

    const currentTickers = activeWatchlist?.tickers ?? [activeTicker];
    void marketStore
      .getState()
      .setProvider(nextProvider)
      .then(() => marketStore.getState().refreshQuotes(currentTickers));

    if (cloudSync.authSession) {
      setTimeout(() => void cloudSync.handleSyncNow(), 300);
    }
  };

  const seriesKey = getCandleSeriesKey(activeTicker, activeTimeframe);
  const activeCandles = candlesByKey[seriesKey] ?? [];
  const activeIntradayCandles = intradayCandlesByTicker[activeTicker] ?? [];
  const activeQuote = quotesByTicker[activeTicker];

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    document.title = formatWorkspaceDocumentTitle({
      activeViewMode,
      activeTicker,
      quote: activeQuote,
    });
  }, [activeViewMode, activeTicker, activeQuote]);

  const activeTickerAnnotations = useMemo(
    () => annotations.filter((a) => a.ticker === activeTicker),
    [annotations, activeTicker]
  );

  const annotationsCountByTicker = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const ann of annotations) {
      counts[ann.ticker] = (counts[ann.ticker] ?? 0) + 1;
    }
    return counts;
  }, [annotations]);

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <TopHeaderBarCore
        activeTicker={activeTicker}
        activeTimeframe={activeTimeframe}
        activeViewMode={activeViewMode}
        quote={activeQuote}
        providerId={providerId}
        providerMode={savedPreferences.providerMode}
        finnhubApiKey={savedPreferences.finnhubApiKey}
        pollIntervalSec={savedPreferences.pollIntervalSec}
        marketError={marketError}
        isLoading={
          activeViewMode === 'macro'
            ? isLoadingMacro
            : activeViewMode === 'news'
              ? isLoadingMarketNews
              : isLoadingCandles
        }
        isSplitPanelOpen={
          isSplitPanelOpen &&
          activeViewMode !== 'macro' &&
          activeViewMode !== 'news'
        }
        onToggleSplitPanel={handleToggleSplitPanel}
        onToggleMacroView={handleToggleMacroView}
        onExitMacroToChart={handleExitMacroView}
        onToggleNewsView={handleToggleNewsView}
        onExitNewsToChart={handleExitNewsView}
        showJournal={false}
        showAlerts={false}
        showLivePollToggle={false}
        showSync={true}
        minimalistMode={true}
        cloudAuthSession={cloudSync.authSession}
        isSyncing={cloudSync.isSyncing}
        cloudSyncError={cloudSync.cloudSyncError}
        syncStatus={cloudSync.syncStatus}
        isDirty={cloudSync.isDirty}
        getWorkspaceBytes={cloudSync.getWorkspaceBytes}
        entityCounts={cloudSync.entityCounts}
        userPreferences={savedPreferences}
        onSignInCloud={cloudSync.handleSignInCloud}
        onSignUpCloud={cloudSync.handleSignUpCloud}
        onSignInWithGoogle={cloudSync.handleSignInWithGoogle}
        onSignOutCloud={cloudSync.handleSignOutCloud}
        onSyncNow={() => cloudSync.handleSyncNow()}
        onDeleteCloudVault={cloudSync.handleDeleteCloudVault}
        onExportLocalJson={cloudSync.handleExportLocalJson}
        onImportLocalJson={cloudSync.handleImportLocalJson}
        onUpdateFirebaseConfig={(config) => {
          void preferencesStore.getState().updatePreferences({
            firebaseApiKey: config.apiKey,
            firebaseProjectId: config.projectId,
          });
        }}
        isSidebarCollapsed={
          isNarrowViewport
            ? !isMobileSidebarOpen
            : savedPreferences.isSidebarCollapsed
        }
        onToggleSidebar={handleToggleSidebar}
        onSelectProviderMode={handleSelectProviderMode}
        onChangePollInterval={(sec) => {
          void preferencesStore
            .getState()
            .updatePreferences({ pollIntervalSec: sec });
        }}
        onSelectTimeframe={(tf) => {
          if (tf === '1D') {
            handleSelectDaily1D();
          } else {
            handleSelectHistoricalTimeframe(tf);
          }
        }}
        onRefresh={() => {
          if (activeViewMode === 'macro') {
            void macroStore.getState().refreshAll();
            return;
          }
          if (activeViewMode === 'news') {
            void newsStore
              .getState()
              .refreshMarketNews(savedPreferences.finnhubApiKey);
            return;
          }
          void marketStore.getState().refreshActiveCandles();
          if (activeWatchlist) {
            void marketStore.getState().refreshQuotes(activeWatchlist.tickers);
          }
        }}
      />

      <main className="relative flex flex-1 overflow-hidden">
        <WatchlistSidebar
          watchlists={watchlists}
          activeWatchlistId={activeWatchlistId}
          activeTicker={activeTicker}
          quotesByTicker={quotesByTicker}
          searchResults={searchResults}
          isCollapsed={savedPreferences.isSidebarCollapsed}
          responsiveOverlay={true}
          isMobileOverlayOpen={isMobileSidebarOpen}
          onCloseMobileOverlay={() => setIsMobileSidebarOpen(false)}
          sortMode={watchlistSortMode}
          onChangeSortMode={setWatchlistSortMode}
          onReorderTicker={async (watchlistId, fromIndex, toIndex) => {
            await watchlistStore
              .getState()
              .reorderTicker(watchlistId, fromIndex, toIndex);
          }}
          onSearchTickers={(q) => marketStore.getState().searchTickers(q)}
          onSelectWatchlist={(id) => {
            watchlistStore.getState().selectWatchlist(id);
            void preferencesStore
              .getState()
              .updatePreferences({ activeWatchlistId: id });
          }}
          onCreateWatchlist={async (name) => {
            await watchlistStore.getState().createWatchlist(name, [activeTicker]);
          }}
          onRenameWatchlist={async (id, newName) => {
            await watchlistStore.getState().renameWatchlist(id, newName);
          }}
          onDeleteWatchlist={async (id) => {
            const currentWatchlists = watchlistStore.getState().watchlists;
            const prevIndex = currentWatchlists.findIndex((w) => w.id === id);
            const targetWatchlist =
              prevIndex >= 0 ? currentWatchlists[prevIndex] : undefined;
            const deleted = await watchlistStore.getState().deleteWatchlist(id);
            if (deleted) {
              await preferencesStore.getState().recordTombstone(id);
              if (targetWatchlist) {
                setUndoToast({
                  id: `undo-wl-${id}-${Date.now()}`,
                  message: `Deleted "${targetWatchlist.name}"`,
                  onUndo: async () => {
                    await watchlistStore
                      .getState()
                      .restoreWatchlist(targetWatchlist, prevIndex);
                    await preferencesStore
                      .getState()
                      .clearTombstone(targetWatchlist.id);
                    await preferencesStore
                      .getState()
                      .updatePreferences({ activeWatchlistId: targetWatchlist.id });
                  },
                });
              }
            }
          }}
          onAddTicker={async (watchlistId, ticker) => {
            await watchlistStore.getState().addTicker(watchlistId, ticker);
            await marketStore.getState().setActiveTicker(ticker);
            void preferencesStore
              .getState()
              .updatePreferences({ activeTicker: ticker });
            if (activeViewMode === 'macro' || activeViewMode === 'news') {
              if (activeViewMode === 'news') {
                newsStore.getState().setSelectedStoryId(null);
              }
              setActiveViewMode(lastChartViewModeRef.current);
            }
          }}
          onRemoveTicker={async (watchlistId, ticker) => {
            const targetWatchlist = watchlistStore
              .getState()
              .watchlists.find((w) => w.id === watchlistId);
            const prevIndex = targetWatchlist?.tickers.indexOf(ticker) ?? -1;
            await watchlistStore.getState().removeTicker(watchlistId, ticker);
            if (prevIndex >= 0) {
              setUndoToast({
                id: `undo-ticker-${watchlistId}-${ticker}-${Date.now()}`,
                message: `Removed ${ticker}`,
                onUndo: async () => {
                  await watchlistStore
                    .getState()
                    .insertTickerAt(watchlistId, ticker, prevIndex);
                },
              });
            }
          }}
          onSelectTicker={(ticker) => {
            void marketStore.getState().setActiveTicker(ticker);
            void preferencesStore
              .getState()
              .updatePreferences({ activeTicker: ticker });
            if (activeViewMode === 'macro' || activeViewMode === 'news') {
              if (activeViewMode === 'news') {
                newsStore.getState().setSelectedStoryId(null);
              }
              setActiveViewMode(lastChartViewModeRef.current);
            }
          }}
          annotationsCountByTicker={annotationsCountByTicker}
        />

        <div className="flex flex-1 min-w-0 overflow-hidden">
          {activeViewMode === 'news' ? (
            <NewsDashboardView
              newsStore={newsStore}
              finnhubApiKey={savedPreferences.finnhubApiKey}
              onSelectTicker={handleSelectTickerFromNews}
              onBackToChart={handleExitNewsView}
            />
          ) : activeViewMode === 'macro' ? (
            <InfoHubView
              macroStore={macroStore}
              onBackToChart={handleExitMacroView}
            />
          ) : activeViewMode === 'daily_1d' ? (
            <DailySessionSplitView
              ticker={activeTicker}
              dailyCandles={activeCandles}
              intradayCandles={activeIntradayCandles}
              quote={activeQuote}
              quotesByTicker={quotesByTicker}
              isLoading={isLoadingCandles}
              showSplitPanel={false}
              minimalistMode={true}
              onBackToHistoricalChart={() => setActiveViewMode('historical')}
              newsStore={newsStore}
              finnhubApiKey={savedPreferences.finnhubApiKey}
              onSelectTicker={handleSelectCoTickerFromSplitPanel}
            />
          ) : (
            <ChartContainer
              ticker={activeTicker}
              timeframe={activeTimeframe}
              candles={activeCandles}
              intradayCandles={activeIntradayCandles}
              isLoading={isLoadingCandles}
              showWatermark={false}
              minimalistIndicators={true}
              defaultIndicators={savedPreferences.activeIndicators}
              onActiveIndicatorsChange={(next) => {
                void preferencesStore
                  .getState()
                  .updatePreferences({ activeIndicators: next });
              }}
              focusRevision={focusRevision}
              renderOverlayLayer={(hostContext) => (
                <>
                  <ChartToolbar
                    activeTool={activeTool}
                    annotationCount={activeTickerAnnotations.length}
                    showAdvancedTools={false}
                    compactMinimalist={true}
                    areAnnotationsHidden={areAnnotationsHidden}
                    onToggleAnnotationsHidden={handleToggleAnnotationsHidden}
                    canUndo={canUndoAnnotation}
                    onUndo={() => {
                      void handleUndoAnnotation();
                    }}
                    onSelectTool={handleSelectAnnotationTool}
                  />
                  <OverlayCanvasCore
                    hostContext={hostContext}
                    annotations={annotations}
                    activeTool={activeTool}
                    selectedAnnotationId={selectedAnnotationId}
                    areAnnotationsHidden={areAnnotationsHidden}
                    onSelectTool={handleSelectAnnotationTool}
                    onSelectAnnotation={(id) => {
                      annotationStore.getState().selectAnnotation(id);
                    }}
                    onAddAnnotation={async (input) => {
                      await annotationStore.getState().addAnnotation(input);
                    }}
                    onUpdateAnnotation={async (id, updates) => {
                      await annotationStore.getState().updateAnnotation(id, updates);
                    }}
                    onDeleteAnnotation={async (id) => {
                      await annotationStore.getState().deleteAnnotation(id);
                      await preferencesStore.getState().recordTombstone(id);
                    }}
                  />
                </>
              )}
            />
          )}
        </div>

        {isSplitPanelOpen &&
          activeViewMode !== 'macro' &&
          activeViewMode !== 'news' && (
          <StockDetailSplitPanel
            ticker={activeTicker}
            dailyCandles={activeCandles}
            intradayCandles={activeIntradayCandles}
            quote={activeQuote}
            quotesByTicker={quotesByTicker}
            minimalistMode={true}
            newsStore={newsStore}
            finnhubApiKey={savedPreferences.finnhubApiKey}
            onSelectTicker={handleSelectCoTickerFromSplitPanel}
            onClose={() => setIsSplitPanelOpen(false)}
          />
        )}
      </main>
      <UndoToast toast={undoToast} onDismiss={() => setUndoToast(null)} />
    </div>
  );
}
