import { Fragment, useMemo, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Landmark,
  RefreshCw,
} from 'lucide-react';
import {
  computeMacroPulseSummary,
  evaluateMacroIndicator,
} from '../../core/analytics/macroEvaluation';
import {
  filterMacroPointsByHorizon,
  formatMacroDelta,
  formatMacroPeriod,
  formatMacroValue,
  formatRelativeGrowthPercent,
} from '../../core/analytics/macroMetrics';
import {
  MACRO_INDICATOR_CATALOG,
  type MacroCategory,
  type MacroFrequency,
  type MacroHorizon,
  type MacroImpactStance,
  type MacroIndicatorDefinition,
  type MacroSeriesSnapshot,
} from '../../core/schemas/macro';
import type { MacroStore } from '../../core/stores/macroStore';
import { MacroHistoryChart } from './MacroHistoryChart';
import { MacroPulseStrip } from './MacroPulseStrip';

export interface MacroDashboardViewProps {
  macroStore: MacroStore;
  onBackToChart: () => void;
}

const CATEGORY_TABS: ReadonlyArray<{
  id: MacroCategory | 'all';
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'inflation', label: 'Inflation' },
  { id: 'labor', label: 'Labor' },
  { id: 'rates', label: 'Rates' },
  { id: 'growth', label: 'Growth' },
];

const HORIZON_OPTIONS: readonly MacroHorizon[] = ['1Y', '5Y', '10Y', 'MAX'];

const FREQUENCY_LABEL: Record<MacroFrequency, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
};

const CATEGORY_COUNTS: Record<MacroCategory | 'all', number> = {
  all: MACRO_INDICATOR_CATALOG.length,
  inflation: MACRO_INDICATOR_CATALOG.filter((d) => d.category === 'inflation')
    .length,
  labor: MACRO_INDICATOR_CATALOG.filter((d) => d.category === 'labor').length,
  rates: MACRO_INDICATOR_CATALOG.filter((d) => d.category === 'rates').length,
  growth: MACRO_INDICATOR_CATALOG.filter((d) => d.category === 'growth').length,
};

