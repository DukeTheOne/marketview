import { createStore, type StoreApi } from 'zustand/vanilla';
import type { StorageRepository } from '../repositories/StorageRepository';
import { TickerSymbolSchema } from '../schemas/market';
import { WatchlistSchema, type Watchlist } from '../schemas/watchlist';

export interface WatchlistState {
  watchlists: Watchlist[];
  activeWatchlistId: string;
  isHydrated: boolean;

  hydrate: () => Promise<Watchlist[]>;
  selectWatchlist: (id: string) => void;
  createWatchlist: (name: string, initialTickers?: string[]) => Promise<Watchlist>;
  renameWatchlist: (id: string, newName: string) => Promise<void>;
  deleteWatchlist: (id: string) => Promise<boolean>;
  addTicker: (watchlistId: string, ticker: string) => Promise<void>;
  removeTicker: (watchlistId: string, ticker: string) => Promise<void>;
  reorderTicker: (
    watchlistId: string,
    fromIndex: number,
    toIndex: number
  ) => Promise<void>;
  insertTickerAt: (
    watchlistId: string,
    ticker: string,
    index: number
  ) => Promise<void>;
  restoreWatchlist: (
    watchlist: Watchlist,
    index?: number
  ) => Promise<void>;
}

export type WatchlistStore = StoreApi<WatchlistState>;

function createDefaultWatchlists(nowSec: number): Watchlist[] {
  return [
    WatchlistSchema.parse({
      id: 'wl-core-leaders',
      name: 'Core Tech & Index Leaders',
      tickers: ['AAPL', 'NVDA', 'MSFT', 'SPY', 'QQQ'],
      createdAt: nowSec,
      updatedAt: nowSec,
    }),
    WatchlistSchema.parse({
      id: 'wl-high-beta',
      name: 'High Beta Momentum',
      tickers: ['TSLA', 'META', 'AMD', 'AMZN', 'GOOGL'],
      createdAt: nowSec,
      updatedAt: nowSec,
    }),
  ];
}

/**
 * Headless Zustand store factory for multi-watchlist CRUD persisted through StorageRepository.
 */
