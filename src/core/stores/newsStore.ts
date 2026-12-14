import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  DEFAULT_CLUSTER_HORIZON_SEC,
  DEFAULT_FEED_MAX_AGE_SEC,
  isActionableImpactTier,
  tokenizeCanonicalTitle,
} from '../analytics/newsScoring';
import type { NewsDataProvider } from '../providers/NewsDataProvider';
import { resetNewsProxyState } from '../providers/ProxyNewsProvider';
import { TickerSymbolSchema } from '../schemas/market';
import {
  ByokLlmConfigSchema,
  type ByokLlmConfig,
  type CategoryNewsBrief,
  type LlmServerStatus,
  type MarketNewsBriefsByTab,
  type NewsStory,
  type NewsTabId,
  type TickerEarningsSnapshot,
  type TickerNewsSnapshot,
} from '../schemas/news';

export interface NewsState {
  // Global Market News Window state
  marketStories: NewsStory[];
  marketBriefsByTab: MarketNewsBriefsByTab | null;
  selectedTab: NewsTabId;
  selectedStoryId: string | null;
  isLoadingMarket: boolean;
  hasLoadedMarketOnce: boolean;
  marketFetchedAt: number | null;
  marketError: string | null;
  curationNotice: string | null;
  isMarketEstimated: boolean;
  providerId: string;

  // Individual Stock Info Split Panel news state (keyed by uppercase ticker)
  tickerNewsBySymbol: Record<string, TickerNewsSnapshot>;
  loadingTickerBySymbol: Record<string, boolean>;
  loadingTickerBriefBySymbol: Record<string, boolean>;
  tickerErrorBySymbol: Record<string, string | null>;

  // Individual Stock Info SEC filings & earnings state (keyed by uppercase ticker)
  tickerEarningsBySymbol: Record<string, TickerEarningsSnapshot>;
  loadingEarningsBySymbol: Record<string, boolean>;
  earningsErrorBySymbol: Record<string, string | null>;

  // LLM Runtime Status (ephemeral, never synced)
  serverLlmStatus: LlmServerStatus;
  byokLlmConfig: ByokLlmConfig;

  // On-demand full-article summary state (keyed by story.id)
  loadingStorySummaryById: Record<string, boolean>;
  storySummaryErrorById: Record<string, string | null>;

  // Actions
  loadMarketNews: (options?: {
    force?: boolean;
    finnhubApiKey?: string;
  }) => Promise<void>;
  refreshMarketNews: (finnhubApiKey?: string) => Promise<void>;
  loadStorySummary: (
    storyId: string,
    options?: { force?: boolean }
  ) => Promise<void>;
  loadTickerNews: (
    ticker: string,
    options?: { force?: boolean; finnhubApiKey?: string }
  ) => Promise<void>;
  loadTickerEarnings: (
    ticker: string,
    options?: { force?: boolean; finnhubApiKey?: string }
  ) => Promise<void>;
  requestTickerAiBrief: (ticker: string) => Promise<void>;
  checkLlmStatus: () => Promise<void>;
  setByokLlmConfig: (config: ByokLlmConfig) => void;
  setSelectedTab: (tab: NewsTabId) => void;
  setSelectedStoryId: (id: string | null) => void;
  setProvider: (provider: NewsDataProvider) => void;
}

export type NewsStore = StoreApi<NewsState>;

interface ClearableNewsProvider {
  clearCache?: (
    scope?: 'all' | 'market' | 'ticker' | 'earnings' | 'summaries' | string
  ) => void;
}

const HEADLINE_MAX_ITEMS = 20;
export const DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT = 10;

export interface NewsTabQueryOptions {
  /** Reference Unix seconds UTC; when provided, enforces maxAgeSec freshness cap */
  nowSec?: number;
  /** Maximum story age in seconds (defaults to DEFAULT_FEED_MAX_AGE_SEC = 48h) */
  maxAgeSec?: number;
}

export interface MarketNewsDisplayOptions extends NewsTabQueryOptions {
  maxCollapsedCount?: number;
  isExpanded?: boolean;
}

