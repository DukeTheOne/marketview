import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  DEFAULT_CLUSTER_HORIZON_SEC,
  tokenizeCanonicalTitle,
} from '../analytics/newsScoring';
import type { NewsDataProvider } from '../providers/NewsDataProvider';
import { TickerSymbolSchema } from '../schemas/market';
import {
  ByokLlmConfigSchema,
  type ByokLlmConfig,
  type LlmServerStatus,
  type MarketNewsBrief,
  type NewsStory,
  type NewsTabId,
  type TickerNewsSnapshot,
} from '../schemas/news';

export interface NewsState {
  // Global Market News Window state
  marketStories: NewsStory[];
  marketBrief: MarketNewsBrief | null;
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

  // LLM Runtime Status (ephemeral, never synced)
  serverLlmStatus: LlmServerStatus;
  byokLlmConfig: ByokLlmConfig;

  // Actions
  loadMarketNews: (options?: {
    force?: boolean;
    finnhubApiKey?: string;
  }) => Promise<void>;
  refreshMarketNews: (finnhubApiKey?: string) => Promise<void>;
  loadTickerNews: (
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
  clearCache?: (scope?: 'market' | 'ticker' | string) => void;
}

const HEADLINE_MAX_ITEMS = 15;

function sortStoriesByRank(stories: readonly NewsStory[]): NewsStory[] {
  return [...stories].sort((a, b) => {
    if (b.importanceScore !== a.importanceScore) {
      return b.importanceScore - a.importanceScore;
    }
    return b.publishedAt - a.publishedAt;
  });
}

/**
 * Pure selector returning ranked NewsStory items for the active News Window tab.
 */
export function selectStoriesForNewsTab(
  stories: readonly NewsStory[],
  tab: NewsTabId
): NewsStory[] {
  const marketEligible = stories.filter(
    (story) => story.placementScope !== 'stock_only'
  );

  if (tab === 'headline') {
    const ranked = sortStoriesByRank(
      marketEligible.filter((story) => story.impactTier !== 'low')
    );
    const highItems = ranked.filter((story) => story.impactTier === 'high');
    if (highItems.length >= HEADLINE_MAX_ITEMS) {
      return highItems;
    }
    return ranked.slice(0, HEADLINE_MAX_ITEMS);
  }

  return sortStoriesByRank(
    marketEligible.filter((story) => story.sectors.includes(tab))
  );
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
      isLlmEnriched: marketStory.isLlmEnriched || baseStory.isLlmEnriched,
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

  return createStore<NewsState>((set, get) => ({
    marketStories: [],
    marketBrief: null,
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

    serverLlmStatus: {
      serverLlmConfigured: false,
      provider: 'none',
      model: null,
    },
    byokLlmConfig: ByokLlmConfigSchema.parse({}),

    loadMarketNews: async (options = {}) => {
      const force = options.force ?? false;
      const state = get();

      if (
        !force &&
        state.hasLoadedMarketOnce &&
        state.marketStories.length > 0
      ) {
        return;
      }

      if (!force && activeMarketPromise && state.isLoadingMarket) {
        return activeMarketPromise;
      }

      if (force) {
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
            currentState.selectedTab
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
            marketBrief: snapshot.brief,
            selectedStoryId: keepSelected
              ? currentState.selectedStoryId
              : (visibleForTab[0]?.id ?? null),
            isLoadingMarket: false,
            hasLoadedMarketOnce: true,
            marketFetchedAt: snapshot.fetchedAt,
            marketError: null,
            curationNotice: snapshot.curationNotice,
            isMarketEstimated: snapshot.isEstimated,
            providerId: snapshot.providerId,
            tickerNewsBySymbol: nextTickerNewsBySymbol,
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

    loadTickerNews: async (rawTicker, options = {}) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      const force = options.force ?? false;
      const state = get();

      if (!force && state.tickerNewsBySymbol[ticker]) {
        return;
      }

      const existingInFlight = activeTickerPromises.get(ticker);
      if (!force && existingInFlight && state.loadingTickerBySymbol[ticker]) {
        return existingInFlight;
      }

      if (force) {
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
        clearable.clearCache('market');
      }
      set({ byokLlmConfig: validated });
    },

    setSelectedTab: (tab: NewsTabId) => {
      const { marketStories, selectedStoryId } = get();
      const visible = selectStoriesForNewsTab(marketStories, tab);
      const keepSelected =
        selectedStoryId !== null &&
        visible.some((s) => s.id === selectedStoryId);

      set({
        selectedTab: tab,
        selectedStoryId: keepSelected
          ? selectedStoryId
          : (visible[0]?.id ?? null),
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
