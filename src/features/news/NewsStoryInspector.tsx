import {
  Activity,
  ExternalLink,
  Newspaper,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  NewsCatalystType,
  NewsImpactTier,
  NewsSector,
  NewsStory,
  NewsTone,
} from '../../core/schemas/news';

export interface NewsStoryInspectorProps {
  story: NewsStory | null;
  onSelectTicker: (ticker: string) => void;
}

const CATALYST_LABELS: Record<NewsCatalystType, string> = {
  central_bank: 'Central Bank',
  macro_release: 'Macro Data',
  geopolitics: 'Geopolitics',
  market_move: 'Market Move',
  earnings: 'Earnings',
  deal_ma: 'Deal / M&A',
  guidance: 'Guidance',
  regulatory: 'Regulatory',
  product_launch: 'Product',
  analyst_action: 'Analyst',
  sector_trend: 'Sector Mover',
};

const SECTOR_LABELS: Record<NewsSector, string> = {
  macro_policy: 'Macro & Policy',
  tech_ai: 'Tech & AI',
  finance: 'Finance',
  healthcare: 'Healthcare',
  energy: 'Energy',
  consumer_industrial: 'Consumer & Ind.',
};

export function getCatalystLabel(catalyst: NewsCatalystType): string {
  return CATALYST_LABELS[catalyst] ?? catalyst;
}

export function getSectorLabel(sector: NewsSector): string {
  return SECTOR_LABELS[sector] ?? sector;
}

export function getImpactBadgeClass(tier: NewsImpactTier): string {
  switch (tier) {
    case 'high':
      return 'border-rose-500/35 bg-rose-500/15 text-rose-300';
    case 'medium':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    case 'low':
      return 'border-slate-700 bg-slate-800/80 text-slate-400';
  }
}

export function getImpactLabel(tier: NewsImpactTier): string {
  if (tier === 'high') return 'High';
  if (tier === 'medium') return 'Medium';
  return 'Low';
}

export function getToneBadgeInfo(tone: NewsTone): {
  label: string;
  className: string;
} {
  switch (tone) {
    case 'bullish':
      return {
        label: 'Bullish',
        className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      };
    case 'bearish':
      return {
        label: 'Bearish',
        className: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
      };
    case 'mixed':
      return {
        label: 'Mixed',
        className: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      };
    case 'neutral':
      return {
        label: 'Neutral',
        className: 'border-slate-700 bg-slate-800/80 text-slate-300',
      };
  }
}

export function formatNewsTimestamp(timestampSec: number): string {
  const date = new Date(timestampSec * 1000);
  if (typeof globalThis.document === 'undefined') {
    const h = String(date.getUTCHours()).padStart(2, '0');
    const m = String(date.getUTCMinutes()).padStart(2, '0');
    return `${date.toISOString().slice(0, 10)} ${h}:${m} UTC`;
  }
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - timestampSec);
  if (diffSec < 3600) {
    const mins = Math.max(1, Math.floor(diffSec / 60));
    return `${mins}m ago`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return `${hrs}h ago`;
  }
  const days = Math.floor(diffSec / 86400);
  return `${days}d ago`;
}

export function NewsStoryInspector({
  story,
  onSelectTicker,
}: NewsStoryInspectorProps) {
  if (!story) {
    return (
      <section
        data-testid="news-story-inspector-empty"
        className="flex flex-1 flex-col items-center justify-center rounded-xl border border-slate-800/80 bg-slate-900/30 p-8 text-center text-slate-500"
      >
        <Newspaper className="mb-2 h-6 w-6 text-slate-600" />
        <p className="text-xs font-semibold text-slate-400">
          Select a story to inspect catalysts, signal trace, and clustered outlets.
        </p>
      </section>
    );
  }

  const toneInfo = getToneBadgeInfo(story.tone);

  return (
    <section
      data-testid="news-story-inspector"
      aria-label="Selected news story inspector"
      className="flex flex-1 min-h-0 flex-col overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-900/40 p-4 space-y-4"
    >
      {/* Top Badges */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${getImpactBadgeClass(
            story.impactTier
          )}`}
        >
          {getImpactLabel(story.impactTier)} Impact · {Math.round(story.importanceScore)}
        </span>
        <span
          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${toneInfo.className}`}
        >
          {toneInfo.label}
        </span>
        <span className="rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-300">
          {getCatalystLabel(story.catalyst)}
        </span>
        {(story.isSystemicPromotion || story.placementScope === 'both') && (
          <span
            data-testid="inspector-sector-mover-badge"
            className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300"
          >
            <TrendingUp className="h-2.5 w-2.5" />
            <span>Sector Mover</span>
          </span>
        )}
        {story.isLlmEnriched && (
          <span className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-300">
            <Sparkles className="h-2.5 w-2.5" />
            <span>AI Enriched</span>
          </span>
        )}
        {story.isEstimated && (
          <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
            DEMO
          </span>
        )}
      </div>

      {/* Headline & Meta */}
      <div className="space-y-1.5 border-b border-slate-800/70 pb-3">
        <h2 className="text-base font-bold leading-snug text-white">
          {story.title}
        </h2>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
          <span className="font-semibold text-slate-200">
            {story.primarySource}
          </span>
          {story.sourceCount > 1 && (
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300">
              {story.sourceCount} outlets
            </span>
          )}
          <span>·</span>
          <span>{formatNewsTimestamp(story.publishedAt)}</span>
        </div>
      </div>

      {/* Why It Matters */}
      <div
        data-testid="inspector-why-it-matters"
        className="rounded-lg border border-sky-500/25 bg-sky-500/10 p-3"
      >
        <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
          Why It Matters
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-100">
          {story.whyItMatters}
        </p>
      </div>

      {/* Story Summary */}
      {story.summary && (
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Story Snippet
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            {story.summary}
          </p>
        </div>
      )}

      {/* Deterministic Signal Trace */}
      <div
        data-testid="inspector-signal-trace"
        className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
      >
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          <Activity className="h-3 w-3 text-emerald-400" />
          <span>Signal Breakdown</span>
        </div>
        <p className="mt-1 font-mono text-[11px] text-slate-300">
          {story.signalTrace}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {story.sectors.map((sec) => (
            <span
              key={sec}
              className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400"
            >
              {getSectorLabel(sec)}
            </span>
          ))}
        </div>
      </div>

      {/* Affected / Clickable Tickers */}
      {story.relatedTickers.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Related Tickers (Jump to Chart)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {story.relatedTickers.map((sym) => (
              <button
                key={sym}
                type="button"
                data-testid={`inspector-ticker-pill-${sym}`}
                onClick={() => onSelectTicker(sym)}
                className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 font-mono text-xs font-bold text-emerald-300 transition hover:border-emerald-400 hover:bg-emerald-500/20 hover:text-white"
              >
                {sym}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Clustered Outlet Links */}
      <div className="space-y-1.5 pt-1">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Coverage Cluster ({story.sources.length})
        </div>
        <div className="space-y-1.5">
          {story.sources.map((src, idx) => (
            <a
              key={`${src.sourceId}-${idx}`}
              href={src.url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`inspector-source-link-${idx}`}
              className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2 text-xs transition hover:border-slate-700 hover:bg-slate-900"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-slate-200">
                    {src.sourceName}
                  </span>
                  <span className="rounded bg-slate-800 px-1 py-0.2 font-mono text-[9px] text-slate-400">
                    Tier {src.sourceTier}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {formatNewsTimestamp(src.publishedAt)}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-400">
                  {src.title}
                </p>
              </div>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
