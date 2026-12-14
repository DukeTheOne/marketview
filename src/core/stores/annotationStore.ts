import { createStore, type StoreApi } from 'zustand/vanilla';
import type { StorageRepository } from '../repositories/StorageRepository';
import {
  ChartAnnotationSchema,
  type ChartAnnotation,
  type ChartAnnotationType,
  type LogicalAnchor,
} from '../schemas/annotation';
import { TickerSymbolSchema } from '../schemas/market';

export const MAX_ANNOTATION_UNDO_STACK = 30;

export type AnnotationUndoEntry =
  | { kind: 'add'; annotation: ChartAnnotation }
  | { kind: 'update'; previous: ChartAnnotation }
  | { kind: 'delete'; previous: ChartAnnotation; index: number };

export interface AnnotationUndoResult {
  undoneKind: AnnotationUndoEntry['kind'];
  annotationId: string;
  /** Non-null when undoing an 'add' deleted an annotation (caller may record tombstone). */
  deletedId: string | null;
  /** Non-null when undoing a 'delete' restored an annotation (caller should clear tombstone). */
  restoredId: string | null;
}

export interface AnnotationState {
  annotations: ChartAnnotation[];
  activeTool: ChartAnnotationType | null;
  selectedAnnotationId: string | null;
  isHydrated: boolean;
  undoStack: AnnotationUndoEntry[];

  hydrate: (ticker?: string) => Promise<ChartAnnotation[]>;
  setActiveTool: (tool: ChartAnnotationType | null) => void;
  selectAnnotation: (id: string | null) => void;
  addAnnotation: (input: {
    ticker: string;
    type: ChartAnnotationType;
    anchors: LogicalAnchor[];
    payload: Record<string, unknown>;
  }) => Promise<ChartAnnotation>;
  updateAnnotation: (
    id: string,
    updates: {
      anchors?: LogicalAnchor[];
      payload?: Record<string, unknown>;
    }
  ) => Promise<void>;
  deleteAnnotation: (id: string) => Promise<void>;
  getAnnotationsForTicker: (ticker: string) => ChartAnnotation[];
  undoLastAction: () => Promise<AnnotationUndoResult | null>;
  clearUndoHistory: () => void;
}

export type AnnotationStore = StoreApi<AnnotationState>;

/**
 * Headless Zustand store factory for chart annotations persisted through StorageRepository.
 */
