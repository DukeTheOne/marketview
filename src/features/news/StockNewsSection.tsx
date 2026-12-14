import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Newspaper,
  RefreshCw,
  RotateCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { isNearDuplicateOfHeadline } from '../../core/analytics/newsScoring';
import {
  DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT,
  selectTickerNewsForDisplay,
  type NewsStore,
} from '../../core/stores/newsStore';
import {
  formatNewsTimestamp,
  getCatalystLabel,
  getImpactBadgeClass,
  getImpactLabel,
  getToneBadgeInfo,
} from './NewsStoryInspector';

export interface StockNewsSectionProps {
  ticker: string;
  newsStore: NewsStore;
  finnhubApiKey?: string;
  onSelectTicker?: (ticker: string) => void;
}

export function StockNewsSection({
  ticker,
  newsStore,
  finnhubApiKey,
  onSelectTicker,
}: StockNewsSectionProps) {
  const normalizedTicker = ticker.trim().toUpperCase();
  const {
    tickerNewsBySymbol,
    loadingTickerBySymbol,
    loadingTickerBriefBySymbol,
    tickerErrorBySymbol,
    loadingStorySummaryById,
    storySummaryErrorById,
    serverLlmStatus,
    byokLlmConfig,
  } = useSyncExternalStore(
    newsStore.subscribe,
    newsStore.getState,
    newsStore.getState
  );

  const snapshot = tickerNewsBySymbol[normalizedTicker];
  const isLoading = loadingTickerBySymbol[normalizedTicker] ?? false;
  const isLoadingBrief = loadingTickerBriefBySymbol[normalizedTicker] ?? false;
  const error = tickerErrorBySymbol[normalizedTicker] ?? null;

  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [lowImpactFallbackTicker, setLowImpactFallbackTicker] = useState<
    string | null
  >(null);
  const [expandedStoryState, setExpandedStoryState] = useState<{
    ticker: string;
    storyId: string;
  } | null>(null);

  const isExpanded = expandedTicker === normalizedTicker;
  const includeLowImpactFallback =
    lowImpactFallbackTicker === normalizedTicker;
  const expandedStoryId =
    expandedStoryState?.ticker === normalizedTicker
      ? expandedStoryState.storyId
      : null;

  const handleToggleStorySummary = (storyId: string) => {
    if (expandedStoryId === storyId) {
      setExpandedStoryState(null);
      return;
    }
    setExpandedStoryState({ ticker: normalizedTicker, storyId });
    void newsStore.getState().loadStorySummary(storyId);
  };

  useEffect(() => {
    void newsStore
      .getState()
      .loadTickerNews(normalizedTicker, { finnhubApiKey });
  }, [newsStore, normalizedTicker, finnhubApiKey]);

  const stories = snapshot?.stories ?? [];
  const selection = selectTickerNewsForDisplay(stories, {
    maxCollapsedCount: DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT,
    isExpanded,
    includeLowImpactFallback,
  });
  const hasByok =
    byokLlmConfig.enabled && byokLlmConfig.apiKey.trim().length > 0;
  const canUseAiBrief = serverLlmStatus.serverLlmConfigured || hasByok;

  return (
    <section
      data-testid="stock-news-section"
      aria-label={`${normalizedTicker} news and catalysts`}
      className="flex flex-1 min-h-[180px] flex-col gap-2.5 rounded-xl border border-slate-800/70 bg-slate-900/35 p-3"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/70 pb-2">
        <div className="flex items-center gap-2">
          <Newspaper className="h-3.5 w-3.5 text-sky-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            News &amp; Catalysts
          </h3>
          {selection.activePoolCount > 0 && (
            <span className="rounded-full bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-slate-300">
              {selection.activePoolCount}
            </span>
          )}
          {snapshot?.isEstimated && (
            <span
              data-testid="stock-news-demo-badge"
              className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-amber-300"
            >
              DEMO
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {canUseAiBrief && stories.length > 0 && (
            <button
              type="button"
              data-testid="stock-ai-brief-btn"
              disabled={isLoadingBrief}
              onClick={() => {
                void newsStore.getState().requestTickerAiBrief(normalizedTicker);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/15 px-2 py-1 font-mono text-[10px] font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
            >
              <Sparkles
                className={`h-3 w-3 ${isLoadingBrief ? 'animate-pulse' : ''}`}
              />
              <span>{isLoadingBrief ? 'Briefing...' : 'AI Brief'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="stock-news-refresh-btn"
            disabled={isLoading}
            onClick={() => {
              void newsStore.getState().loadTickerNews(normalizedTicker, {
                force: true,
                finnhubApiKey,
              });
            }}
            title={`Refresh ${normalizedTicker} news`}
            className="flex h-6 w-6 items-center justify-center rounded-md border border-slate-800 bg-slate-950 text-slate-400 transition hover:border-slate-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${isLoading ? 'animate-spin text-sky-400' : ''}`}
            />
          </button>
        </div>
      </div>

      {/* On-Demand Stock AI Brief Card */}
      {snapshot?.aiBrief && (
        <div
          data-testid="stock-ai-brief-card"
          className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-2.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-3 w-3 text-violet-300" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-violet-200">
                {normalizedTicker} AI Catalyst Brief
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className={`rounded border px-1 py-0.2 font-mono text-[9px] font-semibold ${
                  getToneBadgeInfo(snapshot.aiBrief.tone).className
                }`}
              >
                {getToneBadgeInfo(snapshot.aiBrief.tone).label}
              </span>
              {snapshot.aiBrief.modelLabel && (
                <span className="font-mono text-[9px] text-slate-400">
                  {snapshot.aiBrief.modelLabel}
                </span>
              )}
            </div>
          </div>
          <ul className="space-y-1">
            {snapshot.aiBrief.bullets.map((bullet, idx) => (
              <li
                key={idx}
                className="flex items-start gap-1.5 text-[11px] leading-snug text-slate-200"
              >
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-violet-300" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Error Notice */}
      {error && (
        <div
          data-testid="stock-news-error"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300"
        >
          {error}
        </div>
      )}

      {/* Loading State */}
      {isLoading && stories.length === 0 ? (
        <div
          data-testid="stock-news-loading"
          className="flex flex-1 items-center justify-center py-6 text-slate-400"
        >
          <div className="flex items-center gap-2 font-mono text-xs">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-400" />
            <span>Loading {normalizedTicker} catalysts...</span>
          </div>
        </div>
      ) : stories.length === 0 ? (
        <div
          data-testid="stock-news-empty"
          className="flex flex-1 items-center justify-center py-6 text-center text-xs text-slate-500"
        >
          No recent catalyst headlines found for {normalizedTicker}.
        </div>
      ) : selection.visibleStories.length === 0 &&
        selection.hasLowImpactFallback ? (
        <div
          data-testid="stock-news-filtered-empty"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center text-xs text-slate-500"
        >
          <span>
            No critical, high, or notable news for {normalizedTicker} right now.
          </span>
          <button
            type="button"
            data-testid="stock-news-show-low-impact-btn"
            onClick={() => setLowImpactFallbackTicker(normalizedTicker)}
            className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1 font-mono text-[10px] font-semibold text-slate-300 transition hover:border-slate-700 hover:text-white"
          >
            Show {selection.lowImpactStories.length} routine{' '}
            {selection.lowImpactStories.length === 1 ? 'headline' : 'headlines'}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {selection.isShowingLowImpactFallback && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-2.5 py-1.5 font-mono text-[10px] text-slate-400">
              <span>Showing routine headlines</span>
              <button
                type="button"
                data-testid="stock-news-hide-low-impact-btn"
                onClick={() => {
                  setLowImpactFallbackTicker(null);
                  setExpandedTicker(null);
                }}
                className="font-semibold text-sky-400 transition hover:text-sky-300"
              >
                Hide
              </button>
            </div>
          )}

          {selection.visibleStories.map((story) => {
            const toneInfo = getToneBadgeInfo(story.tone);
            const coTickers = story.relatedTickers.filter(
              (t) => t !== normalizedTicker
            );
            const isPromoted =
              story.isSystemicPromotion || story.placementScope === 'both';
            const isStoryExpanded = expandedStoryId === story.id;
            const isLoadingSummary =
              loadingStorySummaryById[story.id] ?? false;
            const summaryError = storySummaryErrorById[story.id] ?? null;

            return (
              <article
                key={story.id}
                data-testid={`stock-news-story-${story.id}`}
                className="flex flex-col gap-1.5 rounded-lg border border-slate-800/80 bg-slate-950/60 p-2.5 transition hover:border-slate-700"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    <span
                      title={`Why ${getImpactLabel(story.impactTier)}: ${story.signalTrace}`}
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
                        data-testid="stock-news-sector-mover-badge"
                        className="inline-flex items-center gap-0.5 rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-sky-300"
                      >
                        <TrendingUp className="h-2.5 w-2.5" />
                        <span>Sector Mover</span>
                      </span>
                    )}
                    {story.isLlmEnriched && (
                      <span className="inline-flex items-center gap-0.5 rounded border border-violet-500/35 bg-violet-500/15 px-1 py-0.2 font-mono text-[9px] font-semibold text-violet-300">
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

                <button
                  type="button"
                  data-testid={`stock-news-toggle-${story.id}`}
                  aria-expanded={isStoryExpanded}
                  onClick={() => handleToggleStorySummary(story.id)}
                  className="group flex w-full items-start justify-between gap-1.5 text-left text-xs font-semibold leading-snug text-slate-100 transition hover:text-sky-300"
                >
                  <span>{story.title}</span>
                  {isStoryExpanded ? (
                    <ChevronUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  ) : (
                    <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 group-hover:text-sky-400" />
                  )}
                </button>

                <p className="text-[11px] leading-snug text-slate-400">
                  {story.whyItMatters}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-500">
                    <span className="text-slate-300">{story.primarySource}</span>
                    {story.sourceCount > 1 && (
                      <span className="text-sky-400">+{story.sourceCount - 1}</span>
                    )}
                    <span>·</span>
                    <span>{formatNewsTimestamp(story.publishedAt)}</span>
                    {!story.isEstimated && (
                      <a
                        data-testid={`stock-news-external-link-${story.id}`}
                        href={story.primaryUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={`Open ${story.primarySource} article`}
                        aria-label={`Open ${story.primarySource} article in new tab`}
                        className="inline-flex items-center text-slate-500 transition hover:text-sky-400"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                  </div>

                  {coTickers.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      {coTickers.map((coSym) => (
                        <button
                          key={coSym}
                          type="button"
                          data-testid={`stock-news-co-ticker-${coSym}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTicker?.(coSym);
                          }}
                          title={`Switch to ${coSym}`}
                          className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 font-mono text-[10px] font-bold text-emerald-300 transition hover:border-emerald-400 hover:bg-emerald-500/20 hover:text-white"
                        >
                          {coSym}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {isStoryExpanded && (
                  <div
                    data-testid={`stock-news-summary-panel-${story.id}`}
                    className="mt-1 space-y-2 rounded-md border border-slate-800/90 bg-slate-900/70 p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Summary
                        </span>
                        {story.summarySource && (
                          <span className="rounded border border-slate-700/80 bg-slate-800/80 px-1.5 py-0.2 font-mono text-[9px] text-slate-300">
                            via {story.summarySource}
                          </span>
                        )}
                        {story.summaryAccessStatus === 'paywalled_fallback' && (
                          <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-amber-300">
                            Preview only (paywalled)
                          </span>
                        )}
                        {story.summaryAccessStatus === 'partial' && (
                          <span className="rounded border border-slate-700 bg-slate-800/60 px-1.5 py-0.2 font-mono text-[9px] text-slate-400">
                            Partial excerpt
                          </span>
                        )}
                      </div>
                    </div>

                    {isLoadingSummary && !story.articleSummary ? (
                      <div
                        data-testid="stock-news-summary-loading"
                        className="space-y-1.5 py-0.5"
                      >
                        <div className="space-y-1.5 animate-pulse">
                          <div className="h-2 w-full rounded bg-slate-800" />
                          <div className="h-2 w-11/12 rounded bg-slate-800" />
                          <div className="h-2 w-4/5 rounded bg-slate-800" />
                        </div>
                        <p className="font-mono text-[10px] text-slate-400">
                          Reading article...
                        </p>
                      </div>
                    ) : story.articleSummary ? (
                      <p
                        data-testid="stock-news-summary-text"
                        className="text-[11px] leading-relaxed text-slate-200"
                      >
                        {story.articleSummary}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {story.summary &&
                          !isNearDuplicateOfHeadline(
                            story.summary,
                            story.title
                          ) && (
                            <p className="text-[11px] leading-relaxed text-slate-300">
                              {story.summary}
                            </p>
                          )}
                        {summaryError && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-rose-500/25 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-200">
                            <span className="truncate">
                              Unable to load summary ({summaryError}).
                            </span>
                            <button
                              type="button"
                              data-testid={`stock-news-summary-retry-${story.id}`}
                              onClick={() => {
                                void newsStore
                                  .getState()
                                  .loadStorySummary(story.id, { force: true });
                              }}
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-100 transition hover:bg-rose-500/30"
                            >
                              <RotateCw className="h-2.5 w-2.5" />
                              <span>Retry</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-end border-t border-slate-800/70 pt-1.5">
                      {story.isEstimated ? (
                        <span
                          data-testid={`stock-news-offline-sample-${story.id}`}
                          className="font-mono text-[10px] text-amber-300/80"
                        >
                          Offline demo sample
                        </span>
                      ) : (
                        <a
                          data-testid={`stock-news-read-source-${story.id}`}
                          href={story.primaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-sky-400 transition hover:text-sky-300"
                        >
                          <span>Read source ↗</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}

          {selection.canExpand && (
            <button
              type="button"
              data-testid={
                isExpanded
                  ? 'stock-news-show-less-btn'
                  : 'stock-news-show-more-btn'
              }
              onClick={() =>
                setExpandedTicker(isExpanded ? null : normalizedTicker)
              }
              className="w-full rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-1.5 text-center font-mono text-[11px] font-semibold text-slate-300 transition hover:border-slate-700 hover:bg-slate-900 hover:text-white"
            >
              {isExpanded
                ? 'Show less'
                : `··· Show more (${selection.hiddenCount} more)`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
