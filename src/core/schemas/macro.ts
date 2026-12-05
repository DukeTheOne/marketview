import { z } from 'zod';

/**
 * Top-level section inside the Info Hub view.
 * Extensible in future milestones (e.g., adding 'news').
 */
export const InfoHubSectionSchema = z.enum(['economy']);
export type InfoHubSection = z.infer<typeof InfoHubSectionSchema>;

export const MacroCategorySchema = z.enum([
  'inflation',
  'labor',
  'rates',
  'growth',
]);
export type MacroCategory = z.infer<typeof MacroCategorySchema>;

export const MacroIndicatorIdSchema = z.enum([
  'CPI_YOY',
  'CORE_PCE_YOY',
  'PPI_YOY',
  'UNEMPLOYMENT_RATE',
  'NONFARM_PAYROLLS_MOM',
  'INITIAL_JOBLESS_CLAIMS',
  'FED_FUNDS_RATE',
  'TREASURY_10Y',
  'YIELD_SPREAD_10Y2Y',
  'REAL_GDP_GROWTH',
  'RETAIL_SALES_MOM',
  'CONSUMER_SENTIMENT',
]);
export type MacroIndicatorId = z.infer<typeof MacroIndicatorIdSchema>;

export const MacroTransformSchema = z.enum([
  'yoy_percent', // ((curr - yearAgo) / yearAgo) * 100
  'mom_diff', // curr - prev (e.g. Nonfarm Payrolls monthly net change in K)
  'mom_percent', // ((curr - prev) / prev) * 100 (e.g. Retail Sales MoM %)
  'scale_thousands', // curr / 1000 (e.g. Initial Jobless Claims raw persons -> thousands)
  'scale_millions', // curr / 1000 (retained for utility completeness)
  'raw', // Already published in final display unit
]);
export type MacroTransform = z.infer<typeof MacroTransformSchema>;

export const MacroFrequencySchema = z.enum([
  'daily',
  'weekly',
  'monthly',
  'quarterly',
]);
export type MacroFrequency = z.infer<typeof MacroFrequencySchema>;

export const MacroUnitSchema = z.enum([
  'percent', // e.g. "2.7%", delta "+0.2 pp"
  'percentage_points', // e.g. "+0.24%" (signed), delta "+0.08 pp"
  'thousands', // e.g. "+227K" (signed net change), delta "+47K"
  'thousands_count', // e.g. "215K" (unsigned level), delta "-8K"
  'index', // e.g. "71.6" (unsigned index), delta "+2.4 pts"
  'millions', // e.g. "168.5M" (retained for utility completeness)
]);
export type MacroUnit = z.infer<typeof MacroUnitSchema>;

export const MacroChartStyleSchema = z.enum(['line', 'bar']);
export type MacroChartStyle = z.infer<typeof MacroChartStyleSchema>;

export const MacroHorizonSchema = z.enum(['1Y', '5Y', '10Y', 'MAX']);
export type MacroHorizon = z.infer<typeof MacroHorizonSchema>;

export const MacroDeltaSemanticSchema = z.enum(['neutral', 'sign_colored']);
export type MacroDeltaSemantic = z.infer<typeof MacroDeltaSemanticSchema>;

export const MacroPulseWeightSchema = z.union([z.literal(1), z.literal(2)]);
export type MacroPulseWeight = z.infer<typeof MacroPulseWeightSchema>;

export const MacroAssetPillarSchema = z.enum(['stocks', 'usd', 'bonds']);
export type MacroAssetPillar = z.infer<typeof MacroAssetPillarSchema>;

export const MacroImpactStanceSchema = z.enum([
  'tailwind',
  'neutral',
  'headwind',
]);
export type MacroImpactStance = z.infer<typeof MacroImpactStanceSchema>;

export const MacroDirectionSchema = z.enum(['rising', 'falling', 'flat']);
export type MacroDirection = z.infer<typeof MacroDirectionSchema>;

export const MacroPulseStanceLabelSchema = z.enum([
  'Tailwind',
  'Mild Tailwind',
  'Mixed',
  'Mild Headwind',
  'Headwind',
]);
export type MacroPulseStanceLabel = z.infer<typeof MacroPulseStanceLabelSchema>;

export const MacroIndicatorEvaluationSchema = z.object({
  indicatorId: MacroIndicatorIdSchema,
  weight: MacroPulseWeightSchema,
  direction: MacroDirectionSchema,
  regimeLabel: z.string().min(1),
  impacts: z.object({
    stocks: MacroImpactStanceSchema,
    usd: MacroImpactStanceSchema,
    bonds: MacroImpactStanceSchema,
  }),
  takeaway: z.string().min(1),
  ruleTrace: z.string().min(1),
});
export type MacroIndicatorEvaluation = z.infer<
  typeof MacroIndicatorEvaluationSchema