function formatSyncTimestamp(timestampSec: number | null): string {
  if (!timestampSec) return 'Not synced';
  const date = new Date(timestampSec * 1000);
  if (typeof globalThis.document === 'undefined') {
    const h = String(date.getUTCHours()).padStart(2, '0');
    const m = String(date.getUTCMinutes()).padStart(2, '0');
    return `${h}:${m} UTC`;
  }
  try {
    return date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(
      date.getUTCMinutes()
    ).padStart(2, '0')} UTC`;
  }
}

function getValueColorClass(
  value: number,
  semantic: MacroIndicatorDefinition['deltaSemantic']
): string {
  if (semantic === 'sign_colored') {
    if (value > 0) return 'text-emerald-400';
    if (value < 0) return 'text-rose-400';
  }
  return 'text-slate-100';
}

function getDeltaColorClass(
  delta: number | null,
  semantic: MacroIndicatorDefinition['deltaSemantic']
): string {
  if (delta === null) return 'text-slate-500';
  if (semantic === 'sign_colored') {
    if (delta > 0) return 'text-emerald-300';
    if (delta < 0) return 'text-rose-300';
  }
  return 'text-slate-200';
}

function ImpactBadge({ stance }: { stance: MacroImpactStance }) {
  if (stance === 'tailwind') {
    return (
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
        ↑ Tailwind
      </span>
    );
  }
  if (stance === 'headwind') {
    return (
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-300">
        ↓ Headwind
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 whitespace-nowrap rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-400">
      — Neutral
    </span>
  );
}

function getRecentReadings(snapshot: MacroSeriesSnapshot) {
  const pts = snapshot.points;
  const startIdx = Math.max(0, pts.length - 5);
  const rows: Array<{
    date: string;
    value: number;
    change: number | null;
  }> = [];
  for (let i = pts.length - 1; i >= startIdx; i -= 1) {
    const curr = pts[i]!;
    const prev = i > 0 ? pts[i - 1]! : null;
    rows.push({
      date: curr.date,
      value: curr.value,
      change:
        prev !== null ? Number((curr.value - prev.value).toFixed(6)) : null,
    });
  }
  return rows;
}

export function MacroDashboardView({
  macroStore,
  onBackToChart,
}: MacroDashboardViewProps) {
  const {
    seriesById,
    selectedCategory,
    expandedIndicatorId,
    selectedHorizon,
    isLoading,
    error,
  } = useSyncExternalStore(
    macroStore.subscribe,
    macroStore.getState,
    macroStore.getState
  );

  const visibleDefinitions = useMemo(() => {
    if (selectedCategory === 'all') {
      return MACRO_INDICATOR_CATALOG;
    }
    return MACRO_INDICATOR_CATALOG.filter(
      (def) => def.category === selectedCategory
    );
  }, [selectedCategory]);

  const pulseSummary = useMemo(
    () => computeMacroPulseSummary(seriesById),
    [seriesById]
  );

  const evaluationsById = useMemo(() => {
    const map: Partial<
      Record<
        MacroIndicatorDefinition['id'],
        ReturnType<typeof evaluateMacroIndicator>
      >
    > = {};
    for (const def of MACRO_INDICATOR_CATALOG) {
      const snap = seriesById[def.id];
      if (snap) {
        map[def.id] = evaluateMacroIndicator(def, snap);
      }
    }
    return map;
  }, [seriesById]);

  const sourceStatus = useMemo(() => {
    const snapshots = Object.values(seriesById).filter(
      (s): s is MacroSeriesSnapshot => Boolean(s)
    );
    if (snapshots.length === 0) {
      return {
        label: 'DEMO · Offline Sample',
        isOfficial: false,
        isMixed: false,
        lastSyncedAt: null as number | null,
      };
    }
    const hasFred = snapshots.some((s) => s.source === 'fred');
    const hasDemo = snapshots.some((s) => s.source === 'demo');
    const lastSyncedAt = Math.max(...snapshots.map((s) => s.fetchedAt));

    if (hasFred && !hasDemo) {
      return {
        label: 'FRED · Official',
        isOfficial: true,
        isMixed: false,
        lastSyncedAt,
      };
    }
    if (hasFred && hasDemo) {
      return {
        label: 'FRED + DEMO',
        isOfficial: false,
        isMixed: true,
        lastSyncedAt,
      };
    }
    return {
      label: 'DEMO · Offline Sample',
      isOfficial: false,
      isMixed: false,
      lastSyncedAt,
    };
  }, [seriesById]);

  const hasAnySeries = Object.keys(seriesById).length > 0;

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Slim Unified Top Toolbar (~40px) */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/50 px-3 py-1.5">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md border border-sky-500/30 bg-sky-500/10 text-sky-400">
            <Landmark className="h-3.5 w-3.5" />
          </div>
          <h1 className="whitespace-nowrap text-xs font-bold tracking-tight text-slate-100 sm:text-sm">
            U.S. Macro Economy
          </h1>
          <span
            data-testid="macro-source-badge"
            className={`whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
              sourceStatus.isOfficial
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : sourceStatus.isMixed
                  ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            {sourceStatus.label}
          </span>
        </div>

        {/* Category Filter Pills */}
        <nav
          aria-label="Macro category filters"
          className="flex flex-wrap items-center gap-1"
        >
          {CATEGORY_TABS.map((tab) => {
            const isActive = selectedCategory === tab.id;
            const count = CATEGORY_COUNTS[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`macro-category-${tab.id}`}
                aria-pressed={isActive}
                onClick={() => macroStore.getState().setSelectedCategory(tab.id)}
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
            Synced {formatSyncTimestamp(sourceStatus.lastSyncedAt)}
          </span>
          <button
            type="button"
            data-testid="macro-refresh-btn"
            onClick={() => {
              void macroStore.getState().refreshAll();
            }}
            disabled={isLoading}
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] font-medium text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${isLoading ? 'animate-spin text-sky-400' : ''}`}
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            data-testid="macro-back-to-chart-btn"
            onClick={onBackToChart}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Chart</span>
          </button>
        </div>
      </header>

      {error && (
        <div className="shrink-0 border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Initial Loading State */}
      {isLoading && !hasAnySeries ? (
        <div
          data-testid="macro-loading-state"
          className="flex flex-1 items-center justify-center p-8"
        >
          <div className="flex flex-col items-center gap-3 text-slate-400">
            <RefreshCw className="h-6 w-6 animate-spin text-sky-400" />
            <span className="font-mono text-xs">
              Loading official U.S. macroeconomic series...
            </span>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
          {/* Compact 3-Pillar Macro Pulse Strip (~68px) */}
          <div className="shrink-0 px-3 pt-2 pb-1.5">
            <MacroPulseStrip pulse={pulseSummary} />
          </div>

          {/* Full-Width Zero-Scroll Scorecard Table */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-2">
            <div className="overflow-x-auto rounded-xl border border-slate-800/80 bg-slate-900/30">
              <table
                data-testid="macro-scorecard-table"
                className="w-full min-w-[920px] border-collapse text-left"
              >
                <thead className="sticky top-0 z-10 border-b border-slate-800/80 bg-slate-900/95 backdrop-blur-sm">
                  <tr className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="w-[215px] px-2.5 py-1.5">Indicator</th>
                    <th className="w-[82px] px-2 py-1.5 text-right">Previous</th>
                    <th className="w-[82px] px-2 py-1.5 text-right">Actual</th>
                    <th className="w-[134px] px-2 py-1.5 text-right">
                      Change / %
                    </th>
                    <th className="w-[92px] px-2 py-1.5 text-center">Stocks</th>
                    <th className="w-[92px] px-2 py-1.5 text-center">USD</th>
                    <th className="w-[92px] px-2 py-1.5 text-center">Bonds</th>
                    <th className="px-2.5 py-1.5">Meaning</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {visibleDefinitions.map((def) => {
                    const snapshot = seriesById[def.id];
                    const evaluation = evaluationsById[def.id];
                    const isExpanded = expandedIndicatorId === def.id;

                    const horizonPoints =
                      isExpanded && snapshot
                        ? filterMacroPointsByHorizon(
                            snapshot.points,
                            selectedHorizon
                          )
                        : [];
                    const recentReadings =
                      isExpanded && snapshot ? getRecentReadings(snapshot) : [];

                    return (
                      <Fragment key={def.id}>
                        <tr
                          data-testid={`macro-row-${def.id}`}
                          tabIndex={0}
                          role="button"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            macroStore.getState().toggleExpandedIndicator(def.id)
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              macroStore
                                .getState()
                                .toggleExpandedIndicator(def.id);
                            }
                          }}
                          className={`cursor-pointer transition focus:outline-none focus-visible:bg-slate-800/70 ${
                            isExpanded
                              ? 'bg-slate-900/90'
                              : 'hover:bg-slate-900/55'
                          }`}
                        >
                          {/* Indicator */}
                          <td className="px-2.5 py-1.5">
                            <div className="flex items-center gap-1.5">
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                              )}
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold leading-tight text-slate-100">
                                  {def.shortName}
                                </div>
                                <div className="truncate font-mono text-[10px] leading-tight text-slate-500">
                                  {def.agency} · {FREQUENCY_LABEL[def.frequency]}
                                  {snapshot
                                    ? ` · ${formatMacroPeriod(
                                        snapshot.latest.date,
                                        def.frequency
                                      )}`
                                    : ''}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Previous */}
                          <td className="px-2 py-1.5 text-right font-mono text-xs text-slate-400">
                            {snapshot?.previous
                              ? formatMacroValue(
                                  snapshot.previous.value,
                                  def.unit,
                                  def.decimals
                                )
                              : '—'}
                          </td>

                          {/* Actual */}
                          <td
                            className={`px-2 py-1.5 text-right font-mono text-xs font-bold ${
                              snapshot
                                ? getValueColorClass(
                                    snapshot.latest.value,
                                    def.deltaSemantic
                                  )
                                : 'text-slate-500'
                            }`}
                          >
                            {snapshot
                              ? formatMacroValue(
                                  snapshot.latest.value,
                                  def.unit,
                                  def.decimals
                                )
                              : '—'}
                          </td>

                          {/* Change / Relative % */}
                          <td className="px-2 py-1.5 text-right font-mono text-xs">
                            {snapshot && snapshot.delta !== null ? (
                              <div className="flex items-baseline justify-end gap-1 whitespace-nowrap">
                                <span
                                  className={`font-semibold ${getDeltaColorClass(
                                    snapshot.delta,
                                    def.deltaSemantic
                                  )}`}
                                >
                                  {formatMacroDelta(
                                    snapshot.delta,
                                    def.unit,
                                    def.decimals
                                  )}
                                </span>
                                {snapshot.relativeChangePercent !== null && (
                                  <span className="text-[10px] text-slate-500">
                                    (
                                    {formatRelativeGrowthPercent(
                                      snapshot.relativeChangePercent
                                    )}
                                    )
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>

                          {/* Stocks / USD / Bonds */}
                          <td className="px-2 py-1.5 text-center">
                            {evaluation ? (
                              <ImpactBadge stance={evaluation.impacts.stocks} />
                            ) : (
                              <span className="font-mono text-[10px] text-slate-500">
                                —
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            {evaluation ? (
                              <ImpactBadge stance={evaluation.impacts.usd} />
                            ) : (
                              <span className="font-mono text-[10px] text-slate-500">
                                —
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            {evaluation ? (
                              <ImpactBadge stance={evaluation.impacts.bonds} />
                            ) : (
                              <span className="font-mono text-[10px] text-slate-500">
                                —
                              </span>
                            )}
                          </td>

                          {/* Meaning */}
                          <td className="max-w-[340px] px-2.5 py-1.5">
                            {evaluation ? (
                              <div
                                className="flex items-center gap-1.5 truncate"
                                title={`${evaluation.regimeLabel}: ${evaluation.takeaway}`}
                              >
                                <span className="shrink-0 rounded border border-slate-700/80 bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-200">
                                  {evaluation.regimeLabel}
                                </span>
                                <span className="truncate text-[11px] text-slate-400">
                                  {evaluation.takeaway}
                                </span>
                              </div>
                            ) : (
                              <span className="font-mono text-[10px] text-slate-500">
                                {isLoading ? 'Loading...' : 'Unavailable'}
                              </span>
                            )}
                          </td>
                        </tr>

                        {/* Click-to-Expand Inline Inspector Drawer */}
                        {isExpanded && (
                          <tr
                            data-testid={`macro-expanded-drawer-${def.id}`}
                            className="bg-slate-900/60"
                          >
                            <td
                              colSpan={8}
                              className="border-t border-slate-800/70 px-3 py-3"
                            >
                              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                                {/* Left Column: Definition, Rule Trace, Recent 5 Releases */}
                                <div className="space-y-2.5 lg:col-span-5">
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div>
                                      <h2 className="text-xs font-bold text-slate-100 sm:text-sm">
                                        {def.name}
                                      </h2>
                                      <span className="font-mono text-[10px] text-slate-400">
                                        {def.agency} ·{' '}
                                        {FREQUENCY_LABEL[def.frequency]}
                                      </span>
                                    </div>
                                    <a
                                      href={def.sourceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-sky-300 transition hover:border-slate-700 hover:text-sky-200"
                                    >
                                      <span>FRED: {def.fredSeriesId}</span>
                                      <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  </div>

                                  <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2">
                                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                      What it measures
                                    </div>
                                    <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                                      {def.description}
                                    </p>
                                  </div>

                                  {evaluation && (
                                    <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-2">
                                      <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                                        Why this signal fired
                                      </div>
                                      <div className="mt-0.5 font-mono text-[11px] text-slate-200">
                                        {evaluation.ruleTrace}
                                      </div>
                                    </div>
                                  )}

                                  {snapshot && (
                                    <div className="overflow-hidden rounded-lg border border-slate-800/80 bg-slate-950/60">
                                      <table
                                        data-testid="macro-recent-readings-table"
                                        className="w-full text-left font-mono text-[11px]"
                                      >
                                        <thead className="border-b border-slate-800/80 bg-slate-900/70 text-[10px] text-slate-400">
                                          <tr>
                                            <th className="px-2.5 py-1 font-semibold">
                                              Recent Release
                                            </th>
                                            <th className="px-2.5 py-1 text-right font-semibold">
                                              Value
                                            </th>
                                            <th className="px-2.5 py-1 text-right font-semibold">
                                              Change
                                            </th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-800/60">
                                          {recentReadings.map((row) => (
                                            <tr key={row.date}>
                                              <td className="px-2.5 py-1 text-slate-300">
                                                {formatMacroPeriod(
                                                  row.date,
                                                  def.frequency
                                                )}
                                              </td>
                                              <td
                                                className={`px-2.5 py-1 text-right font-semibold ${getValueColorClass(
                                                  row.value,
                                                  def.deltaSemantic
                                                )}`}
                                              >
                                                {formatMacroValue(
                                                  row.value,
                                                  def.unit,
                                                  def.decimals
                                                )}
                                              </td>
                                              <td className="px-2.5 py-1 text-right text-slate-400">
                                                {row.change !== null
                                                  ? formatMacroDelta(
                                                      row.change,
                                                      def.unit,
                                                      def.decimals
                                                    )
                                                  : '—'}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  )}
                                </div>

                                {/* Right Column: Horizon Toggle + Compact 176px Chart */}
                                <div className="flex flex-col gap-2 lg:col-span-7">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono text-[11px] font-semibold text-slate-400">
                                      Historical Trend ({horizonPoints.length}{' '}
                                      obs)
                                    </span>
                                    <div className="flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
                                      {HORIZON_OPTIONS.map((h) => {
                                        const active = selectedHorizon === h;
                                        return (
                                          <button
                                            key={h}
                                            type="button"
                                            data-testid={`macro-horizon-btn-${h}`}
                                            aria-pressed={active}
                                            onClick={() =>
                                              macroStore
                                                .getState()
                                                .setSelectedHorizon(h)
                                            }
                                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                                              active
                                                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                                                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                                            }`}
                                          >
                                            {h}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  <MacroHistoryChart
                                    definition={def}
                                    points={horizonPoints}
                                    height={176}
                                  />
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