export interface MarketNewsDisplaySelection {
  /** Single unified ranked list of visible stories (capped at 10 when collapsed) */
  visibleStories: NewsStory[];
  allEligibleStories: NewsStory[];
  visibleCount: number;
  hiddenCount: number;
  canExpand: boolean;
}

function sortStoriesByRank(stories: readonly NewsStory[]): NewsStory[] {
  return [...stories].sort((a, b) => {
    if (b.importanceScore !== a.importanceScore) {
      return b.importanceScore - a.importanceScore;
    }
    return b.publishedAt - a.publishedAt;
  });
}

/**
 * Pure selector returning ranked NewsStory items for the active News Window tab,
 * optionally enforcing a 48-hour freshness cap when `nowSec` is provided.
 */
export function selectStoriesForNewsTab(
  stories: readonly NewsStory[],
  tab: NewsTabId,
  options: NewsTabQueryOptions = {}
): NewsStory[] {
  const maxAgeSec = options.maxAgeSec ?? DEFAULT_FEED_MAX_AGE_SEC;
  const cutoffSec =
    options.nowSec !== undefined ? options.nowSec - maxAgeSec : null;

  const actionableMarketEligible = stories.filter(
    (story) =>
      story.placementScope !== 'stock_only' &&
      isActionableImpactTier(story.impactTier) &&
      (cutoffSec === null || story.publishedAt >= cutoffSec)
  );

  if (tab === 'headline') {
    const ranked = sortStoriesByRank(actionableMarketEligible);
    const criticalItems = ranked.filter(
      (story) => story.impactTier === 'critical'
    );
    if (criticalItems.length >= HEADLINE_MAX_ITEMS) {
      return criticalItems;
    }
    return ranked.slice(0, HEADLINE_MAX_ITEMS);
  }

  return sortStoriesByRank(
    actionableMarketEligible.filter((story) => story.sectors.includes(tab))
  );
}

/**
 * Pure selector returning a single unified ranked list of Market News stories,
 * capped at 10 visible items when collapsed.
 */
export function selectMarketNewsForDisplay(
  stories: readonly NewsStory[],
  tab: NewsTabId,
  options: MarketNewsDisplayOptions = {}
): MarketNewsDisplaySelection {
  const allEligibleStories = selectStoriesForNewsTab(stories, tab, options);
  const limit = Math.max(
    1,
    options.maxCollapsedCount ?? DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT
  );
  const visibleStories = options.isExpanded
    ? allEligibleStories
    : allEligibleStories.slice(0, limit);

  return {
    visibleStories,
    allEligibleStories,
    visibleCount: visibleStories.length,
    hiddenCount: Math.max(0, allEligibleStories.length - visibleStories.length),
    canExpand: allEligibleStories.length > limit,
  };
}

/**
 * Pure selector returning the CategoryNewsBrief for the active tab.
 */
export function selectBriefForNewsTab(
  briefsByTab: MarketNewsBriefsByTab | null,
  tab: NewsTabId
): CategoryNewsBrief | null {
  return briefsByTab ? briefsByTab[tab] : null;
}

export const DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT = 3;

export interface TickerNewsDisplayOptions {
  /** Maximum stories shown when collapsed (defaults to 3) */
  maxCollapsedCount?: number;
  /** When true, returns all eligible stories instead of slicing to maxCollapsedCount */
  isExpanded?: boolean;
  /**
   * When true AND zero High/Medium stories exist, reveals Low-impact stories
   * (still respecting maxCollapsedCount / isExpanded).
   */
  includeLowImpactFallback?: boolean;
}

export interface TickerNewsDisplaySelection {
  /** Final list of stories to render right now */
  visibleStories: NewsStory[];
  /** All High & Medium impact stories (ranked) */
  highMediumStories: NewsStory[];
  /** All filtered-out Low impact stories (ranked) */
  lowImpactStories: NewsStory[];
  /** Total stories in the active pool before collapsed slicing */
  activePoolCount: number;
  /** Number of remaining stories hidden behind "Show more" */
  hiddenCount: number;
  /** True when activePoolCount > maxCollapsedCount */
  canExpand: boolean;
  /** True when highMediumStories.length === 0 && lowImpactStories.length > 0 */
  hasLowImpactFallback: boolean;
  /** True when currently displaying the opt-in Low-impact fallback list */
  isShowingLowImpactFallback: boolean;
}

