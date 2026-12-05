import type {
  MacroAssetPillar,
  MacroPillarPulse,
  MacroPulseSummary,
} from '../../core/schemas/macro';

export interface MacroPulseStripProps {
  pulse: MacroPulseSummary;
}

const PILLAR_ORDER: readonly MacroAssetPillar[] = ['stocks', 'usd', 'bonds'];

function getStanceBadgeClass(tone: MacroPillarPulse['tone']): string {
  switch (tone) {
    case 'bullish':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'bearish':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    case 'neutral':
      return 'border-slate-700 bg-slate-800/80 text-slate-300';
  }
}

export function MacroPulseStrip({ pulse }: MacroPulseStripProps) {
  return (
    <section
      data-testid="macro-pulse-strip"
      aria-label="Macro cross-asset pulse summary"
      className="grid grid-cols-1 gap-2.5 md:grid-cols-3"
    >
      {PILLAR_ORDER.map((pillarKey) => {
        const pillar = pulse.pillars[pillarKey];
        return (
          <div
            key={pillarKey}
            data-testid={`macro-pulse-${pillarKey}`}
            className="flex flex-col justify-between gap-1 rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-tight text-slate-200">
                {pillar.label}
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] text-slate-400">
                  <span className="text-emerald-400">{pillar.tailwindCount}↑</span>
                  {' · '}
                  <span>{pillar.neutralCount}—</span>
                  {' · '}
                  <span className="text-rose-400">{pillar.headwindCount}↓</span>
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getStanceBadgeClass(
                    pillar.tone
                  )}`}
                >
                  {pillar.stance}
                </span>
              </div>
            </div>
            <p
              className="truncate text-[11px] text-slate-400"
              title={pillar.driverSummary}
            >
              {pillar.driverSummary}
            </p>
          </div>
        );
      })}
    </section>
  );
}
