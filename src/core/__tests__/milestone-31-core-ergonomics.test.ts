import { describe, expect, it } from 'vitest';
import {
  formatWorkspaceDocumentTitle,
  sortWatchlistTickers,
  InMemoryStorageRepository,
  createWatchlistStore,
  createAnnotationStore,
  createPreferencesStore,
  MAX_ANNOTATION_UNDO_STACK,
  type TickerQuote,
} from '../index';

const makeQuote = (ticker: string, price: number, changePercent: number): TickerQuote => ({
  ticker,
  price,
  change: (price * changePercent) / 100,
  changePercent,
  high: price + 2,
  low: price - 2,
  open: price - 1,
  previousClose: price - (price * changePercent) / 100,
  timestamp: 1700000000,
});

describe('Milestone 31: Headless Core Ergonomics (M31-02, M31-06, M31-07, M31-08)', () => {
  it('1. formatWorkspaceDocumentTitle formats chart, negative change, missing quote, macro, and news', () => {
    expect(
      formatWorkspaceDocumentTitle({
        activeViewMode: 'historical',
        activeTicker: 'aapl',
        quote: makeQuote('AAPL', 224.5, 1.45),
      })
    ).toBe('AAPL $224.50 (+1.45%) · MarketView');

    expect(
      formatWorkspaceDocumentTitle({
        activeViewMode: 'daily_1d',
        activeTicker: 'NVDA',
        quote: makeQuote('NVDA', 131.2, -2.35),
      })
    ).toBe('NVDA $131.20 (-2.35%) · MarketView');

    expect(
      formatWorkspaceDocumentTitle({
        activeViewMode: 'historical',
        activeTicker: 'MSFT',
      })
    ).toBe('MSFT · MarketView');

    expect(
      formatWorkspaceDocumentTitle({
        activeViewMode: 'macro',
        activeTicker: 'AAPL',
        quote: makeQuote('AAPL', 224.5, 1.45),
      })
    ).toBe('Macro · MarketView');

    expect(
      formatWorkspaceDocumentTitle({
        activeViewMode: 'news',
        activeTicker: 'AAPL',
      })
    ).toBe('News · MarketView');
  });

  it('2. sortWatchlistTickers handles custom, alpha_asc, and change_desc without mutating source', () => {
    const source = ['NVDA', 'AAPL', 'TSLA', 'MSFT', 'SPY'];
    const quotes: Record<string, TickerQuote | undefined> = {
      NVDA: makeQuote('NVDA', 130, 1.2),
      AAPL: makeQuote('AAPL', 224, 3.5),
      MSFT: makeQuote('MSFT', 415, -0.8),
      // TSLA and SPY intentionally unquoted
    };

    expect(sortWatchlistTickers(source, 'custom', quotes)).toEqual([
      'NVDA',
      'AAPL',
      'TSLA',
      'MSFT',
      'SPY',
    ]);

    expect(sortWatchlistTickers(source, 'alpha_asc', quotes)).toEqual([
      'AAPL',
      'MSFT',
      'NVDA',
      'SPY',
      'TSLA',
    ]);

    expect(sortWatchlistTickers(source, 'change_desc', quotes)).toEqual([
      'AAPL',
      'NVDA',
      'MSFT',
      'TSLA',
      'SPY',
    ]);

    // Source remains untouched
    expect(source).toEqual(['NVDA', 'AAPL', 'TSLA', 'MSFT', 'SPY']);
  });

  it('3. watchlistStore reorderTicker, insertTickerAt, and restoreWatchlist validate & persist', async () => {
    const repo = new InMemoryStorageRepository();
    const store = createWatchlistStore(repo, () => 1700000100);
    await store.getState().hydrate();

    const wl = store.getState().watchlists[0]!;
    const originalTickers = [...wl.tickers];

    await store.getState().reorderTicker(wl.id, 0, 2);
    const reordered = store.getState().watchlists.find((w) => w.id === wl.id)!;
    expect(reordered.tickers[2]).toBe(originalTickers[0]);

    // Remove and re-insert at exact index
    const removedTicker = reordered.tickers[1]!;
    await store.getState().removeTicker(wl.id, removedTicker);
    expect(
      store.getState().watchlists.find((w) => w.id === wl.id)!.tickers
    ).not.toContain(removedTicker);

    await store.getState().insertTickerAt(wl.id, removedTicker, 1);
    expect(
      store.getState().watchlists.find((w) => w.id === wl.id)!.tickers[1]
    ).toBe(removedTicker);

    // Delete and restore watchlist
    const secondWl = store.getState().watchlists[1]!;
    const deleted = await store.getState().deleteWatchlist(secondWl.id);
    expect(deleted).toBe(true);
    expect(
      store.getState().watchlists.some((w) => w.id === secondWl.id)
    ).toBe(false);

    await store.getState().restoreWatchlist(secondWl, 1);
    expect(store.getState().watchlists[1]?.id).toBe(secondWl.id);
    expect(store.getState().activeWatchlistId).toBe(secondWl.id);

    const persisted = await repo.getWatchlists();
    expect(persisted.some((w) => w.id === secondWl.id)).toBe(true);
  });

  it('4. annotationStore records add/update/delete, caps stack at 30, and undoLastAction reverses each', async () => {
    const repo = new InMemoryStorageRepository();
    let clock = 1700000000;
    const store = createAnnotationStore(repo, () => ++clock);
    await store.getState().hydrate();

    // Add -> Undo removes it and reports deletedId
    const added = await store.getState().addAnnotation({
      ticker: 'AAPL',
      type: 'sticker',
      anchors: [{ timestamp: 1700000000, price: 200 }],
      payload: { text: 'Initial note' },
    });
    expect(store.getState().annotations).toHaveLength(1);
    expect(store.getState().undoStack).toHaveLength(1);

    const undoAdd = await store.getState().undoLastAction();
    expect(undoAdd).toEqual({
      undoneKind: 'add',
      annotationId: added.id,
      deletedId: added.id,
      restoredId: null,
    });
    expect(store.getState().annotations).toHaveLength(0);

    // Add -> Update -> Undo update -> Delete -> Undo delete
    const ann = await store.getState().addAnnotation({
      ticker: 'AAPL',
      type: 'trendline',
      anchors: [
        { timestamp: 1700000000, price: 190 },
        { timestamp: 1700086400, price: 210 },
      ],
      payload: { color: '#38bdf8', lineWidth: 2 },
    });

    await store.getState().updateAnnotation(ann.id, {
      anchors: [
        { timestamp: 1700000000, price: 195 },
        { timestamp: 1700086400, price: 215 },
      ],
    });
    expect(store.getState().annotations[0]!.anchors[0]!.price).toBe(195);

    const undoUpdate = await store.getState().undoLastAction();
    expect(undoUpdate?.undoneKind).toBe('update');
    expect(store.getState().annotations[0]!.anchors[0]!.price).toBe(190);

    await store.getState().deleteAnnotation(ann.id);
    expect(store.getState().annotations).toHaveLength(0);

    const undoDelete = await store.getState().undoLastAction();
    expect(undoDelete).toEqual({
      undoneKind: 'delete',
      annotationId: ann.id,
      deletedId: null,
      restoredId: ann.id,
    });
    expect(store.getState().annotations).toHaveLength(1);
    expect(store.getState().annotations[0]!.id).toBe(ann.id);

    // Cap undoStack at MAX_ANNOTATION_UNDO_STACK (30)
    store.getState().clearUndoHistory();
    for (let i = 0; i < MAX_ANNOTATION_UNDO_STACK + 5; i += 1) {
      await store.getState().addAnnotation({
        ticker: 'NVDA',
        type: 'sticker',
        anchors: [{ timestamp: 1700000000 + i * 60, price: 100 + i }],
        payload: { text: `Note ${i}` },
      });
    }
    expect(store.getState().undoStack).toHaveLength(MAX_ANNOTATION_UNDO_STACK);
  });

  it('5. preferencesStore.clearTombstone removes target tombstone without touching others', async () => {
    const repo = new InMemoryStorageRepository();
    const store = createPreferencesStore(repo);
    await store.getState().hydrate();

    await store.getState().recordTombstone('ann-1', 1700000001);
    await store.getState().recordTombstone('wl-2', 1700000002);
    expect(store.getState().preferences.deletedIds).toEqual({
      'ann-1': 1700000001,
      'wl-2': 1700000002,
    });

    await store.getState().clearTombstone('ann-1');
    expect(store.getState().preferences.deletedIds).toEqual({
      'wl-2': 1700000002,
    });

    const persisted = await repo.getPreferences();
    expect(persisted?.deletedIds).toEqual({
      'wl-2': 1700000002,
    });
  });
});