/**
 * Pure selector partitioning ticker news into actionable (Critical/High/Notable) vs.
 * Routine fallback stories (Noise is always suppressed), applying the default top-3
 * collapsed cap and optional routine fallback.
 */
export function selectTickerNewsForDisplay(
  stories: readonly NewsStory[],
  options: TickerNewsDisplayOptions = {}
): TickerNewsDisplaySelection {
  const ranked = sortStoriesByRank(stories);
  const highMediumStories = ranked.filter((story) =>
    isActionableImpactTier(story.impactTier)
  );
  const lowImpactStories = ranked.filter(
    (story) => story.impactTier === 'routine'
  );

  const limit = Math.max(
    1,
    options.maxCollapsedCount ?? DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT
  );
  const hasLowImpactFallback =
    highMediumStories.length === 0 && lowImpactStories.length > 0;
  const isShowingLowImpactFallback =
    hasLowImpactFallback && Boolean(options.includeLowImpactFallback);
  const activePool = isShowingLowImpactFallback
    ? lowImpactStories
    : highMediumStories;
  const activePoolCount = activePool.length;
  const canExpand = activePoolCount > limit;
  const visibleStories = options.isExpanded
    ? activePool
    : activePool.slice(0, limit);
  const hiddenCount = Math.max(0, activePoolCount - visibleStories.length);

  return {
    visibleStories,
    highMediumStories,
    lowImpactStories,
    activePoolCount,
    hiddenCount,
    canExpand,
    hasLowImpactFallback,
    isShowingLowImpactFallback,
  };
}

function titlesMatchStrongly(a: NewsStory, b: NewsStory): boolean {
  if (a.id === b.id) {
    return true;
  }
  if (Math.abs(a.publishedAt - b.publishedAt) > DEFAULT_CLUSTER_HORIZON_SEC) {
    return false;
  }
  const tokensA = tokenizeCanonicalTitle(a.title);
  const tokensB = tokenizeCanonicalTitle(b.title);
  if (tokensA.length === 0 || tokensB.length === 0) {
    return false;
  }
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 && intersection / union >= 0.55;
}

function preferEnrichedStory(
  baseStory: NewsStory,
  marketStory: NewsStory
): NewsStory {
  const mergedTickers = Array.from(
    new Set([...baseStory.relatedTickers, ...marketStory.relatedTickers])
  );
  const mergedSectors =
    marketStory.sectors.length > 0 ? marketStory.sectors : baseStory.sectors;

  if (marketStory.isLlmEnriched || !baseStory.isLlmEnriched) {
    return {
      ...baseStory,
      impactTier: marketStory.impactTier,
      tone: marketStory.tone,
      whyItMatters: marketStory.whyItMatters,
      signalTrace: marketStory.signalTrace,
      isLlmEnriched: marketStory.isLlmEnriched || baseStory.isLlmEnriched,
      articleSummary:
        marketStory.articleSummary ?? baseStory.articleSummary ?? null,
      summaryAccessStatus:
        marketStory.summaryAccessStatus !== 'none'
          ? marketStory.summaryAccessStatus
          : baseStory.summaryAccessStatus,
      summarySource:
        marketStory.summarySource ?? baseStory.summarySource ?? null,
      summaryCurationMode:
        marketStory.summaryCurationMode ?? baseStory.summaryCurationMode ?? null,
      summaryModelLabel:
        marketStory.summaryModelLabel ?? baseStory.summaryModelLabel ?? null,
      placementScope:
        marketStory.placementScope === 'both'
          ? 'both'
          : baseStory.placementScope,
      isSystemicPromotion:
        marketStory.isSystemicPromotion || baseStory.isSystemicPromotion,
      sectors: mergedSectors,
      relatedTickers: mergedTickers,
      importanceScore: Math.max(
        baseStory.importanceScore,
        marketStory.importanceScore
      ),
    };
  }
  return baseStory;
}