>;

export const MacroPillarPulseSchema = z.object({
  pillar: MacroAssetPillarSchema,
  label: z.string().min(1),
  stance: MacroPulseStanceLabelSchema,
  tone: z.enum(['bullish', 'neutral', 'bearish']),
  weightedScore: z.number(),
  maxWeight: z.number().nonnegative(),
  tailwindCount: z.number().int().nonnegative(),
  neutralCount: z.number().int().nonnegative(),
  headwindCount: z.number().int().nonnegative(),
  driverSummary: z.string().min(1),
});
export type MacroPillarPulse = z.infer<typeof MacroPillarPulseSchema>;

export const MacroPulseSummarySchema = z.object({
  evaluatedCount: z.number().int().nonnegative(),
  totalWeight: z.number().nonnegative(),
  pillars: z.object({
    stocks: MacroPillarPulseSchema,
    usd: MacroPillarPulseSchema,
    bonds: MacroPillarPulseSchema,
  }),
});
export type MacroPulseSummary = z.infer<typeof MacroPulseSummarySchema>;

export const MacroReferenceLineSchema = z.object({
  value: z.number().finite(),
  label: z.string().min(1),
});
export type MacroReferenceLine = z.infer<typeof MacroReferenceLineSchema>;

/**
 * Single chronological observation in logical time/value coordinates.
 */
export const MacroObservationSchema = z.object({
  /** ISO calendar date string from official release (YYYY-MM-DD) */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Unix timestamp in seconds UTC (00:00:00Z of `date`) */
  timestamp: z.number().int(),
  /** Derived numeric observation value */
  value: z.number().finite(),
});
export type MacroObservation = z.infer<typeof MacroObservationSchema>;

export const MacroIndicatorDefinitionSchema = z.object({
  id: MacroIndicatorIdSchema,
  fredSeriesId: z.string().regex(/^[A-Z0-9_]{1,32}$/),
  name: z.string().min(1),
  shortName: z.string().min(1),
  category: MacroCategorySchema,
  agency: z.string().min(1),
  frequency: MacroFrequencySchema,
  transform: MacroTransformSchema,
  unit: MacroUnitSchema,
  chartStyle: MacroChartStyleSchema,
  decimals: z.number().int().min(0).max(3),
  pulseWeight: MacroPulseWeightSchema,
  description: z.string().min(1),
  sourceUrl: z.string().url(),
  referenceLine: MacroReferenceLineSchema.nullable(),
  deltaSemantic: MacroDeltaSemanticSchema,
});
export type MacroIndicatorDefinition = z.infer<
  typeof MacroIndicatorDefinitionSchema
>;

/**
 * Normalized, Zod-validated derived series snapshot returned by MacroDataProvider.
 */
export const MacroSeriesSnapshotSchema = z.object({
  indicatorId: MacroIndicatorIdSchema,
  fredSeriesId: z.string().regex(/^[A-Z0-9_]{1,32}$/),
  source: z.enum(['fred', 'demo']),
  /** True when generated by DeterministicDemoMacroProvider instead of live FRED data */
  isEstimated: z.boolean().default(false),
  /** Unix seconds UTC when this snapshot was produced */
  fetchedAt: z.number().int().positive(),
  latest: MacroObservationSchema,
  previous: MacroObservationSchema.nullable(),
  /** Period-over-period change in derived units: latest.value - previous.value */
  delta: z.number().finite().nullable(),
  /** Relative growth percentage ((latest - previous) / |previous| * 100) when same-sign and non-zero prior */
  relativeChangePercent: z.number().finite().nullable(),
  /** Chronological ascending derived observations */
  points: z.array(MacroObservationSchema).min(1),
});
export type MacroSeriesSnapshot = z.infer<typeof MacroSeriesSnapshotSchema>;

