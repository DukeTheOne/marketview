import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  Newspaper,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { NEWS_TAB_CATALOG, type NewsTabId } from '../../core/schemas/news';
import {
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
  getToneBadgeInfo,
} from './NewsStoryInspector';

export interface NewsDashboardViewProps {
  newsStore: NewsStore;
  finnhubApiKey?: string;
  onSelectTicker: (ticker: string) => void;
  onBackToChart: () => void;
}

export function NewsDashboardView({
  newsStore,
  finnhubApiKey,
  onSelectTicker,
  onBackToChart,
}: NewsDashboardViewProps) {
  const [isAiSettingsOpen, setIsAiSettingsOpen] = useState(false);

  const {
    marketStories,
    marketBrief,
    selectedTab,
    selectedStoryId,
    isLoadingMarket,
    marketFetchedAt,
    marketError,
    curationNotice,
    isMarketEstimated,
    serverLlmStatus,
    byokLlmConfig,
  } = useSyncExternalStore(
    newsStore.subscribe,
    newsStore.getState,
    newsStore.getState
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
      counts[tab.id] = selectStoriesForNewsTab(marketStories, tab.id).length;
    }
    return counts;
  }, [marketStories]);

  const visibleStories = useMemo(
    () => selectStoriesForNewsTab(marketStories, selectedTab),
    [marketStories, selectedTab]
  );

  const selectedStory = useMemo(() => {
    if (visibleStories.length === 0) return null;
    return (
      visibleStories.find((s) => s.id === selectedStoryId) ??
      visibleStories[0] ??
      null
    );
  }, [visibleStories, selectedStoryId]);

  const hasByokEnabled =
    byokLlmConfig.enabled && byokLlmConfig.apiKey.trim().length > 0;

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
              Clustering market news and scoring catalysts...
            </span>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden p-3 gap-2.5">
          {/* Top Market Brief Strip */}
          <NewsBriefStrip
            brief={marketBrief}
            isEstimated={isMarketEstimated}
            curationNotice={curationNotice}
            hasByokEnabled={hasByokEnabled}
            onOpenAiSettings={() => setIsAiSettingsOpen(true)}
          />

          {/* Master-Detail Split Layout */}
          <div className="grid flex-1 min-h-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(360px,46%)_1fr]">
            {/* Left Pane: Ranked Story Feed */}
            <section
              data-testid="news-story-feed"
              aria-label="Ranked news story feed"
              className="flex min-h-0 flex-col gap-2 overflow-y-auto pr-0.5"
            >
              {visibleStories.length === 0 ? (
                <div
                  data-testid="news-tab-empty"
                  className="flex flex-1 flex-col items-center justify-center rounded-xl border border-slate-800/80 bg-slate-900/30 p-6 text-center text-xs text-slate-500"
                >
                  No high-signal stories matched this topic yet.
                </div>
              ) : (
                visibleStories.map((story) => {
                  const isSelected = selectedStory?.id === story.id;
                  const toneInfo = getToneBadgeInfo(story.tone);
                  const isPromoted =
                    story.isSystemicPromotion ||
                    story.placementScope === 'both';

                  return (
                    <div
                      key={story.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`news-story-card-${story.id}`}
                      aria-pressed={isSelected}
                      onClick={() =>
                        newsStore.getState().setSelectedStoryId(story.id)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          newsStore.getState().setSelectedStoryId(story.id);
                        }
                      }}
                      className={`flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3 text-left transition ${
                        isSelected
                          ? 'border-sky-500/50 bg-sky-500/10 shadow-sm'
                          : 'border-slate-800/80 bg-slate-900/45 hover:border-slate-700 hover:bg-slate-900/75'
                      }`}
                    >
                      {/* Top Meta Badges */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={`rounded border px-1.5 py-0.2 font-mono text-[9px] font-bold uppercase ${getImpactBadgeClass(
                              story.impactTier
                            )}`}
                          >
                            {getImpactLabel(story.impactTier)}
                          </span>
                          <span className="rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.2 font-mono text-[9px] font-medium text-slate-300">
                            {getCatalystLabel(story.catalyst)}
                          </span>
                          {isPromoted && (
                            <span
                              data-testid={`news-card-sector-mover-${story.id}`}
                              className="inline-flex items-center gap-0.5 rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-sky-300"
                            >
                              <TrendingUp className="h-2.5 w-2.5" />
                              <span>Sector Mover</span>
                            </span>
                          )}
                          {story.isLlmEnriched && (
                            <span className="inline-flex items-center gap-0.5 rounded border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-violet-300">
                              <Sparkles className="h-2.5 w-2.5" />
                              <span>AI</span>
                            </span>
                          )}
                        </div>

                        <span
                          className={`rounded border px-1.5 py-0.2 font-mono text-[9px] font-semibold ${toneInfo.className}`}
                        >
                          {toneInfo.label}
                        </span>
                      </div>

                      {/* Headline */}
                      <h3 className="text-xs font-bold leading-snug text-slate-100 sm:text-[13px]">
                        {story.title}
                      </h3>

                      {/* Why It Matters 1-Line Takeaway */}
                      <p className="line-clamp-2 text-[11px] leading-snug text-slate-300">
                        {story.whyItMatters}
                      </p>

                      {/* Bottom Source Cluster + Clickable Ticker Pills */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                        <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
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

                        {story.relatedTickers.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {story.relatedTickers.slice(0, 4).map((sym) => (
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
                      </div>
                    </div>
                  );
                })
              )}
            </section>

            {/* Right Pane: Selected Story Inspector */}
            <NewsStoryInspector
              story={selectedStory}
              onSelectTicker={onSelectTicker}
            />
          </div>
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
