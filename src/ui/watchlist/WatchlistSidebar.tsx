import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUpDown,
  Check,
  FolderPlus,
  GripVertical,
  ListFilter,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { TickerQuote, TickerSearchResult } from '../../core/schemas/market';
import {
  sortWatchlistTickers,
  type Watchlist,
  type WatchlistSortMode,
} from '../../core/schemas/watchlist';

export interface WatchlistSidebarProps {
  watchlists: Watchlist[];
  activeWatchlistId: string;
  activeTicker: string;
  quotesByTicker: Record<string, TickerQuote>;
  onSelectWatchlist: (id: string) => void;
  onCreateWatchlist: (name: string) => Promise<void>;
  onRenameWatchlist: (id: string, newName: string) => Promise<void>;
  onDeleteWatchlist: (id: string) => Promise<void>;
  onAddTicker: (watchlistId: string, ticker: string) => Promise<void>;
  onRemoveTicker: (watchlistId: string, ticker: string) => Promise<void>;
  onSelectTicker: (ticker: string) => void;
  searchResults?: TickerSearchResult[];
  onSearchTickers?: (query: string) => Promise<TickerSearchResult[]>;
  isCollapsed?: boolean;
  annotationsCountByTicker?: Record<string, number>;
  /**
   * Enables responsive slide-over drawer behavior below lg (< 1024px),
   * matching StockDetailSplitPanel. Defaults to false for legacy tests.
   */
  responsiveOverlay?: boolean;
  /**
   * Independent narrow-viewport (< 1024px) drawer visibility.
   * Never mutates desktop persisted `isCollapsed`.
   */
  isMobileOverlayOpen?: boolean;
  /**
   * Invoked on backdrop click, close button click, ticker selection, or
   * ticker add while the narrow-viewport slide-over drawer is open.
   */
  onCloseMobileOverlay?: () => void;
  sortMode?: WatchlistSortMode;
  onChangeSortMode?: (mode: WatchlistSortMode) => void;
  onReorderTicker?: (
    watchlistId: string,
    fromIndex: number,
    toIndex: number
  ) => Promise<void>;
}

export function computeReorderTargetIndex(
  fromIndex: number,
  targetIndex: number,
  position: 'before' | 'after'
): number {
  const slotIndex = position === 'before' ? targetIndex : targetIndex + 1;
  if (slotIndex === fromIndex || slotIndex === fromIndex + 1) {
    return fromIndex;
  }
  return fromIndex < slotIndex ? slotIndex - 1 : slotIndex;
}