export function createWatchlistStore(
  repository: StorageRepository,
  nowSecProvider: () => number = () => Math.floor(Date.now() / 1000)
): WatchlistStore {
  return createStore<WatchlistState>((set, get) => ({
    watchlists: [],
    activeWatchlistId: '',
    isHydrated: false,

    hydrate: async () => {
      const existing = await repository.getWatchlists();
      if (existing.length > 0) {
        const firstId = existing[0]?.id ?? '';
        const currentId = get().activeWatchlistId;
        const validActiveId = existing.some((w) => w.id === currentId)
          ? currentId
          : firstId;
        set({
          watchlists: existing,
          activeWatchlistId: validActiveId,
          isHydrated: true,
        });
        return existing;
      }

      const seeded = createDefaultWatchlists(nowSecProvider());
      set({
        watchlists: seeded,
        activeWatchlistId: seeded[0]?.id ?? '',
        isHydrated: true,
      });
      await repository.saveWatchlists(seeded);
      return seeded;
    },

    selectWatchlist: (id: string) => {
      const exists = get().watchlists.some((w) => w.id === id);
      if (exists) {
        set({ activeWatchlistId: id });
      }
    },

    createWatchlist: async (name: string, initialTickers: string[] = []) => {
      const nowSec = nowSecProvider();
      const id = `wl-${nowSec}-${Math.random().toString(36).slice(2, 7)}`;
      const newWatchlist = WatchlistSchema.parse({
        id,
        name,
        tickers: initialTickers.map((t) => TickerSymbolSchema.parse(t)),
        createdAt: nowSec,
        updatedAt: nowSec,
      });

      const next = [...get().watchlists, newWatchlist];
      set({
        watchlists: next,
        activeWatchlistId: newWatchlist.id,
      });
      await repository.saveWatchlists(next);
      return newWatchlist;
    },

    renameWatchlist: async (id: string, newName: string) => {
      const nowSec = nowSecProvider();
      const next = get().watchlists.map((w) =>
        w.id === id
          ? WatchlistSchema.parse({
              ...w,
              name: newName,
              updatedAt: nowSec,
            })
          : w
      );
      set({ watchlists: next });
      await repository.saveWatchlists(next);
    },

    deleteWatchlist: async (id: string): Promise<boolean> => {
      const current = get().watchlists;
      if (current.length <= 1) {
        // Keep at least one watchlist active
        return false;
      }
      const exists = current.some((w) => w.id === id);
      if (!exists) {
        return false;
      }
      const next = current.filter((w) => w.id !== id);
      const nextActiveId =
        get().activeWatchlistId === id ? (next[0]?.id ?? '') : get().activeWatchlistId;
      set({
        watchlists: next,
        activeWatchlistId: nextActiveId,
      });
      await repository.saveWatchlists(next);
      return true;
    },

    addTicker: async (watchlistId: string, rawTicker: string) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      const nowSec = nowSecProvider();
      const next = get().watchlists.map((w) => {
        if (w.id !== watchlistId) {
          return w;
        }
        if (w.tickers.includes(ticker)) {
          return w;
        }
        return WatchlistSchema.parse({
          ...w,
          tickers: [...w.tickers, ticker],
          updatedAt: nowSec,
        });
      });

      set({ watchlists: next });
      await repository.saveWatchlists(next);
    },

    removeTicker: async (watchlistId: string, rawTicker: string) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      const nowSec = nowSecProvider();
      const next = get().watchlists.map((w) => {
        if (w.id !== watchlistId) {
          return w;
        }
        return WatchlistSchema.parse({
          ...w,
          tickers: w.tickers.filter((t) => t !== ticker),
          updatedAt: nowSec,
        });
      });

      set({ watchlists: next });
      await repository.saveWatchlists(next);
    },

    reorderTicker: async (
      watchlistId: string,
      fromIndex: number,
      toIndex: number
    ) => {
      if (fromIndex === toIndex) {
        return;
      }
      const current = get().watchlists;
      const target = current.find((w) => w.id === watchlistId);
      if (!target) {
        return;
      }
      if (
        fromIndex < 0 ||
        fromIndex >= target.tickers.length ||
        toIndex < 0 ||
        toIndex >= target.tickers.length
      ) {
        return;
      }

      const nowSec = nowSecProvider();
      const nextTickers = [...target.tickers];
      const [moved] = nextTickers.splice(fromIndex, 1);
      if (moved === undefined) {
        return;
      }
      nextTickers.splice(toIndex, 0, moved);

      const next = current.map((w) =>
        w.id === watchlistId
          ? WatchlistSchema.parse({
              ...w,
              tickers: nextTickers,
              updatedAt: nowSec,
            })
          : w
      );

      set({ watchlists: next });
      await repository.saveWatchlists(next);
    },

    insertTickerAt: async (
      watchlistId: string,
      rawTicker: string,
      index: number
    ) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      const current = get().watchlists;
      const target = current.find((w) => w.id === watchlistId);
      if (!target || target.tickers.includes(ticker)) {
        return;
      }

      const nowSec = nowSecProvider();
      const insertIdx = Math.max(0, Math.min(index, target.tickers.length));
      const nextTickers = [...target.tickers];
      nextTickers.splice(insertIdx, 0, ticker);

      const next = current.map((w) =>
        w.id === watchlistId
          ? WatchlistSchema.parse({
              ...w,
              tickers: nextTickers,
              updatedAt: nowSec,
            })
          : w
      );

      set({ watchlists: next });
      await repository.saveWatchlists(next);
    },

    restoreWatchlist: async (rawWatchlist: Watchlist, index?: number) => {
      const restored = WatchlistSchema.parse({
        ...rawWatchlist,
        updatedAt: nowSecProvider(),
      });
      const current = get().watchlists;
      if (current.some((w) => w.id === restored.id)) {
        return;
      }

      const insertIdx =
        index === undefined
          ? current.length
          : Math.max(0, Math.min(index, current.length));
      const next = [...current];
      next.splice(insertIdx, 0, restored);

      set({
        watchlists: next,
        activeWatchlistId: restored.id,
      });
      await repository.saveWatchlists(next);
    },
  }));
}
