import { useState } from 'react';
import {
  formatCompactVolume,
  getActiveChartStyle,
  type ChartIndicatorsSummary,
  type IndicatorId,
} from '../../core/indicators/technicalIndicators';

export interface IndicatorToolbarProps {
  activeIndicators: IndicatorId[];
  onToggleIndicator: (id: IndicatorId) => void;
  summary: ChartIndicatorsSummary;
  /**
   * When true (minimalist mode in App.tsx), only CANDLE/PRICE, VOL, and currently active
   * secondary overlays are shown by default, with inactive overlays tucked behind a "+ Overlays" toggle.
   * Defaults to false so existing standalone unit tests render all buttons by default.
   */
  collapsibleSecondary?: boolean;
  /**
   * When true (when chart watermark is hidden), positions toolbar at top-3 left-3 instead of top-14 left-4.
   */
  compactTopPosition?: boolean;
}

interface OverlayToggleConfig {
  id: IndicatorId;
  label: string;
  dotClass: string;
  activeClass: string;
  formatValue: (summary: ChartIndicatorsSummary) => string | null;
}

const OVERLAY_TOGGLES: OverlayToggleConfig[] = [
  {
    id: 'VOLUME',
    label: 'VOL',
    dotClass: 'bg-emerald-400',
    activeClass: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200',
    formatValue: (s) => formatCompactVolume(s.latestVolume),
  },
  {
    id: 'SMA_20',
    label: 'SMA 20',
    dotClass: 'bg-sky-400',
    activeClass: 'border-sky-500/50 bg-sky-500/15 text-sky-200',
    formatValue: (s) => (s.sma20 !== null ? s.sma20.toFixed(2) : null),
  },
  {
    id: 'EMA_50',
    label: 'EMA 50',
    dotClass: 'bg-amber-400',
    activeClass: 'border-amber-500/50 bg-amber-500/15 text-amber-200',
    formatValue: (s) => (s.ema50 !== null ? s.ema50.toFixed(2) : null),
  },
  {
    id: 'BB_20',
    label: 'BB 20',
    dotClass: 'bg-indigo-400',
    activeClass: 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200',
    formatValue: (s) =>
      s.bb20 !== null
        ? `${s.bb20.lower.toFixed(2)}–${s.bb20.upper.toFixed(2)}`
        : null,
  },
  {
    id: 'VWAP',
    label: 'VWAP',
    dotClass: 'bg-purple-400',
    activeClass: 'border-purple-500/50 bg-purple-500/15 text-purple-200',
    formatValue: (s) => (s.vwap !== null ? s.vwap.toFixed(2) : null),
  },
];

export function IndicatorToolbar({
  activeIndicators,
  onToggleIndicator,
  summary,
  collapsibleSecondary = false,
  compactTopPosition = false,
}: IndicatorToolbarProps) {
  const [isSecondaryExpanded, setIsSecondaryExpanded] = useState(false);
  const activeStyle = getActiveChartStyle(activeIndicators);
  const isCandles = activeStyle === 'CANDLES';
  const priceReadout =
    summary.latestPrice !== undefined && summary.latestPrice !== null
      ? summary.latestPrice.toFixed(2)
      : null;

  const rsi = summary.rsi14;
  const isOverbought = rsi !== null && rsi >= 70;
  const isOversold = rsi !== null && rsi <= 30;

  const rsiBadgeClass = isOverbought
    ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
    : isOversold
      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
      : 'border-slate-800 bg-slate-900/80 text-slate-300';

  const visibleOverlays = OVERLAY_TOGGLES.filter((item) => {
    if (item.id === 'VOLUME') return true;
    if (!collapsibleSecondary || isSecondaryExpanded) return true;
    return activeIndicators.includes(item.id);
  });

  const showRsiBadge = !collapsibleSecondary || isSecondaryExpanded;

  return (
    <div
      data-testid="indicator-toolbar"
      className={`pointer-events-auto absolute ${
        compactTopPosition ? 'top-3 left-3' : 'top-14 left-4'
      } z-10 flex flex-wrap items-center gap-1.5`}
    >
      {/* Primary Chart Style Toggle: CANDLE / PRICE */}
      <button
        type="button"
        data-testid="indicator-toggle-CANDLES"
        data-chart-style={activeStyle}
        aria-pressed={true}
        onClick={() => onToggleIndicator('CANDLES')}
        className={`flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors backdrop-blur-sm ${
          isCandles
            ? 'border-teal-500/50 bg-teal-500/15 text-teal-200'
            : 'border-blue-500/50 bg-blue-500/15 text-blue-200'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            isCandles ? 'bg-teal-400' : 'bg-blue-400'
          }`}
        />
        <span className="flex items-center gap-1 font-semibold">
          <span
            className={
              isCandles
                ? 'text-teal-200 font-bold'
                : 'text-slate-500 font-normal'
            }
          >
            CANDLE
          </span>
          <span className="text-slate-600">/</span>
          <span
            className={
              !isCandles
                ? 'text-blue-200 font-bold'
                : 'text-slate-500 font-normal'
            }
          >
            PRICE
          </span>
        </span>
        {priceReadout !== null && (
          <span className="text-[10px] opacity-90">{priceReadout}</span>
        )}
      </button>

      {visibleOverlays.map((item) => {
        const isActive = activeIndicators.includes(item.id);
        const readout = item.formatValue(summary);

        return (
          <button
            key={item.id}
            type="button"
            data-testid={`indicator-toggle-${item.id}`}
            aria-pressed={isActive}
            onClick={() => onToggleIndicator(item.id)}
            className={`flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] transition-colors backdrop-blur-sm ${
              isActive
                ? item.activeClass
                : 'border-slate-800/80 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isActive ? item.dotClass : 'bg-slate-600'
              }`}
            />
            <span className="font-semibold">{item.label}</span>
            {isActive && readout !== null && (
              <span className="text-[10px] opacity-90">{readout}</span>
            )}
          </button>
        );
      })}

      {/* Live RSI(14) Readout Badge */}
      {showRsiBadge && (
        <div
          data-testid="indicator-rsi-badge"
          className={`flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] backdrop-blur-sm ${rsiBadgeClass}`}
        >
          <span className="font-semibold">RSI(14)</span>
          <span>{rsi !== null ? rsi.toFixed(2) : '—'}</span>
          {isOverbought && (
            <span className="rounded bg-rose-500/20 px-1 py-0.2 text-[9px] font-bold uppercase text-rose-300">
              OB
            </span>
          )}
          {isOversold && (
            <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-bold uppercase text-emerald-300">
              OS
            </span>
          )}
        </div>
      )}

      {/* Collapsible Disclosure Pill */}
      {collapsibleSecondary && (
        <button
          type="button"
          data-testid="indicator-more-toggle"
          aria-expanded={isSecondaryExpanded}
          onClick={() => setIsSecondaryExpanded((prev) => !prev)}
          className="flex items-center gap-1 rounded border border-slate-800/80 bg-slate-900/70 px-2 py-1 font-mono text-[11px] text-slate-400 transition-colors backdrop-blur-sm hover:border-slate-700 hover:text-slate-200"
        >
          <span>{isSecondaryExpanded ? 'Hide Overlays' : '+ Overlays'}</span>
        </button>
      )}
    </div>
  );
}
