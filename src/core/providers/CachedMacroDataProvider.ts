import {
  MACRO_INDICATOR_CATALOG,
  MacroIndicatorIdSchema,
  MacroSeriesSnapshotSchema,
  type MacroIndicatorId,
  type MacroSeriesSnapshot,
} from '../schemas/macro';
import type { MacroDataProvider } from './MacroDataProvider';

export interface CachedMacroProviderOptions {
  /** Cache TTL in milliseconds (default: 3_600_000 = 1 hour) */
  seriesTtlMs?: number;
  now?: () => number;
}

interface CacheEntry {
  value: MacroSeriesSnapshot;
  expiresAt: number;
}

/**
 * Decorator around MacroDataProvider providing:
 * 1. 1-hour (default) in-memory TTL caching per indicator
 * 2. Concurrent in-flight request deduplication for getSeries() and getAllSeries()
 * 3. Zod validation at the provider boundary
 * 4. Manual clearCache() for explicit Refresh
 */
export class CachedMacroDataProvider implements MacroDataProvider {
  public readonly id: string;
  private readonly inner: MacroDataProvider;
  private readonly seriesTtlMs: number;
  private readonly now: () => number;

  private readonly seriesCache = new Map<MacroIndicatorId, CacheEntry>();
  private readonly inFlightSeries = new Map<
    MacroIndicatorId,
    Promise<MacroSeriesSnapshot>
  >();
  private inFlightAll: Promise<
    Record<MacroIndicatorId, MacroSeriesSnapshot>
  > | null = null;

  constructor(
    inner: MacroDataProvider,
    options: CachedMacroProviderOptions = {}
  ) {
    this.inner = inner;
    this.id = `cached:${inner.id}`;
    this.seriesTtlMs = options.seriesTtlMs ?? 3_600_000;
    this.now = options.now ?? (() => Date.now());
  }

  public async getSeries(
    indicatorId: MacroIndicatorId
  ): Promise<MacroSeriesSnapshot> {
    const validId = MacroIndicatorIdSchema.parse(indicatorId);
    const existing = this.seriesCache.get(validId);
    const currentTime = this.now();

    if (existing && currentTime < existing.expiresAt) {
      return existing.value;
    }

    const activePromise = this.inFlightSeries.get(validId);
    if (activePromise) {
      return activePromise;
    }

    const promise = this.inner
      .getSeries(validId)
      .then((snapshot) => {
        const validated = MacroSeriesSnapshotSchema.parse(snapshot);
        this.seriesCache.set(validId, {
          value: validated,
          expiresAt: this.now() + this.seriesTtlMs,
        });
        return validated;
      })
      .finally(() => {
        this.inFlightSeries.delete(validId);
      });

    this.inFlightSeries.set(validId, promise);
    return promise;
  }

  public async getAllSeries(): Promise<
    Record<MacroIndicatorId, MacroSeriesSnapshot>
  > {
    const currentTime = this.now();
    const cachedRecord = {} as Record<MacroIndicatorId, MacroSeriesSnapshot>;
    let allHit = true;

    for (const def of MACRO_INDICATOR_CATALOG) {
      const entry = this.seriesCache.get(def.id);
      if (!entry || currentTime >= entry.expiresAt) {
        allHit = false;
        break;
      }
      cachedRecord[def.id] = entry.value;
    }

    if (allHit) {
      return cachedRecord;
    }

    if (this.inFlightAll) {
      return this.inFlightAll;
    }

    const promise = this.inner
      .getAllSeries()
      .then((rawRecord) => {
        const validatedRecord = {} as Record<
          MacroIndicatorId,
          MacroSeriesSnapshot
        >;
        const expiresAt = this.now() + this.seriesTtlMs;

        for (const def of MACRO_INDICATOR_CATALOG) {
          const snapshot = rawRecord[def.id];
          const validated = MacroSeriesSnapshotSchema.parse(snapshot);
          validatedRecord[def.id] = validated;
          this.seriesCache.set(def.id, {
            value: validated,
            expiresAt,
          });
        }

        return validatedRecord;
      })
      .finally(() => {
        this.inFlightAll = null;
      });

    this.inFlightAll = promise;
    return promise;
  }

  public clearCache(): void {
    this.seriesCache.clear();
  }
}
