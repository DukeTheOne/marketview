import type { MacroIndicatorId, MacroSeriesSnapshot } from '../schemas/macro';

/**
 * Headless port for fetching official or fallback macroeconomic indicator series.
 */
export interface MacroDataProvider {
  readonly id: string;
  getSeries(indicatorId: MacroIndicatorId): Promise<MacroSeriesSnapshot>;
  getAllSeries(): Promise<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
}
