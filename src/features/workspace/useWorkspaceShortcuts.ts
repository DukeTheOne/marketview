import { useEffect } from 'react';
import type {
  AnnotationStore,
  MarketStore,
  PreferencesStore,
  Timeframe,
  WorkspaceViewMode,
} from '../../core';

export interface UseWorkspaceShortcutsParams {
  activeViewMode: WorkspaceViewMode;
  annotationStore: AnnotationStore;
  marketStore: MarketStore;
  preferencesStore: PreferencesStore;
  onToggleSplitPanel: () => void;
  onSelectDaily1D: () => void;
  onSelectHistoricalTimeframe: (timeframe: Timeframe) => void;
  onToggleMacroView?: () => void;
  onExitMacroView?: () => void;
  onToggleNewsView?: () => void;
  onExitNewsView?: () => void;
  isMobileSidebarOpen?: boolean;
  onCloseMobileSidebar?: () => void;
  onToggleSidebar?: () => void;
  onOpenSidebarForSearch?: () => void;
  onCycleWatchlistTicker?: (direction: 1 | -1) => void;
  onToggleAnnotationsHidden?: () => void;
  onUndoAnnotation?: () => void;
}

const TIMEFRAME_SHORTCUT_MAP: Record<string, Timeframe> = {
  '1': '1D',
  '2': '1W',
  '3': '1M',
  '4': '3M',
  '5': '6M',
  '6': '1Y',
};

export function useWorkspaceShortcuts({
  activeViewMode,
  annotationStore,
  marketStore: _marketStore,
  preferencesStore,
  onToggleSplitPanel,
  onSelectDaily1D,
  onSelectHistoricalTimeframe,
  onToggleMacroView,
  onExitMacroView,
  onToggleNewsView,
  onExitNewsView,
  isMobileSidebarOpen,
  onCloseMobileSidebar,
  onToggleSidebar,
  onOpenSidebarForSearch,
  onCycleWatchlistTicker,
  onToggleAnnotationsHidden,
  onUndoAnnotation,
}: UseWorkspaceShortcutsParams): void {
  useEffect(() => {
    if (typeof globalThis.addEventListener !== 'function') {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      const isEditable =
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (e.defaultPrevented) {
          return;
        }
        const hasBlockingOverlay =
          typeof document !== 'undefined' &&
          Boolean(
            document.querySelector(
              '[aria-modal="true"], [data-testid="popover-backdrop"]'
            )
          );
        if (hasBlockingOverlay) {
          return;
        }
        if (isMobileSidebarOpen && onCloseMobileSidebar) {
          onCloseMobileSidebar();
          return;
        }
        annotationStore.getState().setActiveTool(null);
        annotationStore.getState().selectAnnotation(null);
        if (activeViewMode === 'macro') {
          onExitMacroView?.();
        } else if (activeViewMode === 'news') {
          onExitNewsView?.();
        }
        return;
      }

      if (
        !isEditable &&
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'z'
      ) {
        if (activeViewMode === 'historical' && onUndoAnnotation) {
          e.preventDefault();
          onUndoAnnotation();
        }
        return;
      }

      if (isEditable || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        if (onOpenSidebarForSearch) {
          onOpenSidebarForSearch();
        } else if (preferencesStore.getState().preferences.isSidebarCollapsed) {
          void preferencesStore
            .getState()
            .updatePreferences({ isSidebarCollapsed: false });
        }
        setTimeout(() => {
          const searchInput = document.querySelector<HTMLInputElement>(
            '[data-shortcut-search="true"]'
          );
          searchInput?.focus();
          searchInput?.select();
        }, 0);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const selectedId = annotationStore.getState().selectedAnnotationId;
        if (selectedId) {
          e.preventDefault();
          void annotationStore.getState().deleteAnnotation(selectedId);
          void preferencesStore.getState().recordTombstone(selectedId);
        }
        return;
      }

      const keyLower = e.key.toLowerCase();
      if (keyLower === 'b') {
        e.preventDefault();
        if (onToggleSidebar) {
          onToggleSidebar();
        } else {
          const isCollapsed = preferencesStore.getState().preferences.isSidebarCollapsed;
          void preferencesStore.getState().updatePreferences({
            isSidebarCollapsed: !isCollapsed,
          });
        }
        return;
      }

      if (keyLower === 'i') {
        e.preventDefault();
        onToggleSplitPanel();
        return;
      }

      if (keyLower === 'm') {
        e.preventDefault();
        onToggleMacroView?.();
        return;
      }

      if (keyLower === 'n') {
        e.preventDefault();
        onToggleNewsView?.();
        return;
      }

      if (keyLower === 's') {
        if (
          activeViewMode === 'daily_1d' ||
          activeViewMode === 'macro' ||
          activeViewMode === 'news'
        ) {
          return;
        }
        e.preventDefault();
        const current = annotationStore.getState().activeTool;
        annotationStore
          .getState()
          .setActiveTool(current === 'sticker' ? null : 'sticker');
        return;
      }

      if (keyLower === 't') {
        if (
          activeViewMode === 'daily_1d' ||
          activeViewMode === 'macro' ||
          activeViewMode === 'news'
        ) {
          return;
        }
        e.preventDefault();
        const current = annotationStore.getState().activeTool;
        annotationStore
          .getState()
          .setActiveTool(current === 'trendline' ? null : 'trendline');
        return;
      }

      if (keyLower === 'j') {
        if (
          (activeViewMode === 'historical' || activeViewMode === 'daily_1d') &&
          onCycleWatchlistTicker
        ) {
          e.preventDefault();
          onCycleWatchlistTicker(1);
        }
        return;
      }

      if (keyLower === 'k') {
        if (
          (activeViewMode === 'historical' || activeViewMode === 'daily_1d') &&
          onCycleWatchlistTicker
        ) {
          e.preventDefault();
          onCycleWatchlistTicker(-1);
        }
        return;
      }

      if (keyLower === 'h') {
        if (activeViewMode === 'historical' && onToggleAnnotationsHidden) {
          e.preventDefault();
          onToggleAnnotationsHidden();
        }
        return;
      }

      const mappedTf = TIMEFRAME_SHORTCUT_MAP[e.key];
      if (mappedTf) {
        e.preventDefault();
        if (mappedTf === '1D') {
          onSelectDaily1D();
        } else {
          onSelectHistoricalTimeframe(mappedTf);
        }
      }
    };

    globalThis.addEventListener('keydown', handleKeyDown);
    return () => {
      globalThis.removeEventListener?.('keydown', handleKeyDown);
    };
  }, [
    activeViewMode,
    annotationStore,
    preferencesStore,
    onToggleSplitPanel,
    onSelectDaily1D,
    onSelectHistoricalTimeframe,
    onToggleMacroView,
    onExitMacroView,
    onToggleNewsView,
    onExitNewsView,
    isMobileSidebarOpen,
    onCloseMobileSidebar,
    onToggleSidebar,
    onOpenSidebarForSearch,
    onCycleWatchlistTicker,
    onToggleAnnotationsHidden,
    onUndoAnnotation,
  ]);
}
