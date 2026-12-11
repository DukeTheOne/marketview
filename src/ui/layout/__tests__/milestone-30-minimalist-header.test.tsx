import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TickerQuote } from '../../../core/schemas/market';
import { TopHeaderBar } from '../TopHeaderBar';
import {
  TopHeaderBarCore,
  resolveProviderStatusMeta,
} from '../TopHeaderBarCore';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const TOP_HEADER_CORE_PATH = resolve(CURRENT_DIR, '../TopHeaderBarCore.tsx');

const SAMPLE_QUOTE: TickerQuote = {
  ticker: 'AAPL',
  price: 220.5,
  change: 2.1,
  changePercent: 0.96,
  high: 222.0,
  low: 219.0,
  open: 219.5,
  previousClose: 218.4,
  timestamp: 1700086400,
};

function extractProviderButtonMarkup(html: string): {
  openingTag: string;
  innerHtml: string;
} {
  const match = html.match(
    /<button[^>]*data-testid="provider-settings-btn"[^>]*>([\s\S]*?)<\/button>/
  );
  if (!match) {
    throw new Error('Could not find provider-settings-btn in rendered HTML');
  }
  const full = match[0];
  const innerHtml = match[1] ?? '';
  const openingTag = full.slice(0, full.indexOf('>') + 1);
  return { openingTag, innerHtml };
}