const RAW_MACRO_CATALOG: readonly MacroIndicatorDefinition[] = [
  {
    id: 'TREASURY_10Y',
    fredSeriesId: 'DGS10',
    name: '10-Year Treasury Constant Maturity Yield',
    shortName: '10Y Treasury Yield',
    category: 'rates',
    agency: 'Treasury',
    frequency: 'daily',
    transform: 'raw',
    unit: 'percent',
    chartStyle: 'line',
    decimals: 2,
    pulseWeight: 2,
    description:
      'Benchmark 10-year U.S. government bond yield reflecting long-term growth, inflation expectations, and equity discount rates.',
    sourceUrl: 'https://fred.stlouisfed.org/series/DGS10',
    referenceLine: null,
    deltaSemantic: 'neutral',
  },
  {
    id: 'YIELD_SPREAD_10Y2Y',
    fredSeriesId: 'T10Y2Y',
    name: '10-Year Minus 2-Year Treasury Yield Spread',
    shortName: '10Y–2Y Spread',
    category: 'rates',
    agency: 'Treasury',
    frequency: 'daily',
    transform: 'raw',
    unit: 'percentage_points',
    chartStyle: 'line',
    decimals: 2,
    pulseWeight: 1,
    description:
      'Spread between 10-year and 2-year U.S. Treasury yields; negative values indicate an inverted yield curve.',
    sourceUrl: 'https://fred.stlouisfed.org/series/T10Y2Y',
    referenceLine: { value: 0, label: '0% Inversion' },
    deltaSemantic: 'sign_colored',
  },
  {
    id: 'FED_FUNDS_RATE',
    fredSeriesId: 'FEDFUNDS',
    name: 'Effective Federal Funds Rate',
    shortName: 'Fed Funds Rate',
    category: 'rates',
    agency: 'Fed',
    frequency: 'monthly',
    transform: 'raw',
    unit: 'percent',
    chartStyle: 'line',
    decimals: 2,
    pulseWeight: 2,
    description:
      'Volume-weighted median overnight interest rate at which depository institutions trade federal funds.',
    sourceUrl: 'https://fred.stlouisfed.org/series/FEDFUNDS',
    referenceLine: null,
    deltaSemantic: 'neutral',
  },
  {
    id: 'CPI_YOY',
    fredSeriesId: 'CPIAUCSL',
    name: 'Consumer Price Index (Headline YoY)',
    shortName: 'CPI Inflation (YoY)',
    category: 'inflation',
    agency: 'BLS',
    frequency: 'monthly',
    transform: 'yoy_percent',
    unit: 'percent',
    chartStyle: 'line',
    decimals: 1,
    pulseWeight: 2,
    description:
      'Year-over-year percentage change in the U.S. Consumer Price Index for All Urban Consumers (seasonally adjusted).',
    sourceUrl: 'https://fred.stlouisfed.org/series/CPIAUCSL',
    referenceLine: { value: 2.0, label: 'Fed 2% Target' },
    deltaSemantic: 'neutral',
  },
  {
    id: 'CORE_PCE_YOY',
    fredSeriesId: 'PCEPILFE',
    name: 'Core PCE Price Index (YoY)',
    shortName: 'Core PCE (YoY)',
    category: 'inflation',
    agency: 'BEA',
    frequency: 'monthly',
    transform: 'yoy_percent',
    unit: 'percent',
    chartStyle: 'line',
    decimals: 1,
    pulseWeight: 2,
    description:
      'Year-over-year change in Personal Consumption Expenditures excluding food and energy, the Federal Reserve’s preferred inflation gauge.',
    sourceUrl: 'https://fred.stlouisfed.org/series/PCEPILFE',
    referenceLine: { value: 2.0, label: 'Fed 2% Target' },
    deltaSemantic: 'neutral',
  },
  {
    id: 'PPI_YOY',
    fredSeriesId: 'PPIFIS',
    name: 'Producer Price Index (Final Demand YoY)',
    shortName: 'PPI Inflation (YoY)',
    category: 'inflation',
    agency: 'BLS',
    frequency: 'monthly',
    transform: 'yoy_percent',
    unit: 'percent',
    chartStyle: 'line',
    decimals: 1,
    pulseWeight: 1,
    description:
      'Year-over-year change in wholesale producer prices for final demand, serving as a leading pipeline signal for consumer inflation.',
    sourceUrl: 'https://fred.stlouisfed.org/series/PPIFIS',
    referenceLine: { value: 2.0, label: '2% Baseline' },
    deltaSemantic: 'neutral',
  },
  {
    id: 'UNEMPLOYMENT_RATE',
    fredSeriesId: 'UNRATE',
    name: 'U.S. Unemployment Rate (U-3)',
    shortName: 'Unemployment Rate',
    category: 'labor',
    agency: 'BLS',
    frequency: 'monthly',
    transform: 'raw',
    unit: 'percent',
    chartStyle: 'line',
    decimals: 1,
    pulseWeight: 2,
    description:
      'Percentage of the civilian labor force actively seeking employment but currently without work.',
    sourceUrl: 'https://fred.stlouisfed.org/series/UNRATE',
    referenceLine: null,
    deltaSemantic: 'neutral',
  },
  {
    id: 'NONFARM_PAYROLLS_MOM',
    fredSeriesId: 'PAYEMS',
    name: 'Total Nonfarm Payrolls (Monthly Change)',
    shortName: 'Nonfarm Payrolls',
    category: 'labor',
    agency: 'BLS',
    frequency: 'monthly',
    transform: 'mom_diff',
    unit: 'thousands',
    chartStyle: 'bar',
    decimals: 0,
    pulseWeight: 2,
    description:
      'Net monthly change in U.S. nonfarm payroll employment (in thousands of jobs, seasonally adjusted).',
    sourceUrl: 'https://fred.stlouisfed.org/series/PAYEMS',
    referenceLine: { value: 0, label: '0 Jobs' },
    deltaSemantic: 'sign_colored',
  },
  {
    id: 'INITIAL_JOBLESS_CLAIMS',
    fredSeriesId: 'ICSA',
    name: 'Initial Jobless Claims (Weekly)',
    shortName: 'Initial Jobless Claims',
    category: 'labor',
    agency: 'DOL',
    frequency: 'weekly',
    transform: 'scale_thousands',
    unit: 'thousands_count',
    chartStyle: 'line',
    decimals: 0,
    pulseWeight: 1,
    description:
      'Weekly number of individuals filing first-time claims for state unemployment insurance (in thousands, seasonally adjusted).',
    sourceUrl: 'https://fred.stlouisfed.org/series/ICSA',
    referenceLine: { value: 250, label: '250K Watch' },
    deltaSemantic: 'neutral',
  },
  {
    id: 'REAL_GDP_GROWTH',
    fredSeriesId: 'A191RL1Q225SBEA',
    name: 'Real GDP Growth (QoQ Annualized)',
    shortName: 'Real GDP Growth',
    category: 'growth',
    agency: 'BEA',
    frequency: 'quarterly',
    transform: 'raw',
    unit: 'percent',
    chartStyle: 'bar',
    decimals: 1,
    pulseWeight: 2,
    description:
      'Seasonally adjusted annualized quarter-over-quarter percentage change in inflation-adjusted U.S. Gross Domestic Product.',
    sourceUrl: 'https://fred.stlouisfed.org/series/A191RL1Q225SBEA',
    referenceLine: { value: 0, label: '0% Growth' },
    deltaSemantic: 'sign_colored',
  },
  {
    id: 'RETAIL_SALES_MOM',
    fredSeriesId: 'RSAFS',
    name: 'Advance Retail & Food Services Sales (MoM %)',
    shortName: 'Retail Sales (MoM)',
    category: 'growth',
    agency: 'Census',
    frequency: 'monthly',
    transform: 'mom_percent',
    unit: 'percent',
    chartStyle: 'bar',
    decimals: 1,
    pulseWeight: 2,
    description:
      'Month-over-month percentage change in nominal U.S. retail and food service sales, tracking real-time household consumption.',
    sourceUrl: 'https://fred.stlouisfed.org/series/RSAFS',
    referenceLine: { value: 0, label: '0% Flat' },
    deltaSemantic: 'sign_colored',
  },
  {
    id: 'CONSUMER_SENTIMENT',
    fredSeriesId: 'UMCSENT',
    name: 'University of Michigan Consumer Sentiment',
    shortName: 'Consumer Sentiment',
    category: 'growth',
    agency: 'UMich',
    frequency: 'monthly',
    transform: 'raw',
    unit: 'index',
    chartStyle: 'line',
    decimals: 1,
    pulseWeight: 1,
    description:
      'Monthly survey index (1966:Q1 = 100) gauging household confidence in personal finances, business conditions, and spending plans.',
    sourceUrl: 'https://fred.stlouisfed.org/series/UMCSENT',
    referenceLine: { value: 85, label: 'Long-Run Avg' },
    deltaSemantic: 'neutral',
  },
];

export const MACRO_INDICATOR_CATALOG: readonly MacroIndicatorDefinition[] =
  RAW_MACRO_CATALOG.map((def) => MacroIndicatorDefinitionSchema.parse(def));

export const MACRO_INDICATOR_BY_ID: Record<
  MacroIndicatorId,
  MacroIndicatorDefinition
> = MACRO_INDICATOR_CATALOG.reduce(
  (acc, def) => {
    acc[def.id] = def;
    return acc;
  },
  {} as Record<MacroIndicatorId, MacroIndicatorDefinition>
);

export const ALLOWED_FRED_SERIES_IDS: ReadonlySet<string> = new Set(
  MACRO_INDICATOR_CATALOG.map((def) => def.fredSeriesId)
);
