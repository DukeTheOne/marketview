import { AlertTriangle, Settings2, Sparkles } from 'lucide-react';
import type {
  CategoryNewsBrief,
  NewsBriefTone,
  NewsCurationMode,
} from '../../core/schemas/news';

export interface NewsBriefStripProps {
  brief: CategoryNewsBrief | null;
  tabLabel: string;
  isEstimated: boolean;
  curationNotice?: string | null;
  hasByokEnabled?: boolean;
  onOpenAiSettings?: () => void;
}

function getOverallToneBadgeClass(tone: NewsBriefTone): string {
  switch (tone) {
    case 'Risk-On':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'Cautious':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    case 'Risk-Off':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    case 'Mixed':
      return 'border-sky-500/30 bg-sky-500/10 text-sky-300';
    case 'Quiet':
      return 'border-slate-700/80 bg-slate-800/70 text-slate-400';
  }
}

function getCurationBadgeInfo(
  mode: NewsCurationMode,
  isEstimated: boolean
): { label: string; className: string; isAi: boolean } {
  if (isEstimated || mode === 'demo') {
    return {
      label: 'DEMO · Offline Sample',
      className: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      isAi: false,
    };
  }
  if (mode === 'llm_gemini') {
    return {
      label: 'AI Curated · Gemini',
      className: 'border-violet-500/35 bg-violet-500/15 text-violet-300',
      isAi: true,
    };
  }
  if (mode === 'llm_openai_compatible') {
    return {
      label: 'AI Curated · OpenAI',
      className: 'border-violet-500/35 bg-violet-500/15 text-violet-300',
      isAi: true,
    };
  }
  return {
    label: 'Deterministic Signal',
    className: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    isAi: false,
  };
}

export function NewsBriefStrip({
  brief,
  tabLabel,
  isEstimated,
  curationNotice = null,
  hasByokEnabled = false,
  onOpenAiSettings,
}: NewsBriefStripProps) {
  if (!brief) {
    return null;
  }

  const curationBadge = getCurationBadgeInfo(brief.curationMode, isEstimated);
  const countLabel =
    brief.storyCount24h === 0
      ? '0 stories · 24h'
      : `${brief.storyCount24h} ${brief.storyCount24h === 1 ? 'story' : 'stories'} · 24h`;

  return (
    <section
      data-testid="news-brief-strip"
      aria-label="Category daily news brief"
      className="rounded-xl border border-slate-800/80 bg-slate-900/55 px-3.5 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="news-brief-heading"
            className="text-[11px] font-bold uppercase tracking-wider text-slate-300"
          >
            {tabLabel} · Today&apos;s Brief
          </span>
          <span
            data-testid="news-overall-tone-badge"
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getOverallToneBadgeClass(
              brief.overallTone
            )}`}
          >
            {brief.overallTone}
          </span>
          <span
            data-testid="news-curation-mode-badge"
            title={brief.modelLabel ?? undefined}
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${curationBadge.className}`}
          >
            {curationBadge.isAi && <Sparkles className="h-2.5 w-2.5" />}
            <span>{curationBadge.label}</span>
          </span>
          {brief.modelLabel && curationBadge.isAi && (
            <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
              {brief.modelLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span
            data-testid="news-brief-count"
            className="rounded border border-slate-800 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
          >
            {countLabel}
          </span>
          {curationNotice && (
            <span
              data-testid="news-curation-notice"
              title={curationNotice}
              className="inline-flex items-center gap-1 rounded border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300"
            >
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span className="max-w-[240px] truncate">{curationNotice}</span>
            </span>
          )}
          {onOpenAiSettings && (
            <button
              type="button"
              data-testid="news-ai-settings-btn"
              onClick={onOpenAiSettings}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[10px] font-semibold transition ${
                hasByokEnabled
                  ? 'border-violet-500/40 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              <Settings2 className="h-3 w-3" />
              <span>AI Config</span>
            </button>
          )}
        </div>
      </div>

      {brief.isQuiet || brief.keyPoints.length === 0 ? (
        <p
          data-testid="news-brief-summary"
          className="mt-2 text-xs italic leading-relaxed text-slate-400"
        >
          {brief.summary}
        </p>
      ) : (
        <div className="mt-2 space-y-2">
          <ul data-testid="news-brief-keypoints" className="space-y-1.5">
            {brief.keyPoints.map((point, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2 text-xs leading-relaxed text-slate-200"
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400/80"
                />
                <span>{point}</span>
              </li>
            ))}
          </ul>
          {brief.marketImpact && (
            <div
              data-testid="news-brief-market-impact"
              className="rounded-lg border border-sky-500/20 bg-sky-500/5 px-2.5 py-1.5 text-xs leading-relaxed text-slate-100"
            >
              <span className="mr-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-sky-300">
                Market Impact
              </span>
              <span>{brief.marketImpact}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
