import { createStore, type StoreApi } from 'zustand/vanilla';
import type { MacroDataProvider } from '../providers/MacroDataProvider';
import {
  MACRO_INDICATOR_BY_ID,
  MACRO_INDICATOR_CATALOG,
  type MacroCategory,
  type MacroHorizon,
  type MacroIndicatorId,
  type MacroSeriesSnapshot,
} from '../schemas/macro';

export interface MacroState {
  seriesById: Partial<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
  selectedCategory: MacroCategory | 'all';
  selectedIndicatorId: MacroIndicatorId;
  expandedIndicatorId: MacroIndicatorId | null;
  selectedHorizon: MacroHorizon;
  isLoading: boolean;
  hasLoadedOnce: boolean;
  error: string | null;
  providerId: string;

  loadAll: (options?: { force?: boolean }) => Promise<void>;
  refreshAll: () => Promise<void>;
  setSelectedCategory: (category: MacroCategory | 'all') => void;
  setSelectedIndicator: (indicatorId: MacroIndicatorId) => void;
  toggleExpandedIndicator: (indicatorId: MacroIndicatorId) => void;
  setExpandedIndicator: (indicatorId: MacroIndicatorId | null) => void;
  setSelectedHorizon: (horizon: MacroHorizon) => void;
  setProvider: (provider: MacroDataProvider) => void;
}

export type MacroStore = StoreApi<MacroState>;

interface ClearableProvider {
  clearCache?: () => void;
}

export function createMacroStore(initialProvider: MacroDataProvider): MacroStore {
  let currentProvider = initialProvider;
  let activeLoadPromise: Promise<void> | null = null;

  return createStore<MacroState>((set, get) => ({
    seriesById: {},
    selectedCategory: 'all',
    selectedIndicatorId: 'TREASURY_10Y',
    expandedIndicatorId: null,
    selectedHorizon: '5Y',
    isLoading: false,
    hasLoadedOnce: false,
    error: null,
    providerId: initialProvider.id,

    loadAll: async (options?: { force?: boolean }) => {
      const force = options?.force ?? false;
      const state = get();

      const hasFallbackDemo =
        currentProvider.id.includes('fred') &&
        Object.values(state.seriesById).some((s) => s?.source === 'demo');

      if (
        !force &&
        state.hasLoadedOnce &&
        Object.keys(state.seriesById).length > 0 &&
        !hasFallbackDemo
      ) {
        return;
      }

      if (!force && activeLoadPromise && state.isLoading) {
        return activeLoadPromise;
      }

      if (force) {
        const clearable = currentProvider as ClearableProvider;
        if (typeof clearable.clearCache === 'function') {
          clearable.clearCache();
        }
      }

      set({ isLoading: true, error: null });

      let loadPromise: Promise<void> | null = null;
      loadPromise = (async () => {
        try {
          const allSeries = await currentProvider.getAllSeries();
          set({
            seriesById: allSeries,
            hasLoadedOnce: true,
            isLoading: false,
            error: null,
            providerId: currentProvider.id,
          });
        } catch (err) {
          set({
            isLoading: false,
            error: err instanceof Error ? err.message : String(err),
          });
        } finally {
          if (activeLoadPromise === loadPromise) {
            activeLoadPromise = null;
          }
        }
      })();

      activeLoadPromise = loadPromise;
      return loadPromise;
    },

    refreshAll: async () => {
      await get().loadAll({ force: true });
    },

    setSelectedCategory: (category: MacroCategory | 'all') => {
      const { selectedIndicatorId, expandedIndicatorId } = get();
      const shouldCollapseExpanded =
        expandedIndicatorId !== null &&
        category !== 'all' &&
        MACRO_INDICATOR_BY_ID[expandedIndicatorId].category !== category;

      let nextSelectedIndicatorId = selectedIndicatorId;
      if (
        category !== 'all' &&
        MACRO_INDICATOR_BY_ID[selectedIndicatorId].category !== category
      ) {
        const firstInCategory = MACRO_INDICATOR_CATALOG.find(
          (def) => def.category === category
        );
        if (firstInCategory) {
          nextSelectedIndicatorId = firstInCategory.id;
        }
      }

      set({
        selectedCategory: category,
        selectedIndicatorId: nextSelectedIndicatorId,
        expandedIndicatorId: shouldCollapseExpanded ? null : expandedIndicatorId,
      });
    },

    setSelectedIndicator: (indicatorId: MacroIndicatorId) => {
      set({ selectedIndicatorId: indicatorId });
    },

    toggleExpandedIndicator: (indicatorId: MacroIndicatorId) => {
      const currentExpanded = get().expandedIndicatorId;
      if (currentExpanded === indicatorId) {
        set({ expandedIndicatorId: null });
        return;
      }
      set({
        expandedIndicatorId: indicatorId,
        selectedIndicatorId: indicatorId,
      });
    },

    setExpandedIndicator: (indicatorId: MacroIndicatorId | null) => {
      if (indicatorId === null) {
        set({ expandedIndicatorId: null });
        return;
      }
      set({
        expandedIndicatorId: indicatorId,
        selectedIndicatorId: indicatorId,
      });
    },

    setSelectedHorizon: (horizon: MacroHorizon) => {
      set({ selectedHorizon: horizon });
    },

    setProvider: (provider: MacroDataProvider) => {
      currentProvider = provider;
      set({
        providerId: provider.id,
        hasLoadedOnce: false,
      });
    },
  }));
}
