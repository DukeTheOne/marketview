import { buildMacroSeriesSnapshot, parseFredCsv } from '../analytics/macroMetrics';
import {
  MACRO_INDICATOR_BY_ID,
  MACRO_INDICATOR_CATALOG,
  MacroIndicatorIdSchema,
  type MacroIndicatorId,
  type MacroSeriesSnapshot,
} from '../schemas/macro';
import type { MacroDataProvider } from './MacroDataProvider';

export const FRED_PROXY_TIMEOUT_MS = 25_000;

export type MacroTextFetcher = (url: string) => Promise<string>;

let localMacroProxyDisabled = false;

/**
 * Resets module-level static-host proxy detection state (for unit tests and manual retry).
 */
export function resetMacroProxyState(): void {
  localMacroProxyDisabled = false;
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = FRED_PROXY_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await globalThis.fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

/**
 * Default FRED CSV fetcher querying `/api/macro/fred?id=...`.
 * Permanently latches `localMacroProxyDisabled` ONLY on static-host signatures
 * (HTTP 404 or `text/html` SPA fallback). Transient errors (5xx, timeouts)
 * throw without locking out future manual refreshes.
 */
async function defaultStaticAwareMacroFetcher(url: string): Promise<string> {
  if (localMacroProxyDisabled && url.startsWith('/api/macro/')) {
    throw new Error('FRED local proxy (/api/macro) is disabled or unavailable.');
  }

  const res = await fetchWithTimeout(url, FRED_PROXY_TIMEOUT_MS);
  const contentType = (res.headers?.get?.('content-type') ?? '').toLowerCase();

  if (res.ok && !contentType.includes('text/html')) {
    return await res.text();
  }

  if (
    url.startsWith('/api/macro/') &&
    (res.status === 404 || contentType.includes('text/html'))
  ) {
    localMacroProxyDisabled = true;
  }

  throw new Error(
    `FRED proxy request failed with HTTP ${res.status}${
      contentType.includes('text/html') ? ' (HTML response received)' : ''
    }`
  );
}

/**
 * Zero-API-key FRED public CSV adapter implementing MacroDataProvider.
 */
export class FredMacroProvider implements MacroDataProvider {
  public readonly id = 'fred';
  private readonly fetcher: MacroTextFetcher;

  constructor(fetcher?: MacroTextFetcher) {
    this.fetcher = fetcher ?? defaultStaticAwareMacroFetcher;
  }

  public async getSeries(
    indicatorId: MacroIndicatorId
  ): Promise<MacroSeriesSnapshot> {
    const validId = MacroIndicatorIdSchema.parse(indicatorId);
    const definition = MACRO_INDICATOR_BY_ID[validId];
    const url = `/api/macro/fred?id=${encodeURIComponent(definition.fredSeriesId)}`;
    const csvText = await this.fetcher(url);
    const trimmed = csvText.trimStart();

    if (!trimmed || trimmed.startsWith('<') || trimmed.startsWith('{')) {
      throw new Error(
        `Unexpected non-CSV response from FRED proxy for ${definition.fredSeriesId}`
      );
    }

    const rawPoints = parseFredCsv(csvText);
    return buildMacroSeriesSnapshot(definition, rawPoints, 'fred');
  }

  public async getAllSeries(): Promise<
    Record<MacroIndicatorId, MacroSeriesSnapshot>
  > {
    const entries = await Promise.all(
      MACRO_INDICATOR_CATALOG.map(async (def) => {
        const snapshot = await this.getSeries(def.id);
        return [def.id, snapshot] as const;
      })
    );

    const record = {} as Record<MacroIndicatorId, MacroSeriesSnapshot>;
    for (const [id, snapshot] of entries) {
      record[id] = snapshot;
    }
    return record;
  }
}