describe('Milestone 30: Minimalist Header & Provider Indicator (TWK-002, TWK-007)', () => {
  it('1. resolveProviderStatusMeta maps healthy yahoo/finnhub to live, demo to demo, and marketError to error', () => {
    const yahooLive = resolveProviderStatusMeta(
      'yahoo',
      'cached:yahoo-finance+deterministic-demo'
    );
    expect(yahooLive).toEqual({
      status: 'live',
      label: 'Yahoo Finance',
      dotClass: 'bg-emerald-400',
      tooltip:
        'Market Data Source: Yahoo Finance (cached:yahoo-finance+deterministic-demo) — Click to configure',
    });

    const finnhubLive = resolveProviderStatusMeta('finnhub', 'cached:finnhub');
    expect(finnhubLive).toEqual({
      status: 'live',
      label: 'Finnhub',
      dotClass: 'bg-emerald-400',
      tooltip:
        'Market Data Source: Finnhub (cached:finnhub) — Click to configure',
    });

    const demoByMode = resolveProviderStatusMeta('demo', 'custom-demo');
    expect(demoByMode.status).toBe('demo');
    expect(demoByMode.label).toBe('Demo');
    expect(demoByMode.dotClass).toBe('bg-amber-400');
    expect(demoByMode.tooltip).toBe(
      'Market Data Source: Demo (custom-demo) — Click to configure'
    );

    const demoByProviderId = resolveProviderStatusMeta(
      'yahoo',
      'deterministic-demo'
    );
    expect(demoByProviderId.status).toBe('demo');
    expect(demoByProviderId.dotClass).toBe('bg-amber-400');

    const cachedDemoByProviderId = resolveProviderStatusMeta(
      'yahoo',
      'cached:deterministic-demo'
    );
    expect(cachedDemoByProviderId.status).toBe('demo');
    expect(cachedDemoByProviderId.dotClass).toBe('bg-amber-400');

    const errored = resolveProviderStatusMeta(
      'yahoo',
      'cached:yahoo-finance+deterministic-demo',
      'HTTP 502 upstream timeout'
    );
    expect(errored).toEqual({
      status: 'error',
      label: 'Yahoo Finance',
      dotClass: 'bg-rose-400',
      tooltip:
        'Market Data Source: Yahoo Finance error — HTTP 502 upstream timeout (cached:yahoo-finance+deterministic-demo)',
    });
  });

  it('2. TopHeaderBarCore in minimalistMode renders status dot & tooltip without visible raw providerId or DEMO badge inside the button', () => {
    const rawProviderId = 'cached:yahoo-finance+deterministic-demo';
    const html = renderToStaticMarkup(
      createElement(TopHeaderBarCore, {
        activeTicker: 'AAPL',
        activeTimeframe: '3M',
        quote: SAMPLE_QUOTE,
        providerId: rawProviderId,
        providerMode: 'yahoo',
        isLoading: false,
        minimalistMode: true,
        showJournal: false,
        showAlerts: false,
        showLivePollToggle: false,
        onSelectTimeframe: vi.fn(),
        onRefresh: vi.fn(),
      })
    );

    const { openingTag, innerHtml } = extractProviderButtonMarkup(html);

    expect(openingTag).toContain('data-provider-status="live"');
    expect(openingTag).toContain(
      `aria-label="Market Data Source: Yahoo Finance (${rawProviderId}) — Click to configure"`
    );
    expect(openingTag).toContain(
      `title="Market Data Source: Yahoo Finance (${rawProviderId}) — Click to configure"`
    );

    expect(innerHtml).toContain('data-testid="provider-status-dot"');
    expect(innerHtml).toContain('bg-emerald-400');
    expect(innerHtml).not.toContain(rawProviderId);
    expect(innerHtml).not.toContain('DEMO');

    const visibleButtonText = innerHtml.replace(/<[^>]+>/g, '').trim();
    expect(visibleButtonText).toBe('');

    const demoHtml = renderToStaticMarkup(
      createElement(TopHeaderBarCore, {
        activeTicker: 'AAPL',
        activeTimeframe: '3M',
        quote: SAMPLE_QUOTE,
        providerId: 'deterministic-demo',
        providerMode: 'demo',
        isLoading: false,
        minimalistMode: true,
        showJournal: false,
        showAlerts: false,
        showLivePollToggle: false,
        onSelectTimeframe: vi.fn(),
        onRefresh: vi.fn(),
      })
    );
    const demoBtn = extractProviderButtonMarkup(demoHtml);
    expect(demoBtn.openingTag).toContain('data-provider-status="demo"');
    expect(demoBtn.innerHtml).toContain('bg-amber-400');
    expect(demoBtn.innerHtml).not.toContain('DEMO');
    expect(demoBtn.innerHtml).not.toContain('deterministic-demo');

    const errorHtml = renderToStaticMarkup(
      createElement(TopHeaderBarCore, {
        activeTicker: 'AAPL',
        activeTimeframe: '3M',
        quote: SAMPLE_QUOTE,
        providerId: rawProviderId,
        providerMode: 'yahoo',
        marketError: 'Network down',
        isLoading: false,
        minimalistMode: true,
        showJournal: false,
        showAlerts: false,
        showLivePollToggle: false,
        onSelectTimeframe: vi.fn(),
        onRefresh: vi.fn(),
      })
    );
    const errorBtn = extractProviderButtonMarkup(errorHtml);
    expect(errorBtn.openingTag).toContain('data-provider-status="error"');
    expect(errorBtn.innerHtml).toContain('bg-rose-400');
    expect(errorBtn.openingTag).toContain('Network down');
  });

  it('3. TopHeaderBarCore.tsx source contains zero imports of PriceAlertsPopover', () => {
    const source = readFileSync(TOP_HEADER_CORE_PATH, 'utf8');
    expect(source).not.toMatch(/PriceAlertsPopover/);
  });

  it('4. Legacy TopHeaderBar wrapper still renders price-alerts-popover when initialAlertsOpen is true', () => {
    const html = renderToStaticMarkup(
      createElement(TopHeaderBar, {
        activeTicker: 'AAPL',
        activeTimeframe: '3M',
        quote: SAMPLE_QUOTE,
        providerId: 'deterministic-demo',
        providerMode: 'demo',
        isLoading: false,
        showAlerts: true,
        initialAlertsOpen: true,
        onSelectTimeframe: vi.fn(),
        onRefresh: vi.fn(),
      })
    );

    expect(html).toContain('data-testid="price-alerts-popover"');
    expect(html).toContain('data-testid="alerts-toggle-btn"');
    expect(html).toContain('DEMO');
  });
});