export function createAnnotationStore(
  repository: StorageRepository,
  nowSecProvider: () => number = () => Math.floor(Date.now() / 1000)
): AnnotationStore {
  return createStore<AnnotationState>((set, get) => {
    const pushUndo = (entry: AnnotationUndoEntry): AnnotationUndoEntry[] => {
      const nextStack = [...get().undoStack, entry];
      return nextStack.length > MAX_ANNOTATION_UNDO_STACK
        ? nextStack.slice(nextStack.length - MAX_ANNOTATION_UNDO_STACK)
        : nextStack;
    };

    return {
    annotations: [],
    activeTool: null,
    selectedAnnotationId: null,
    isHydrated: false,
    undoStack: [],

    hydrate: async (ticker?: string) => {
      const all = await repository.getAnnotations(ticker);
      set({ annotations: all, isHydrated: true, undoStack: [] });
      return all;
    },

    setActiveTool: (tool: ChartAnnotationType | null) => {
      set({ activeTool: tool });
      if (tool !== null) {
        set({ selectedAnnotationId: null });
      }
    },

    selectAnnotation: (id: string | null) => {
      set({ selectedAnnotationId: id });
    },

    addAnnotation: async (input) => {
      const nowSec = nowSecProvider();
      const ticker = TickerSymbolSchema.parse(input.ticker);
      const id = `ann-${nowSec}-${Math.random().toString(36).slice(2, 7)}`;

      const newAnnotation = ChartAnnotationSchema.parse({
        id,
        ticker,
        type: input.type,
        anchors: input.anchors,
        payload: input.payload,
        createdAt: nowSec,
        updatedAt: nowSec,
      });

      const next = [...get().annotations, newAnnotation];
      const nextUndo = pushUndo({ kind: 'add', annotation: newAnnotation });
      set({
        annotations: next,
        selectedAnnotationId: newAnnotation.id,
        undoStack: nextUndo,
      });
      await repository.saveAnnotations(next);
      return newAnnotation;
    },

    updateAnnotation: async (id, updates) => {
      const nowSec = nowSecProvider();
      const current = get().annotations;
      const target = current.find((a) => a.id === id);
      if (!target) {
        return;
      }

      const nextUndo = pushUndo({ kind: 'update', previous: target });
      const next = current.map((a) => {
        if (a.id !== id) {
          return a;
        }
        return ChartAnnotationSchema.parse({
          ...a,
          anchors: updates.anchors ?? a.anchors,
          payload: updates.payload
            ? { ...a.payload, ...updates.payload }
            : a.payload,
          updatedAt: nowSec,
        });
      });

      set({ annotations: next, undoStack: nextUndo });
      await repository.saveAnnotations(next);
    },

    deleteAnnotation: async (id) => {
      const current = get().annotations;
      const index = current.findIndex((a) => a.id === id);
      const target = index >= 0 ? current[index] : undefined;
      const next = current.filter((a) => a.id !== id);
      const nextUndo = target
        ? pushUndo({ kind: 'delete', previous: target, index })
        : get().undoStack;
      set((state) => ({
        annotations: next,
        selectedAnnotationId:
          state.selectedAnnotationId === id ? null : state.selectedAnnotationId,
        undoStack: nextUndo,
      }));
      await repository.saveAnnotations(next);
    },

    getAnnotationsForTicker: (rawTicker: string) => {
      const ticker = TickerSymbolSchema.parse(rawTicker);
      return get().annotations.filter((a) => a.ticker === ticker);
    },

    undoLastAction: async () => {
      const stack = get().undoStack;
      if (stack.length === 0) {
        return null;
      }

      const entry = stack[stack.length - 1]!;
      const remainingStack = stack.slice(0, -1);
      const current = get().annotations;

      if (entry.kind === 'add') {
        const next = current.filter((a) => a.id !== entry.annotation.id);
        set((state) => ({
          annotations: next,
          selectedAnnotationId:
            state.selectedAnnotationId === entry.annotation.id
              ? null
              : state.selectedAnnotationId,
          undoStack: remainingStack,
        }));
        await repository.saveAnnotations(next);
        return {
          undoneKind: 'add',
          annotationId: entry.annotation.id,
          deletedId: entry.annotation.id,
          restoredId: null,
        };
      }

      if (entry.kind === 'update') {
        const nowSec = nowSecProvider();
        const exists = current.some((a) => a.id === entry.previous.id);
        const next = exists
          ? current.map((a) =>
              a.id === entry.previous.id
                ? ChartAnnotationSchema.parse({
                    ...entry.previous,
                    updatedAt: nowSec,
                  })
                : a
            )
          : current;
        set({
          annotations: next,
          undoStack: remainingStack,
        });
        if (exists) {
          await repository.saveAnnotations(next);
        }
        return {
          undoneKind: 'update',
          annotationId: entry.previous.id,
          deletedId: null,
          restoredId: null,
        };
      }

      // entry.kind === 'delete'
      const nowSec = nowSecProvider();
      const alreadyPresent = current.some((a) => a.id === entry.previous.id);
      let next = current;
      if (!alreadyPresent) {
        const restored = ChartAnnotationSchema.parse({
          ...entry.previous,
          updatedAt: nowSec,
        });
        const insertIdx = Math.max(0, Math.min(entry.index, current.length));
        next = [...current];
        next.splice(insertIdx, 0, restored);
      }

      set({
        annotations: next,
        selectedAnnotationId: entry.previous.id,
        undoStack: remainingStack,
      });
      if (!alreadyPresent) {
        await repository.saveAnnotations(next);
      }
      return {
        undoneKind: 'delete',
        annotationId: entry.previous.id,
        deletedId: null,
        restoredId: entry.previous.id,
      };
    },

    clearUndoHistory: () => {
      set({ undoStack: [] });
    },
  };
  });
}
