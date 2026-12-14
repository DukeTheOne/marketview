import { useEffect, useSyncExternalStore } from 'react';
import { Calendar, ExternalLink, FileText } from 'lucide-react';
import {
  formatEarningsCountdown,
  formatEarningsDateLabel,
} from '../../core/analytics/newsScoring';
import type { NewsStore } from '../../core/stores/newsStore';

export interface StockEarningsStripProps {
  ticker: string;
  newsStore: NewsStore;
  finnhubApiKey?: string;
}

export function StockEarningsStrip({
  ticker,
  newsStore,
  finnhubApiKey,
}: StockEarningsStripProps) {
  const normalizedTicker = ticker.trim().toUpperCase();
  const { tickerEarningsBySymbol, loadingEarningsBySymbol } =
    useSyncExternalStore(
      newsStore.subscribe,
      newsStore.getState,
      newsStore.getState
    );

  useEffect(() => {
    void newsStore
      .getState()
      .loadTickerEarnings(normalizedTicker, { finnhubApiKey });
  }, [newsStore, normalizedTicker, finnhubApiKey]);

  const snapshot = tickerEarningsBySymbol[normalizedTicker];
  const isLoading = loadingEarningsBySymbol[normalizedTicker] ?? false;

  const latestFiling = snapshot?.latestFiling ?? null;
  const fallbackSearchUrl =
    snapshot?.secSearchUrl ??
    'https://www.sec.gov/edgar/searchedgar/companysearch';

  const nextEarningsDate = snapshot?.nextEarningsDate ?? null;
  const countdown = nextEarningsDate
    ? formatEarningsCountdown(nextEarningsDate)
    : null;
  const timingBadge =
    nextEarningsDate &&
    !snapshot?.isNextEarningsEstimated &&
    (snapshot?.nextEarningsTiming === 'bmo' ||
      snapshot?.nextEarningsTiming === 'amc')
      ? snapshot.nextEarningsTiming.toUpperCase()
      : null;

  return (
    <section
      data-testid="stock-earnings-strip"
      aria-label={`${normalizedTicker} SEC filing and earnings schedule`}
      className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800/70 bg-slate-900/40 p-2.5"
    >
      {/* Left Cell: Latest SEC Report */}
      <div className="flex min-w-0 flex-col justify-between gap-1 rounded-lg border border-slate-800/80 bg-slate-950/60 px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <FileText className="h-3 w-3 shrink-0 text-sky-400" />
          <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Latest SEC Report
          </span>
          {snapshot?.isEstimated && (
            <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1 py-0.2 font-mono text-[8px] font-semibold text-amber-300">
              DEMO
            </span>
          )}
        </div>

        {latestFiling ? (
          <a
            data-testid="stock-latest-earnings-link"
            href={snapshot?.isEstimated ? fallbackSearchUrl : latestFiling.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-w-0 items-center gap-1 font-mono text-xs font-semibold text-sky-300 transition hover:text-sky-200 hover:underline"
          >
            <span className="truncate">
              {latestFiling.form} ·{' '}
              {formatEarningsDateLabel(latestFiling.filingDate)}
            </span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        ) : isLoading ? (
          <span className="font-mono text-xs text-slate-400">
            Loading SEC filing...
          </span>
        ) : (
          <a
            data-testid="stock-latest-earnings-link"
            href={fallbackSearchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-w-0 items-center gap-1 font-mono text-xs font-semibold text-sky-300 transition hover:text-sky-200 hover:underline"
          >
            <span className="truncate">SEC EDGAR Filings</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        )}
      </div>

      {/* Right Cell: Next Earnings */}
      <div className="flex min-w-0 flex-col justify-between gap-1 rounded-lg border border-slate-800/80 bg-slate-950/60 px-2.5 py-2">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Calendar className="h-3 w-3 shrink-0 text-emerald-400" />
            <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Next Earnings
            </span>
          </div>
          {nextEarningsDate && snapshot?.isNextEarningsEstimated ? (
            <span
              data-testid="stock-next-earnings-est-badge"
              title="Projected from SEC quarterly filing cadence"
              className="shrink-0 rounded border border-slate-700 bg-slate-800/80 px-1 py-0.2 font-mono text-[9px] font-semibold text-slate-300"
            >
              Est.
            </span>
          ) : timingBadge ? (
            <span
              data-testid="stock-next-earnings-timing-badge"
              className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/15 px-1 py-0.2 font-mono text-[9px] font-semibold text-emerald-300"
            >
              {timingBadge}
            </span>
          ) : null}
        </div>

        <div
          data-testid="stock-next-earnings-date"
          className="flex min-w-0 items-center gap-1.5 font-mono text-xs font-semibold text-slate-100"
        >
          {nextEarningsDate ? (
            <>
              <span className="truncate">
                {snapshot?.isNextEarningsEstimated ? '~' : ''}
                {formatEarningsDateLabel(nextEarningsDate)}
              </span>
              {countdown && (
                <span
                  data-testid="stock-next-earnings-countdown"
                  className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-emerald-300"
                >
                  {countdown}
                </span>
              )}
            </>
          ) : isLoading ? (
            <span className="text-slate-400 font-normal">Checking...</span>
          ) : (
            <span className="text-slate-400 font-normal">TBA</span>
          )}
        </div>
      </div>
    </section>
  );
}
