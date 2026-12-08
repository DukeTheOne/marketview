import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Newspaper,
  RefreshCw,
} from 'lucide-react';
import {
  NEWS_TAB_CATALOG,
  type NewsStory,
  type NewsTabId,
} from '../../core/schemas/news';
import {
  DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT,
  selectBriefForNewsTab,
  selectMarketNewsForDisplay,
  selectStoriesForNewsTab,
  type NewsStore,
} from '../../core/stores/newsStore';
import {
  clearLocalLlmConfig,
  saveLocalLlmConfig,
} from '../../ui/news/localLlmSettings';
import { NewsAiSettingsModal } from './NewsAiSettingsModal';
import { NewsBriefStrip } from './NewsBriefStrip';
import {
  NewsStoryInspector,
  formatNewsTimestamp,
  getCatalystLabel,
  getImpactBadgeClass,
  getImpactLabel,
} from './NewsStoryInspector';

export interface NewsDashboardViewProps {
  newsStore: NewsStore;
  finnhubApiKey?: string;
  onSelectTicker: (ticker: string) => void;
  onBackToChart: () => void;
}

function StoryMetaRight({
  story,
  onSelectTicker,
}: {
  story: NewsStory;
  onSelectTicker: (ticker: string) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      {story.relatedTickers.length > 0 && (
        <div className="hidden items-center gap-1 sm:flex">
          {story.relatedTickers.slice(0, 3).map((sym) => (
            <button
              key={sym}
              type="button"
              data-testid={`news-card-ticker-${sym}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectTicker(sym);
              }}
              title={`Open ${sym} chart`}
              className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 font-mono text-[10px] font-bold text-emerald-300 transition hover:border-emerald-400 hover:bg-emerald-500/20 hover:text-white"
            >
              {sym}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-1.5 whitespace-nowrap font-mono text-[10px] text-slate-400">
        <span className="font-semibold text-slate-300">
          {story.primarySource}
        </span>
        {story.sourceCount > 1 && (
          <span className="rounded bg-slate-800 px-1 py-0.2 text-[9px] font-semibold text-sky-300">
            +{story.sourceCount - 1}
          </span>
        )}
        <span>·</span>
        <span>{formatNewsTimestamp(story.publishedAt)}</span>
      </div>

      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
    </div>
  );
}

export function NewsDashboardView({
  newsStore,
  finnhubApiKey,
  onSelectTicker,
  onBackToChart,
}: NewsDashboardViewProps) {
  const [isAiSettingsOpen, setIsAiSettingsOpen] = useState(false);
  const [expandedTab, setExpandedTab] = useState<NewsTabId | null>(null);

  const {
    marketStories,
    marketBriefsByTab,
    selectedTab,
    selectedStoryId,
    isLoadingMarket,
    marketFetchedAt,
    marketError,
    curationNotice,
    isMarketEstimated,
    serverLlmStatus,
    byokLlmConfig,
    loadingStorySummaryById,
    storySummaryErrorById,
  } = useSyncExternalStore(
    newsStore.subscribe,
    newsStore.getState,
    newsStore.getState
  );

  const referenceNowSec = useMemo(
    () => marketFetchedAt ?? Math.floor(Date.now() / 1000),
    [marketFetchedAt]
  );

  const tabCounts = useMemo(() => {
    const counts: Record<NewsTabId, number> = {
      headline: 0,
      macro_policy: 0,
      tech_ai: 0,
      finance: 0,
      healthcare: 0,
      energy: 0,
      consumer_industrial: 0,
    };
    for (const tab of NEWS_TAB_CATALOG) {
      counts[tab.id] = selectStoriesForNewsTab(marketStories, tab.id, {
        nowSec: referenceNowSec,
      }).length;
    }
    return counts;
  }, [marketStories, referenceNowSec]);

  const isFeedExpanded = expandedTab === selectedTab;

  const feedSelection = useMemo(
    () =>
      selectMarketNewsForDisplay(marketStories, selectedTab, {
        nowSec: referenceNowSec,
        maxCollapsedCount: DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT,
        isExpanded: isFeedExpanded,
      }),
    [marketStories, selectedTab, referenceNowSec, isFeedExpanded]
  );

  const activeBrief = useMemo(
    () => selectBriefForNewsTab(marketBriefsByTab, selectedTab),
    [marketBriefsByTab, selectedTab]
  );

  const activeStory = useMemo(() => {
    if (!selectedStoryId) return null;
    return (
      feedSelection.allEligibleStories.find((s) => s.id === selectedStoryId) ??
      null
    );
  }, [feedSelection.allEligibleStories, selectedStoryId]);

  const activeTabMeta = useMemo(
    () => NEWS_TAB_CATALOG.find((t) => t.id === selectedTab),
    [selectedTab]
  );

  useEffect(() => {
    if (
      activeStory &&
      activeStory.summaryAccessStatus === 'none' &&
      !loadingStorySummaryById[activeStory.id] &&
      !storySummaryErrorById[activeStory.id]
    ) {
      void newsStore.getState().loadStorySummary(activeStory.id);
    }
  }, [activeStory, loadingStorySummaryById, storySummaryErrorById, newsStore]);

  const hasByokEnabled =
    byokLlmConfig.enabled && byokLlmConfig.apiKey.trim().length > 0;

  if (activeStory !== null) {
    return (
      <div
        data-testid="news-dashboard-view"
        className="flex flex-1 min-h-0 flex-col overflow-hidden bg-slate-950 text-slate-100"
      >
        {/* Slim Story Detail Header Bar */}
        <header
          data-testid="news-detail-header"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/50 px-3 py-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="news-detail-back-btn"
              onClick={() => newsStore.getState().setSelectedStoryId(null)}
              className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-100 transition hover:border-sky-500/50 hover:bg-slate-800 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to News</span>
            </button>
            {activeTabMeta && (
              <span className="hidden truncate font-mono text-[11px] text-slate-400 sm:inline">
                · {activeTabMeta.label}
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid="news-back-to-chart-btn"
            onClick={onBackToChart}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Chart</span>
          </button>
        </header>

        {/* Centered Full-Page Story Detail */}
        <div
          data-testid="news-detail-page"
          className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5"
        >
          <div className="mx-auto w-full max-w-4xl">
            <NewsStoryInspector
              story={activeStory}
              onSelectTicker={onSelectTicker}
              isLoadingSummary={Boolean(loadingStorySummaryById[activeStory.id])}
              summaryError={storySummaryErrorById[activeStory.id] ?? null}
              onRetrySummary={() =>
                void newsStore
                  .getState()
                  .loadStorySummary(activeStory.id, { force: true })
              }
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="news-dashboard-view"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-slate-950 text-slate-100"
    >
      {/* Slim Unified Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/50 px-3 py-1.5">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md border border-sky-500/30 bg-sky-500/10 text-sky-400">
            <Newspaper className="h-3.5 w-3.5" />
          </div>
          <h1 className="whitespace-nowrap text-xs font-bold tracking-tight text-slate-100 sm:text-sm">
            Market News &amp; Catalysts
          </h1>
          {isMarketEstimated && (
            <span
              data-testid="news-demo-badge"
              className="whitespace-nowrap rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300"
            >
              DEMO · Offline Sample
            </span>
          )}
        </div>

        {/* Topic / Sector Toggle Tabs */}
        <nav
          aria-label="Market news topic tabs"
          className="flex flex-wrap items-center gap-1"
        >
          {NEWS_TAB_CATALOG.map((tab) => {
            const isActive = selectedTab === tab.id;
            const count = tabCounts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`news-tab-${tab.id}`}
                aria-pressed={isActive}
                title={tab.description}
                onClick={() => newsStore.getState().setSelectedTab(tab.id)}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                  isActive
                    ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                {tab.label} ({count})
              </button>
            );
          })}
        </nav>

        {/* Sync & Actions */}
        <div className="flex items-center gap-2">
          <span className="hidden font-mono text-[10px] text-slate-400 lg:inline">
            {marketFetchedAt
              ? `Synced ${formatNewsTimestamp(marketFetchedAt)}`
              : 'Not synced'}
          </span>
          <button
            type="button"
            data-testid="news-refresh-btn"
            onClick={() => {
              void newsStore.getState().refreshMarketNews(finnhubApiKey);
            }}
            disabled={isLoadingMarket}
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] font-medium text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${
                isLoadingMarket ? 'animate-spin text-sky-400' : ''
              }`}
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            data-testid="news-back-to-chart-btn"
            onClick={onBackToChart}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Chart</span>
          </button>
        </div>
      </header>

      {marketError && (
        <div
          data-testid="news-error-banner"
          className="shrink-0 border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300"
        >
          {marketError}
        </div>
      )}

      {/* Initial Loading State */}
      {isLoadingMarket && marketStories.length === 0 ? (
        <div
          data-testid="news-loading-state"
          className="flex flex-1 items-center justify-center p-8"
        >
          <div className="flex flex-col items-center gap-3 text-slate-400">
            <RefreshCw className="h-6 w-6 animate-spin text-sky-400" />
            <span className="font-mono text-xs">
              Fetching market news, critical articles, and daily briefs...
            </span>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden p-3 gap-2.5">
          {/* Top Category Daily Brief Strip */}
          <NewsBriefStrip
            brief={activeBrief}
            tabLabel={activeTabMeta?.label ?? 'Headline'}
            isEstimated={isMarketEstimated}
            curationNotice={curationNotice}
            hasByokEnabled={hasByokEnabled}
            onOpenAiSettings={() => setIsAiSettingsOpen(true)}
          />

          {/* Unified Single-Line Ranked Story List (48h Freshness) */}
          <section
            data-testid="news-story-feed"
            aria-label="Ranked news story feed"
            className="flex flex-1 min-h-0 flex-col overflow-y-auto"
          >
            {feedSelection.visibleCount === 0 ? (
              <div
                data-testid="news-tab-empty"
                className="flex flex-1 flex-col items-center justify-center rounded-xl border border-slate-800/80 bg-slate-900/30 p-6 text-center text-xs text-slate-500"
              >
                No actionable stories in the last 48 hours for this topic.
              </div>
            ) : (
              <div className="space-y-3">
                <div
                  data-testid="news-unified-list"
                  className="divide-y divide-slate-800/70 rounded-xl border border-slate-800/80 bg-slate-900/40"
                >
                  {feedSelection.visibleStories.map((story) => (
                    <div
                      key={story.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`news-story-card-${story.id}`}
                      onClick={() =>
                        newsStore.getState().setSelectedStoryId(story.id)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          newsStore.getState().setSelectedStoryId(story.id);
                        }
                      }}
                      className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-slate-800/50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span
                          title={`Why ${getImpactLabel(story.impactTier)}: ${story.signalTrace}`}
                          className={`shrink-0 rounded border px-1.5 py-0.2 font-mono text-[9px] font-bold uppercase ${getImpactBadgeClass(
                            story.impactTier
                          )}`}
                        >
                          {getImpactLabel(story.impactTier)}
                        </span>
                        <span className="hidden shrink-0 rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.2 font-mono text-[9px] font-medium text-slate-300 sm:inline-block">
                          {getCatalystLabel(story.catalyst)}
                        </span>
                        <span
                          title={story.title}
                          className="truncate text-xs font-semibold text-slate-100 sm:text-[13px]"
                        >
                          {story.title}
                        </span>
                      </div>

                      <StoryMetaRight
                        story={story}
                        onSelectTicker={onSelectTicker}
                      />
                    </div>
                  ))}
                </div>

                {feedSelection.canExpand && (
                  <button
                    type="button"
                    data-testid={
                      isFeedExpanded
                        ? 'news-feed-show-less-btn'
                        : 'news-feed-show-more-btn'
                    }
                    onClick={() =>
                      setExpandedTab(isFeedExpanded ? null : selectedTab)
                    }
                    className="w-full rounded-lg border border-slate-800/80 bg-slate-900/50 px-3 py-1.5 text-center font-mono text-[11px] font-semibold text-slate-300 transition hover:border-slate-700 hover:bg-slate-800/60 hover:text-white"
                  >
                    {isFeedExpanded
                      ? 'Show less'
                      : `··· Show more (${feedSelection.hiddenCount} more)`}
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      <NewsAiSettingsModal
        isOpen={isAiSettingsOpen}
        serverLlmStatus={serverLlmStatus}
        byokConfig={byokLlmConfig}
        onSave={(nextConfig) => {
          const saved = saveLocalLlmConfig(nextConfig);
          newsStore.getState().setByokLlmConfig(saved);
          void newsStore.getState().refreshMarketNews(finnhubApiKey);
        }}
        onClear={() => {
          const cleared = clearLocalLlmConfig();
          newsStore.getState().setByokLlmConfig(cleared);
          void newsStore.getState().refreshMarketNews(finnhubApiKey);
        }}
        onClose={() => setIsAiSettingsOpen(false)}
      />
    </div>
  );
}
