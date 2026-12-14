import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TickerQuote } from '../../../core/schemas/market';
import { UndoToast } from '../../feedback/UndoToast';
import { KeyboardShortcutsPopover } from '../../shortcuts/KeyboardShortcutsPopover';
import { TopHeaderBarCore } from '../TopHeaderBarCore';

const SAMPLE_QUOTE: TickerQuote = {
  ticker: 'AAPL',
  price: 224.5,
  change: 3.2,
  changePercent: 1.45,
  high: 225.0,
  low: 221.0,
  open: 221.5,
  previousClose: 221.3,
  timestamp: 1700086400,
};

describe('Milestone 31: Responsive Two-Tier Header, UndoToast & Shortcuts Popover (M31-08, M31-09)', () => {
  it('1. TopHeaderBarCore renders mobile-timeframe-strip (lg:hidden), hides brand wordmark on <lg, and hides shortcuts button below md', () => {
    const html = renderToStaticMarkup(
      createElement(TopHeaderBarCore, {
        activeTicker: 'AAPL',
        activeTimeframe: '1M',
        activeViewMode: 'historical',
        quote: SAMPLE_QUOTE,
        providerId: 'cached:yahoo',
        isLoading: false,
        minimalistMode: true,
        showJournal: false,
        showAlerts: false,
        showLivePollToggle: false,
        onSelectTimeframe: () => {},
        onRefresh: () => {},
      })
    );

    expect(html).toContain('data-testid="mobile-timeframe-strip"');
    expect(html).toContain('lg:hidden');
    for (const tf of ['1D', '1W', '1M', '3M', '6M', '1Y']) {
      expect(html).toContain(`data-testid="timeframe-btn-${tf}"`);
      expect(html).toContain(`data-testid="mobile-timeframe-btn-${tf}"`);
    }
    expect(html).toContain('hidden lg:inline text-sm font-bold tracking-tight text-slate-100');
    expect(html).toContain('hidden md:block relative z-50');
  });

  it('2. UndoToast renders message and action button when toast is provided, and null markup when null', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(UndoToast, {
        toast: null,
        onDismiss: () => {},
      })
    );
    expect(emptyHtml).toBe('');

    const html = renderToStaticMarkup(
      createElement(UndoToast, {
        toast: {
          id: 'toast-1',
          message: 'Removed NVDA',
          onUndo: () => {},
        },
        onDismiss: () => {},
      })
    );
    expect(html).toContain('data-testid="undo-toast"');
    expect(html).toContain('Removed NVDA');
    expect(html).toContain('data-testid="undo-toast-action-btn"');
    expect(html).toContain('data-testid="undo-toast-dismiss-btn"');
  });

  it('3. KeyboardShortcutsPopover in minimalistMode documents j/k, h, and Undo shortcuts', () => {
    const html = renderToStaticMarkup(
      createElement(KeyboardShortcutsPopover, {
        isOpen: true,
        onClose: () => {},
        minimalistMode: true,
      })
    );

    expect(html).toContain('Next / previous ticker in watchlist');
    expect(html).toContain('>j<');
    expect(html).toContain('>k<');
    expect(html).toContain('Hide / show all chart drawings');
    expect(html).toContain('>h<');
    expect(html).toContain('Undo last chart drawing change');
    expect(html).toContain('Ctrl+Z');
  });
});
