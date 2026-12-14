import {
  MousePointer,
  BookmarkCheck,
  StickyNote,
  TrendingUp,
  Percent,
  Eye,
  EyeOff,
  Undo2,
} from 'lucide-react';
import type { ChartAnnotationType } from '../../../core/schemas/annotation';

export interface ChartToolbarProps {
  activeTool: ChartAnnotationType | null;
  annotationCount: number;
  onSelectTool: (tool: ChartAnnotationType | null) => void;
  /**
   * Minimalist mode hides advanced/day-trading tools (Fibonacci & Trade Marker)
   * while keeping them available in the codebase for future re-activation or tests.
   */
  showAdvancedTools?: boolean;
  /**
   * When true, renders compact icon-only controls with muted resting opacity
   * that sharpen on hover or when a tool/hidden state is active.
   */
  compactMinimalist?: boolean;
  areAnnotationsHidden?: boolean;
  onToggleAnnotationsHidden?: () => void;
  canUndo?: boolean;
  onUndo?: () => void;
}

export function ChartToolbar({
  activeTool,
  annotationCount,
  onSelectTool,
  showAdvancedTools = false,
  compactMinimalist = false,
  areAnnotationsHidden = false,
  onToggleAnnotationsHidden,
  canUndo = false,
  onUndo,
}: ChartToolbarProps) {
  const containerOpacityClass = compactMinimalist
    ? activeTool !== null || areAnnotationsHidden
      ? 'opacity-100'
      : 'opacity-70 hover:opacity-100 focus-within:opacity-100'
    : 'opacity-100';

  const toolBtnBase = compactMinimalist
    ? 'flex h-7 w-7 items-center justify-center rounded-md text-xs font-medium transition'
    : 'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition';

  return (
    <div
      data-testid="chart-toolbar"
      className={`pointer-events-auto absolute top-3 right-28 z-20 flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-1 backdrop-blur-md shadow-xl transition-opacity ${containerOpacityClass}`}
    >
      <button
        type="button"
        title="Pointer (Select / Drag / Pan Chart)"
        aria-label="Pointer tool"
        onClick={() => onSelectTool(null)}
        className={`${toolBtnBase} ${
          activeTool === null
            ? 'bg-slate-800 text-emerald-400 shadow-sm ring-1 ring-emerald-500/30'
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <MousePointer className="h-3.5 w-3.5" />
        {!compactMinimalist && <span>Pointer</span>}
      </button>

      <button
        type="button"
        title="Sticker Note (s) — Click chart candle to pin note"
        aria-label="Sticker note tool (s)"
        onClick={() => onSelectTool(activeTool === 'sticker' ? null : 'sticker')}
        className={`${toolBtnBase} ${
          activeTool === 'sticker'
            ? 'bg-amber-500 text-slate-950 shadow-sm font-semibold'
            : 'text-slate-400 hover:text-amber-300'
        }`}
      >
        <StickyNote className="h-3.5 w-3.5" />
        {!compactMinimalist && <span>Sticker</span>}
      </button>

      <button
        type="button"
        title="Trendline (t) — Click twice on candles to draw interactive line"
        aria-label="Trendline tool (t)"
        onClick={() => onSelectTool(activeTool === 'trendline' ? null : 'trendline')}
        className={`${toolBtnBase} ${
          activeTool === 'trendline'
            ? 'bg-sky-500 text-slate-950 shadow-sm font-semibold'
            : 'text-slate-400 hover:text-sky-300'
        }`}
      >
        <TrendingUp className="h-3.5 w-3.5" />
        {!compactMinimalist && <span>Trendline</span>}
      </button>

      {showAdvancedTools && (
        <>
          <button
            type="button"
            title="Fibonacci Retracement (Click twice to calculate Fibonacci retracement levels)"
            onClick={() => onSelectTool(activeTool === 'fibonacci' ? null : 'fibonacci')}
            className={`${toolBtnBase} ${
              activeTool === 'fibonacci'
                ? 'bg-purple-500 text-slate-950 shadow-sm font-semibold'
                : 'text-slate-400 hover:text-purple-300'
            }`}
          >
            <Percent className="h-3.5 w-3.5" />
            {!compactMinimalist && <span>Fib</span>}
          </button>

          <button
            type="button"
            title="Trade Marker (Click candle to place Buy/Sell execution marker)"
            onClick={() => onSelectTool(activeTool === 'trade_marker' ? null : 'trade_marker')}
            className={`${toolBtnBase} ${
              activeTool === 'trade_marker'
                ? 'bg-emerald-500 text-slate-950 shadow-sm font-semibold'
                : 'text-slate-400 hover:text-emerald-300'
            }`}
          >
            <BookmarkCheck className="h-3.5 w-3.5" />
            {!compactMinimalist && <span>Trade Marker</span>}
          </button>
        </>
      )}

      {onToggleAnnotationsHidden && (
        <button
          type="button"
          data-testid="toggle-annotations-visibility-btn"
          aria-pressed={Boolean(areAnnotationsHidden)}
          aria-label={
            areAnnotationsHidden ? 'Show chart drawings (h)' : 'Hide chart drawings (h)'
          }
          title={areAnnotationsHidden ? 'Show chart drawings (h)' : 'Hide chart drawings (h)'}
          onClick={onToggleAnnotationsHidden}
          className={`flex h-7 w-7 items-center justify-center rounded-md text-xs font-medium transition ${
            areAnnotationsHidden
              ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
              : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
          }`}
        >
          {areAnnotationsHidden ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
        </button>
      )}

      {onUndo && canUndo && (
        <button
          type="button"
          data-testid="annotation-undo-btn"
          aria-label="Undo last drawing change"
          title="Undo last drawing change (Ctrl/⌘+Z)"
          onClick={onUndo}
          className="flex h-7 w-7 items-center justify-center rounded-md text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-emerald-300"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
      )}

      {annotationCount > 0 && (
        <div className="ml-0.5 flex items-center border-l border-slate-800 pl-1.5 pr-1">
          <span
            data-testid="chart-toolbar-count"
            className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
          >
            {compactMinimalist
              ? annotationCount
              : `${annotationCount} ${annotationCount === 1 ? 'item' : 'items'}`}
          </span>
        </div>
      )}
    </div>
  );
}
