import {
  MACRO_INDICATOR_CATALOG,
  MacroIndicatorIdSchema,
  type MacroIndicatorId,
  type MacroSeriesSnapshot,
} from '../schemas/macro';
import type { MacroDataProvider } from './MacroDataProvider';

/**
 * Decorator wrapping a primary MacroDataProvider (e.g. FredMacroProvider) with
 * per-series `lastGoodSeries` caching and an automatic fallback provider
 * (e.g. DeterministicDemoMacroProvider).
 */
export class ResilientMacroDataProvider implements MacroDataProvider {
  public readonly id: string;
  private readonly primary: MacroDataProvider;
  private readonly fallback: MacroDataProvider;
  private readonly lastGoodSeries = new Map<
    MacroIndicatorId,
    MacroSeriesSnapshot
  >();

  constructor(primary: MacroDataProvider, fallback: MacroDataProvider) {
    this.primary = primary;
    this.fallback = fallback;
    this.id = `${primary.id}+${fallback.id}`;
  }

  public async getSeries(
    indicatorId: MacroIndicatorId
  ): Promise<MacroSeriesSnapshot> {
    const validId = MacroIndicatorIdSchema.parse(indicatorId);
    try {
      const snapshot = await this.primary.getSeries(validId);
      this.lastGoodSeries.set(validId, snapshot);
      return snapshot;
    } catch {
      const lastGood = this.lastGoodSeries.get(validId);
      if (lastGood) {
        return lastGood;
      }
      return this.fallback.getSeries(validId);
    }
  }

  public async getAllSeries(): Promise<
    Record<MacroIndicatorId, MacroSeriesSnapshot>
  > {
    const settled = await Promise.allSettled(
      MACRO_INDICATOR_CATALOG.map(async (def) => {
        const snapshot = await this.getSeries(def.id);
        return [def.id, snapshot] as const;
      })
    );

    const record = {} as Record<MacroIndicatorId, MacroSeriesSnapshot>;
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        const [id, snapshot] = outcome.value;
        record[id] = snapshot;
      } else {
        throw outcome.reason;
      }
    }
    return record;
  }
}
