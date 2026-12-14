import { z } from 'zod';
import { TickerSymbolSchema, type TickerQuote } from './market';

/**
 * User-customizable watchlist containing an ordered set of normalized ticker symbols.
 */
export const WatchlistSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, 'Watchlist name is required').max(60),
  tickers: z.array(TickerSymbolSchema),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
});

export type Watchlist = z.infer<typeof WatchlistSchema>;

export const WatchlistSortModeSchema = z.enum([
  'custom',
  'change_desc',
  'alpha_asc',
]);
export type WatchlistSortMode = z.infer<typeof WatchlistSortModeSchema>;

/**
 * Returns a new ticker array ordered according to `sortMode` without mutating
 * the underlying persisted manual watchlist order.
 * For `change_desc`, tickers with missing quotes sort after quoted tickers,
 * preserving relative manual order as a deterministic tie-breaker.
 */
export function sortWatchlistTickers(
  tickers: readonly string[],
  sortMode: WatchlistSortMode,
  quotesByTicker: Record<string, TickerQuote | undefined>
): string[] {
  if (sortMode === 'custom') {
    return [...tickers];
  }
  if (sortMode === 'alpha_asc') {
    return [...tickers].sort((a, b) => a.localeCompare(b));
  }

  // 'change_desc'
  const indexMap = new Map<string, number>();
  tickers.forEach((t, idx) => indexMap.set(t, idx));

  return [...tickers].sort((a, b) => {
    const qa = quotesByTicker[a];
    const qb = quotesByTicker[b];
    const aHas = qa !== undefined && Number.isFinite(qa.changePercent);
    const bHas = qb !== undefined && Number.isFinite(qb.changePercent);
    if (aHas && !bHas) return -1;
    if (!aHas && bHas) return 1;
    if (aHas && bHas && qb!.changePercent !== qa!.changePercent) {
      return qb!.changePercent - qa!.changePercent;
    }
    return (indexMap.get(a) ?? 0) - (indexMap.get(b) ?? 0);
  });
}
