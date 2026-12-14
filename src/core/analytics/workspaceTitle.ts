import type { TickerQuote, WorkspaceViewMode } from '../schemas/market';

export interface WorkspaceTitleInput {
  activeViewMode: WorkspaceViewMode;
  activeTicker: string;
  quote?: TickerQuote;
  appName?: string;
}

/**
 * Computes a clean, minimalist browser tab title for the active workspace state.
 * Pure string formatter (no DOM references) so it remains strictly headless.
 */
export function formatWorkspaceDocumentTitle({
  activeViewMode,
  activeTicker,
  quote,
  appName = 'MarketView',
}: WorkspaceTitleInput): string {
  if (activeViewMode === 'macro') {
    return `Macro · ${appName}`;
  }
  if (activeViewMode === 'news') {
    return `News · ${appName}`;
  }

  const normalizedTicker = activeTicker.trim().toUpperCase();
  if (!normalizedTicker) {
    return appName;
  }

  if (
    quote &&
    Number.isFinite(quote.price) &&
    Number.isFinite(quote.changePercent)
  ) {
    const sign = quote.changePercent >= 0 ? '+' : '';
    return `${normalizedTicker} $${quote.price.toFixed(2)} (${sign}${quote.changePercent.toFixed(2)}%) · ${appName}`;
  }

  return `${normalizedTicker} · ${appName}`;
}