export function WatchlistSidebar({
  watchlists,
  activeWatchlistId,
  activeTicker,
  quotesByTicker,
  onSelectWatchlist,
  onCreateWatchlist,
  onRenameWatchlist,
  onDeleteWatchlist,
  onAddTicker,
  onRemoveTicker,
  onSelectTicker,
  searchResults,
  onSearchTickers,
  isCollapsed = false,
  annotationsCountByTicker,
  responsiveOverlay = false,
  isMobileOverlayOpen = false,
  onCloseMobileOverlay,
  sortMode,
  onChangeSortMode,
  onReorderTicker,
}: WatchlistSidebarProps) {
  const [tickerInput, setTickerInput] = useState('');
  const [internalSearchResults, setInternalSearchResults] = useState<
    TickerSearchResult[]
  >([]);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchFormRef = useRef<HTMLFormElement | null>(null);
  const searchReqIdRef = useRef(0);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isCreatingList, setIsCreatingList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [isRenamingList, setIsRenamingList] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localSortMode, setLocalSortMode] = useState<WatchlistSortMode>('custom');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{
    index: number;
    position: 'before' | 'after';
  } | null>(null);

  const effectiveSortMode = sortMode ?? localSortMode;
  const setEffectiveSortMode = (next: WatchlistSortMode) => {
    if (onChangeSortMode) {
      onChangeSortMode(next);
    } else {
      setLocalSortMode(next);
    }
  };

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isDropdownOpen || typeof document === 'undefined') {
      return;
    }
    const handleOutsideMouseDown = (e: MouseEvent) => {
      if (
        searchFormRef.current &&
        !searchFormRef.current.contains(e.target as Node)
      ) {
        setIsDropdownOpen(false);
        setHighlightedIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideMouseDown);
    };
  }, [isDropdownOpen]);

  const activeWatchlist =
    watchlists.find((w) => w.id === activeWatchlistId) ?? watchlists[0];
  const displayedTickers = sortWatchlistTickers(
    activeWatchlist?.tickers ?? [],
    effectiveSortMode,
    quotesByTicker
  );
  const canDragReorder =
    effectiveSortMode === 'custom' &&
    Boolean(onReorderTicker) &&
    Boolean(activeWatchlist);

  const handleCycleSortMode = () => {
    const nextMode: WatchlistSortMode =
      effectiveSortMode === 'custom'
        ? 'change_desc'
        : effectiveSortMode === 'change_desc'
          ? 'alpha_asc'
          : 'custom';
    setEffectiveSortMode(nextMode);
  };

  const sortButtonTitle =
    effectiveSortMode === 'custom'
      ? 'Order: Custom (drag to reorder)'
      : effectiveSortMode === 'change_desc'
        ? 'Sorted by % Change'
        : 'Sorted A–Z';

  const sortButtonLabel =
    effectiveSortMode === 'custom'
      ? ''
      : effectiveSortMode === 'change_desc'
        ? '% Chg'
        : 'A–Z';

  const handleTickerInputChange = (rawVal: string) => {
    const val = rawVal.toUpperCase();
    setTickerInput(val);
    setHighlightedIndex(-1);

    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }

    const trimmed = val.trim();
    if (trimmed.length < 1) {
      searchReqIdRef.current += 1;
      setInternalSearchResults([]);
      setIsDropdownOpen(false);
      return;
    }

    setIsDropdownOpen(true);
    if (onSearchTickers) {
      const reqId = ++searchReqIdRef.current;
      searchDebounceRef.current = setTimeout(() => {
        void onSearchTickers(trimmed)
          .then((results) => {
            if (reqId === searchReqIdRef.current) {
              setInternalSearchResults(results);
            }
          })
          .catch(() => {
            if (reqId === searchReqIdRef.current) {
              setInternalSearchResults([]);
            }
          });
      }, 220);
    }
  };

  const handleSelectSearchResult = async (item: TickerSearchResult) => {
    if (!activeWatchlist) {
      return;
    }
    const isAlreadyInWatchlist = activeWatchlist.tickers.includes(item.ticker);
    searchReqIdRef.current += 1;
    setIsDropdownOpen(false);
    setHighlightedIndex(-1);
    setInternalSearchResults([]);
    setTickerInput('');
    setErrorMsg(null);

    if (isAlreadyInWatchlist) {
      onSelectTicker(item.ticker);
      if (isMobileOverlayOpen) {
        onCloseMobileOverlay?.();
      }
      return;
    }

    try {
      await onAddTicker(activeWatchlist.id, item.ticker);
      if (isMobileOverlayOpen) {
        onCloseMobileOverlay?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid ticker symbol');
    }
  };

  const handleAddTickerSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWatchlist || !tickerInput.trim()) {
      return;
    }
    searchReqIdRef.current += 1;
    setIsDropdownOpen(false);
    setInternalSearchResults([]);
    setErrorMsg(null);
    try {
      await onAddTicker(activeWatchlist.id, tickerInput.trim());
      setTickerInput('');
      if (isMobileOverlayOpen) {
        onCloseMobileOverlay?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid ticker symbol');
    }
  };

  const handleCreateWatchlistSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newListName.trim()) {
      return;
    }
    setErrorMsg(null);
    try {
      await onCreateWatchlist(newListName.trim());
      setNewListName('');
      setIsCreatingList(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid watchlist name');
    }
  };

  const handleRenameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWatchlist || !renameValue.trim()) {
      return;
    }
    setErrorMsg(null);
    try {
      await onRenameWatchlist(activeWatchlist.id, renameValue.trim());
      setIsRenamingList(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to rename');
    }
  };

  const effectiveSearchResults =
    internalSearchResults.length > 0
      ? internalSearchResults
      : (searchResults ?? []);
  const showAutocompleteDropdown =
    isDropdownOpen &&
    tickerInput.trim().length >= 1 &&
    effectiveSearchResults.length > 0;

  if (!responsiveOverlay && isCollapsed) {
    return null;
  }

  if (responsiveOverlay && isCollapsed && !isMobileOverlayOpen) {
    return null;
  }

  const mobileLayoutClass = isMobileOverlayOpen
    ? 'fixed inset-y-14 left-0 z-40 flex w-64 max-w-[85vw] flex-col border-r border-slate-800 bg-slate-900 shadow-2xl'
    : 'hidden';
  const desktopLayoutClass = !isCollapsed
    ? 'lg:static lg:inset-auto lg:z-auto lg:flex lg:h-full lg:w-56 lg:max-w-none lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-800 lg:bg-slate-900/70 lg:shadow-none'
    : 'lg:hidden';

  const asideContent = (
    <aside
      data-testid={responsiveOverlay ? 'watchlist-sidebar' : undefined}
      className={
        responsiveOverlay
          ? `${mobileLayoutClass} ${desktopLayoutClass}`
          : 'flex h-full w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70'
      }
    >
      {/* Watchlist Selector Header */}
      <div className="border-b border-slate-800 p-2.5">
        <div className={`${watchlists.length > 1 ? 'mb-2' : ''} flex items-center justify-between`}>
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <ListFilter className="h-3.5 w-3.5 text-emerald-400" />
            <span data-testid={watchlists.length <= 1 ? 'watchlist-inline-title' : undefined}>
              {watchlists.length > 1
                ? `Watchlists (${watchlists.length})`
                : activeWatchlist
                  ? `${activeWatchlist.name} (${activeWatchlist.tickers.length})`
                  : 'Watchlist'}
            </span>
          </div>

          <div className="flex items-center gap-1">
            {activeWatchlist && (
              <button
                type="button"
                data-testid="watchlist-sort-btn"
                data-sort-mode={effectiveSortMode}
                title={sortButtonTitle}
                onClick={handleCycleSortMode}
                className={`flex items-center gap-1 rounded px-1 py-1 text-[10px] font-medium transition ${
                  effectiveSortMode !== 'custom'
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                <ArrowUpDown className="h-3 w-3" />
                {sortButtonLabel && <span>{sortButtonLabel}</span>}
              </button>
            )}
            {activeWatchlist && (
              <button
                type="button"
                title="Rename active watchlist"
                onClick={() => {
                  setRenameValue(activeWatchlist.name);
                  setIsRenamingList((prev) => !prev);
                  setIsCreatingList(false);
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              title="Create new watchlist"
              onClick={() => {
                setIsCreatingList((prev) => !prev);
                setIsRenamingList(false);
              }}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-400"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
            {watchlists.length > 1 && activeWatchlist && (
              <button
                type="button"
                title="Delete active watchlist"
                onClick={() => void onDeleteWatchlist(activeWatchlist.id)}
                className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
            {responsiveOverlay && (
              <button
                type="button"
                data-testid="watchlist-mobile-close-btn"
                aria-label="Close watchlist"
                title="Close watchlist"
                onClick={() => onCloseMobileOverlay?.()}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 lg:hidden"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Watchlist Dropdown */}
        {watchlists.length > 1 && (
          <select
            data-testid="watchlist-select"
            aria-label="Select Watchlist"
            value={activeWatchlist?.id ?? ''}
            onChange={(e) => onSelectWatchlist(e.target.value)}
            className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-100 focus:border-emerald-500 focus:outline-none"
          >
            {watchlists.map((wl) => (
              <option key={wl.id} value={wl.id}>
                {wl.name} ({wl.tickers.length})
              </option>
            ))}
          </select>
        )}

        {/* Inline Create Watchlist Form */}
        {isCreatingList && (
          <form onSubmit={handleCreateWatchlistSubmit} className="mt-2 flex gap-1.5">
            <input
              type="text"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              placeholder="New watchlist name..."
              className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save
            </button>
          </form>
        )}

        {/* Inline Rename Watchlist Form */}
        {isRenamingList && (
          <form onSubmit={handleRenameSubmit} className="mt-2 flex gap-1.5">
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="Rename watchlist..."
              className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Update
            </button>
          </form>
        )}
      </div>

      {/* Add Ticker Input */}
      <form
        ref={searchFormRef}
        onSubmit={handleAddTickerSubmit}
        className="relative border-b border-slate-800 p-2.5"
      >
        <div className="flex gap-1.5">
          <input
            type="text"
            data-shortcut-search="true"
            value={tickerInput}
            onChange={(e) => handleTickerInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setIsDropdownOpen(false);
                setHighlightedIndex(-1);
                return;
              }
              if (e.key === 'ArrowDown' && showAutocompleteDropdown) {
                e.preventDefault();
                setHighlightedIndex(
                  (prev) => (prev + 1) % effectiveSearchResults.length
                );
                return;
              }
              if (e.key === 'ArrowUp' && showAutocompleteDropdown) {
                e.preventDefault();
                setHighlightedIndex((prev) =>
                  prev <= 0 ? effectiveSearchResults.length - 1 : prev - 1
                );
                return;
              }
              if (
                e.key === 'Enter' &&
                showAutocompleteDropdown &&
                highlightedIndex >= 0
              ) {
                const selected = effectiveSearchResults[highlightedIndex];
                if (selected) {
                  e.preventDefault();
                  void handleSelectSearchResult(selected);
                }
              }
            }}
            placeholder="Add ticker (e.g. NVDA, NFLX)..."
            className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Add ticker"
            title="Add ticker"
            className="flex shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 px-2 py-1.5 text-emerald-400 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500 hover:text-slate-950"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Live Ticker Search Autocomplete Dropdown */}
        {showAutocompleteDropdown && (
          <div
            data-testid="ticker-search-dropdown"
            className="absolute left-2.5 top-full z-30 mt-1 max-h-60 w-64 sm:w-72 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 shadow-xl"
          >
            {effectiveSearchResults.map((item, idx) => {
              const isAlreadyInWatchlist =
                activeWatchlist?.tickers.includes(item.ticker) ?? false;
              const isHighlighted = idx === highlightedIndex;

              return (
                <button
                  key={item.ticker}
                  type="button"
                  data-testid={`ticker-search-option-${item.ticker}`}
                  aria-selected={isHighlighted}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => void handleSelectSearchResult(item)}
                  className={`flex w-full items-center justify-between gap-2 border-b border-slate-800/70 px-2.5 py-2 text-left transition last:border-b-0 ${
                    isHighlighted ? 'bg-slate-800' : 'hover:bg-slate-800'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-xs font-bold text-emerald-400 ring-1 ring-emerald-500/30">
                      {item.ticker}
                    </span>
                    <span className="truncate text-xs text-slate-200">
                      {item.name}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {item.exchange && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        {item.exchange}
                      </span>
                    )}
                    {isAlreadyInWatchlist && (
                      <span className="flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                        <Check className="h-3 w-3" />
                        <span>In list</span>
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {errorMsg && (
          <p className="mt-1.5 text-[11px] text-rose-400">{errorMsg}</p>
        )}
      </form>

      {/* Ticker Rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {displayedTickers.map((ticker, idx) => {
          const quote = quotesByTicker[ticker];
          const isSelected = ticker === activeTicker;
          const isPositive = (quote?.change ?? 0) >= 0;
          const effectiveDropPos =
            canDragReorder &&
            dragOverTarget &&
            dragOverTarget.index === idx
              ? dragOverTarget.position
              : null;
          const isEffectiveMove =
            effectiveDropPos !== null &&
            draggedIndex !== null &&
            computeReorderTargetIndex(draggedIndex, idx, effectiveDropPos) !==
              draggedIndex;
          const dropBorderClass = !isEffectiveMove
            ? ''
            : effectiveDropPos === 'before'
              ? 'border-t-2 border-t-emerald-400'
              : 'border-b-2 border-b-emerald-400';

          return (
            <div
              key={ticker}
              draggable={canDragReorder}
              onDragStart={(e) => {
                if (!canDragReorder) return;
                setDraggedIndex(idx);
                if (e.dataTransfer) {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(idx));
                }
              }}
              onDragOver={(e) => {
                if (!canDragReorder) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect?.();
                const nextPos: 'before' | 'after' =
                  rect && rect.height > 0 && e.clientY > 0
                    ? e.clientY < rect.top + rect.height / 2
                      ? 'before'
                      : 'after'
                    : draggedIndex !== null && draggedIndex < idx
                      ? 'after'
                      : 'before';
                if (
                  dragOverTarget?.index !== idx ||
                  dragOverTarget?.position !== nextPos
                ) {
                  setDragOverTarget({ index: idx, position: nextPos });
                }
              }}
              onDragLeave={() => {
                if (dragOverTarget?.index === idx) {
                  setDragOverTarget(null);
                }
              }}
              onDrop={(e) => {
                if (!canDragReorder || !activeWatchlist || !onReorderTicker) {
                  return;
                }
                e.preventDefault();
                const fallbackIdx = Number.parseInt(
                  e.dataTransfer?.getData('text/plain') ?? '',
                  10
                );
                const fromIdx =
                  draggedIndex !== null
                    ? draggedIndex
                    : Number.isNaN(fallbackIdx)
                      ? -1
                      : fallbackIdx;
                const rect = e.currentTarget.getBoundingClientRect?.();
                const dropPos: 'before' | 'after' =
                  rect && rect.height > 0 && e.clientY > 0
                    ? e.clientY < rect.top + rect.height / 2
                      ? 'before'
                      : 'after'
                    : dragOverTarget?.index === idx
                      ? dragOverTarget.position
                      : fromIdx >= 0 && fromIdx < idx
                        ? 'after'
                        : 'before';
                const toIdx =
                  fromIdx >= 0
                    ? computeReorderTargetIndex(fromIdx, idx, dropPos)
                    : -1;
                if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
                  void onReorderTicker(activeWatchlist.id, fromIdx, toIdx);
                }
                setDraggedIndex(null);
                setDragOverTarget(null);
              }}
              onDragEnd={() => {
                setDraggedIndex(null);
                setDragOverTarget(null);
              }}
              onClick={() => {
                onSelectTicker(ticker);
                if (isMobileOverlayOpen) {
                  onCloseMobileOverlay?.();
                }
              }}
              className={`group flex cursor-pointer items-center justify-between gap-1.5 px-2.5 py-2 transition ${
                isSelected
                  ? 'bg-emerald-500/10 border-l-2 border-l-emerald-400'
                  : 'hover:bg-slate-800/50'
              } ${draggedIndex === idx ? 'opacity-50' : ''} ${dropBorderClass}`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {canDragReorder && (
                    <GripVertical
                      aria-hidden="true"
                      className="hidden h-3 w-3 shrink-0 cursor-grab text-slate-600 opacity-0 transition group-hover:opacity-100 lg:inline-flex"
                    />
                  )}
                  <span className="font-mono text-sm font-bold text-slate-100">
                    {ticker}
                  </span>
                  {isSelected && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  )}
                  {annotationsCountByTicker &&
                    (annotationsCountByTicker[ticker] ?? 0) > 0 && (
                      <span
                        title={`${annotationsCountByTicker[ticker]} chart drawing${
                          annotationsCountByTicker[ticker] === 1 ? '' : 's'
                        } on ${ticker}`}
                        className="flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-400 ring-1 ring-sky-500/30"
                      >
                        <Pencil className="h-2.5 w-2.5" />
                        <span>{annotationsCountByTicker[ticker]}</span>
                      </span>
                    )}
                </div>
                {!quote && (
                  <span className="font-mono text-[11px] text-slate-500">
                    Loading...
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {quote && (
                  <div className="text-right">
                    <div className="font-mono text-xs font-semibold text-slate-100">
                      ${quote.price.toFixed(2)}
                    </div>
                    <div
                      className={`font-mono text-[11px] font-medium ${
                        isPositive ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {isPositive ? '+' : ''}
                      {quote.changePercent.toFixed(2)}%
                    </div>
                  </div>
                )}

                {activeWatchlist && (
                  <button
                    type="button"
                    title={`Remove ${ticker}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onRemoveTicker(activeWatchlist.id, ticker);
                    }}
                    className="opacity-70 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 transition"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {activeWatchlist?.tickers.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500">
            No tickers in this watchlist yet. Add a symbol above to stream its
            OHLCV chart.
          </div>
        )}
      </div>
    </aside>
  );

  if (!responsiveOverlay) {
    return asideContent;
  }

  return (
    <>
      {isMobileOverlayOpen && (
        <div
          data-testid="watchlist-sidebar-backdrop"
          aria-hidden="true"
          onClick={() => onCloseMobileOverlay?.()}
          className="fixed inset-x-0 bottom-0 top-14 z-30 bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
        />
      )}
      {asideContent}
    </>
  );
}