function mergeTickerStoriesWithMarket(
  ticker: string,
  tickerStories: readonly NewsStory[],
  marketStories: readonly NewsStory[]
): NewsStory[] {
  const relevantMarket = marketStories.filter(
    (s) => s.placementScope === 'both' && s.relatedTickers.includes(ticker)
  );
  const allMarketById = new Map(marketStories.map((s) => [s.id, s]));

  const merged: NewsStory[] = [];
  const consumedMarketIds = new Set<string>();

  for (const baseStory of tickerStories) {
    const exactMarket = allMarketById.get(baseStory.id);
    const matchedMarket =
      exactMarket ??
      marketStories.find(
        (m) =>
          m.relatedTickers.includes(ticker) && titlesMatchStrongly(baseStory, m)
      );

    if (matchedMarket) {
      consumedMarketIds.add(matchedMarket.id);
      merged.push(preferEnrichedStory(baseStory, matchedMarket));
    } else {
      merged.push(baseStory);
    }
  }

  for (const marketStory of relevantMarket) {
    if (consumedMarketIds.has(marketStory.id)) {
      continue;
    }
    const alreadyPresent = merged.some((existing) =>
      titlesMatchStrongly(existing, marketStory)
    );
    if (!alreadyPresent) {
      merged.push(marketStory);
    }
  }

  return sortStoriesByRank(merged);
}

/**
 * Creates a headless Zustand store for Market News & Stock Info Catalysts.
 */
export function createNewsStore(initialProvider: NewsDataProvider): NewsStore {
  let currentProvider = initialProvider;
  let activeMarketPromise: Promise<void> | null = null;
  const activeTickerPromises = new Map<string, Promise<void>>();
  const activeEarningsPromises = new Map<string, Promise<void>>();
  const activeStorySummaryPromises = new Map<string, Promise<void>>();

  return createStore<NewsState>((set, get) => ({
    marketStories: [],
    marketBriefsByTab: null,
    selectedTab: 'headline',
    selectedStoryId: null,
    isLoadingMarket: false,
    hasLoadedMarketOnce: false,
    marketFetchedAt: null,
    marketError: null,
    curationNotice: null,
    isMarketEstimated: false,
    providerId: initialProvider.id,

    tickerNewsBySymbol: {},
    loadingTickerBySymbol: {},
    loadingTickerBriefBySymbol: {},
    tickerErrorBySymbol: {},

    tickerEarningsBySymbol: {},
    loadingEarningsBySymbol: {},
    earningsErrorBySymbol: {},

    serverLlmStatus: {
      serverLlmConfigured: false,
      provider: 'none',
      model: null,
    },
    byokLlmConfig: ByokLlmConfigSchema.parse({}),

    loadingStorySummaryById: {},
    storySummaryErrorById: {},

    loadMarketNews: async (options = {}) => {
      const force = options.force ?? false;
      const state = get();

      const hasFallbackDemo =
        currentProvider.id.includes('proxy') && state.isMarketEstimated;

      if (
        !force &&
        state.hasLoadedMarketOnce &&
        state.marketStories.length > 0 &&
        !hasFallbackDemo
      ) {
        return;
      }

      if (!force && activeMarketPromise && state.isLoadingMarket) {
        return activeMarketPromise;
      }

      if (force) {
        if (currentProvider.id.includes('proxy')) {
          resetNewsProxyState();
        }
        const clearable = currentProvider as ClearableNewsProvider;
        if (typeof clearable.clearCache === 'function') {
          clearable.clearCache('market');
        }
      }

      set({ isLoadingMarket: true, marketError: null });

      let promise: Promise<void> | null = null;
      promise = (async () => {
        try {
          const snapshot = await currentProvider.getMarketNews({
            finnhubApiKey: options.finnhubApiKey,
            byokLlmConfig: get().byokLlmConfig,
          });

          const currentState = get();
          const visibleForTab = selectStoriesForNewsTab(
            snapshot.stories,
            currentState.selectedTab,
            { nowSec: snapshot.fetchedAt }
          );
          const keepSelected =
            currentState.selectedStoryId !== null &&
            visibleForTab.some((s) => s.id === currentState.selectedStoryId);

          // Cross-surface enrichment inheritance into already-loaded ticker snapshots
          const nextTickerNewsBySymbol: Record<string, TickerNewsSnapshot> = {};
          for (const [symbol, tickerSnap] of Object.entries(
            currentState.tickerNewsBySymbol
          )) {
            nextTickerNewsBySymbol[symbol] = {
              ...tickerSnap,
              stories: mergeTickerStoriesWithMarket(
                symbol,
                tickerSnap.stories,
                snapshot.stories
              ),
            };
          }

          set({
            marketStories: snapshot.stories,
            marketBriefsByTab: snapshot.briefsByTab,
            selectedStoryId: keepSelected
              ? currentState.selectedStoryId
              : null,
            isLoadingMarket: false,
            hasLoadedMarketOnce: true,
            marketFetchedAt: snapshot.fetchedAt,
            marketError: null,
            curationNotice: snapshot.curationNotice,
            isMarketEstimated: snapshot.isEstimated,
            providerId: snapshot.providerId,
            tickerNewsBySymbol: nextTickerNewsBySymbol,
            loadingStorySummaryById: {},
            storySummaryErrorById: {},
          });
        } catch (err) {
          set({
            isLoadingMarket: false,
            marketError: err instanceof Error ? err.message : String(err),
          });
        } finally {
          if (activeMarketPromise === promise) {
            activeMarketPromise = null;
          }
        }
      })();

      activeMarketPromise = promise;
      return promise;
    },

    refreshMarketNews: async (finnhubApiKey?: string) => {
      await get().loadMarketNews({ force: true, finnhubApiKey });
    },

    loadStorySummary: async (storyId, options = {}) => {
      const force = options.force ?? false;
      const state = get();
      let story = state.marketStories.find((s) => s.id === storyId);
      if (!story) {
        for (const tickerSnap of Object.values(state.tickerNewsBySymbol)) {
          const found = tickerSnap.stories.find((s) => s.id === storyId);
          if (found) {
            story = found;
            break;
          }
        }
      }
      if (!story) {
        return;
      }

      if (
        !force &&
        story.articleSummary &&
        story.summaryAccessStatus !== 'none'
      ) {
        return;
      }

      const existingInFlight = activeStorySummaryPromises.get(storyId);
      if (!force && existingInFlight && state.loadingStorySummaryById[storyId]) {
        return existingInFlight;
      }

      set((prev) => ({
        loadingStorySummaryById: {
          ...prev.loadingStorySummaryById,
          [storyId]: true,
        },
        storySummaryErrorById: {
          ...prev.storySummaryErrorById,
          [storyId]: null,
        },
      }));

      let promise: Promise<void> | null = null;
      promise = (async () => {
        try {
          const result = await currentProvider.getStorySummary(story, {
            byokLlmConfig: get().byokLlmConfig,
          });
          const isLlmMode =
            result.curationMode === 'llm_gemini' ||
            result.curationMode === 'llm_openai_compatible';

          set((prev) => {
            const patchStory = (item: NewsStory): NewsStory =>
              item.id === storyId
                ? {
                    ...item,
                    articleSummary: result.articleSummary,
                    whyItMatters: result.whyItMatters,
                    summaryAccessStatus: result.accessStatus,
                    summarySource: result.sourceUsed,
                    summaryCurationMode: result.curationMode,
                    summaryModelLabel: result.modelLabel,
                    isLlmEnriched: item.isLlmEnriched || isLlmMode,
                  }
                : item;

            const hasMarketMatch = prev.marketStories.some(
              (item) => item.id === storyId
            );
            let hasTickerMatch = false;
            const nextTickerNewsBySymbol: Record<string, TickerNewsSnapshot> = {};
            for (const [symbol, tickerSnap] of Object.entries(
              prev.tickerNewsBySymbol
            )) {
              const matched = tickerSnap.stories.some(
                (item) => item.id === storyId
              );
              if (matched) {
                hasTickerMatch = true;
                nextTickerNewsBySymbol[symbol] = {
                  ...tickerSnap,
                  stories: tickerSnap.stories.map(patchStory),
                };
              } else {
                nextTickerNewsBySymbol[symbol] = tickerSnap;
              }
            }

            return {
              marketStories: hasMarketMatch
                ? prev.marketStories.map(patchStory)
                : prev.marketStories,
              tickerNewsBySymbol: hasTickerMatch
                ? nextTickerNewsBySymbol
                : prev.tickerNewsBySymbol,
              loadingStorySummaryById: {
                ...prev.loadingStorySummaryById,
                [storyId]: false,
              },
              storySummaryErrorById: {
                ...prev.storySummaryErrorById,
                [storyId]: null,
              },
            };
          });
        } catch (err) {
          set((prev) => ({
            loadingStorySummaryById: {
              ...prev.loadingStorySummaryById,
              [storyId]: false,
            },
            storySummaryErrorById: {
              ...prev.storySummaryErrorById,
              [storyId]: err instanceof Error ? err.message : String(err),
            },
          }));
        } finally {
          if (activeStorySummaryPromises.get(storyId) === promise) {
            activeStorySummaryPromises.delete(storyId);
          }
        }
      })();

      activeStorySummaryPromises.set(storyId, promise);
      return promise;
    },

    loadTickerNews: async (rawTicker, options = {}) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      const force = options.force ?? false;
      const state = get();

      const existingTicker = state.tickerNewsBySymbol[ticker];
      const hasFallbackDemo =
        currentProvider.id.includes('proxy') &&
        Boolean(existingTicker?.isEstimated);

      if (!force && existingTicker && !hasFallbackDemo) {
        return;
      }

      const existingInFlight = activeTickerPromises.get(ticker);
      if (!force && existingInFlight && state.loadingTickerBySymbol[ticker]) {
        return existingInFlight;
      }

      if (force) {
        if (currentProvider.id.includes('proxy')) {
          resetNewsProxyState();
        }
        const clearable = currentProvider as ClearableNewsProvider;
        if (typeof clearable.clearCache === 'function') {
          clearable.clearCache(ticker);
        }
      }

      set((prev) => ({
        loadingTickerBySymbol: {
          ...prev.loadingTickerBySymbol,
          [ticker]: true,
        },
        tickerErrorBySymbol: {
          ...prev.tickerErrorBySymbol,
          [ticker]: null,
        },
      }));

      let promise: Promise<void> | null = null;
      promise = (async () => {
        try {
          const snapshot = await currentProvider.getTickerNews(ticker, {
            finnhubApiKey: options.finnhubApiKey,
            byokLlmConfig: get().byokLlmConfig,
          });

          const currentState = get();
          const mergedStories = mergeTickerStoriesWithMarket(
            ticker,
            snapshot.stories,
            currentState.marketStories
          );
          const existingAiBrief =
            currentState.tickerNewsBySymbol[ticker]?.aiBrief ?? null;

          set((prev) => ({
            tickerNewsBySymbol: {
              ...prev.tickerNewsBySymbol,
              [ticker]: {
                ...snapshot,
                stories: mergedStories,
                aiBrief: snapshot.aiBrief ?? existingAiBrief,
              },
            },
            loadingTickerBySymbol: {
              ...prev.loadingTickerBySymbol,
              [ticker]: false,
            },
            tickerErrorBySymbol: {
              ...prev.tickerErrorBySymbol,
              [ticker]: null,
            },
          }));
        } catch (err) {
          set((prev) => ({
            loadingTickerBySymbol: {
              ...prev.loadingTickerBySymbol,
              [ticker]: false,
            },
            tickerErrorBySymbol: {
              ...prev.tickerErrorBySymbol,
              [ticker]: err instanceof Error ? err.message : String(err),
            },
          }));
        } finally {
          if (activeTickerPromises.get(ticker) === promise) {
            activeTickerPromises.delete(ticker);
          }
        }
      })();

      activeTickerPromises.set(ticker, promise);
      return promise;
    },

    loadTickerEarnings: async (rawTicker, options = {}) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      const force = options.force ?? false;
      const state = get();

      const existingEarnings = state.tickerEarningsBySymbol[ticker];
      const hasFallbackDemo =
        currentProvider.id.includes('proxy') &&
        Boolean(existingEarnings?.isEstimated);

      if (!force && existingEarnings && !hasFallbackDemo) {
        return;
      }

      const existingInFlight = activeEarningsPromises.get(ticker);
      if (!force && existingInFlight && state.loadingEarningsBySymbol[ticker]) {
        return existingInFlight;
      }

      if (force) {
        if (currentProvider.id.includes('proxy')) {
          resetNewsProxyState();
        }
        const clearable = currentProvider as ClearableNewsProvider;
        if (typeof clearable.clearCache === 'function') {
          clearable.clearCache(ticker);
        }
      }

      set((prev) => ({
        loadingEarningsBySymbol: {
          ...prev.loadingEarningsBySymbol,
          [ticker]: true,
        },
        earningsErrorBySymbol: {
          ...prev.earningsErrorBySymbol,
          [ticker]: null,
        },
      }));

      let promise: Promise<void> | null = null;
      promise = (async () => {
        try {
          const snapshot = await currentProvider.getTickerEarnings(ticker, {
            finnhubApiKey: options.finnhubApiKey,
          });
          set((prev) => ({
            tickerEarningsBySymbol: {
              ...prev.tickerEarningsBySymbol,
              [ticker]: snapshot,
            },
            loadingEarningsBySymbol: {
              ...prev.loadingEarningsBySymbol,
              [ticker]: false,
            },
            earningsErrorBySymbol: {
              ...prev.earningsErrorBySymbol,
              [ticker]: null,
            },
          }));
        } catch (err) {
          set((prev) => ({
            loadingEarningsBySymbol: {
              ...prev.loadingEarningsBySymbol,
              [ticker]: false,
            },
            earningsErrorBySymbol: {
              ...prev.earningsErrorBySymbol,
              [ticker]: err instanceof Error ? err.message : String(err),
            },
          }));
        } finally {
          if (activeEarningsPromises.get(ticker) === promise) {
            activeEarningsPromises.delete(ticker);
          }
        }
      })();

      activeEarningsPromises.set(ticker, promise);
      return promise;
    },

    requestTickerAiBrief: async (rawTicker) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      const state = get();

      if (state.loadingTickerBriefBySymbol[ticker]) {
        return;
      }

      if (!state.tickerNewsBySymbol[ticker]) {
        await get().loadTickerNews(ticker);
      }

      const snapshot = get().tickerNewsBySymbol[ticker];
      if (!snapshot || snapshot.stories.length === 0) {
        return;
      }

      set((prev) => ({
        loadingTickerBriefBySymbol: {
          ...prev.loadingTickerBriefBySymbol,
          [ticker]: true,
        },
      }));

      try {
        const result = await currentProvider.generateTickerAiBrief(
          ticker,
          snapshot.stories,
          get().byokLlmConfig
        );

        if (result) {
          const updatedAt = Math.floor(Date.now() / 1000);
          set((prev) => {
            const latestSnap = prev.tickerNewsBySymbol[ticker];
            if (!latestSnap) {
              return prev;
            }
            return {
              tickerNewsBySymbol: {
                ...prev.tickerNewsBySymbol,
                [ticker]: {
                  ...latestSnap,
                  aiBrief: {
                    bullets: result.bullets,
                    tone: result.tone,
                    modelLabel: result.model,
                    updatedAt,
                  },
                },
              },
            };
          });
        }
      } finally {
        set((prev) => ({
          loadingTickerBriefBySymbol: {
            ...prev.loadingTickerBriefBySymbol,
            [ticker]: false,
          },
        }));
      }
    },

    checkLlmStatus: async () => {
      try {
        const status = await currentProvider.getLlmStatus();
        set({ serverLlmStatus: status });
      } catch {
        set({
          serverLlmStatus: {
            serverLlmConfigured: false,
            provider: 'none',
            model: null,
          },
        });
      }
    },

    setByokLlmConfig: (config: ByokLlmConfig) => {
      const validated = ByokLlmConfigSchema.parse(config);
      const clearable = currentProvider as ClearableNewsProvider;
      if (typeof clearable.clearCache === 'function') {
        clearable.clearCache();
      }
      set({ byokLlmConfig: validated });
    },

    setSelectedTab: (tab: NewsTabId) => {
      set({
        selectedTab: tab,
        selectedStoryId: null,
      });
    },

    setSelectedStoryId: (id: string | null) => {
      set({ selectedStoryId: id });
    },

    setProvider: (provider: NewsDataProvider) => {
      currentProvider = provider;
      set({
        providerId: provider.id,
        hasLoadedMarketOnce: false,
      });
    },
  }));
}
