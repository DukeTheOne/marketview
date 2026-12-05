# Vertical Slice Specification: Milestone 23 — Zero-Scroll Macro Scorecard & Deterministic Signal Engine (`milestone-23-macro-scorecard-and-signals`)

## 1. Slice Scope & Architectural Invariants Check

### 1.1 Feature Goal & Design Rationale
Redesign the Macro Economy Hub (`activeViewMode === 'macro'`) from a bulky master-detail + permanent right-hand chart layout into a **zero-scroll, decision-first U.S. Macro Scorecard** paired with a **pure deterministic conditional signal engine** (zero LLM calls, zero external consensus scraping, zero paid API keys).

Key design decisions locked for Milestone 23:
1. **Balanced `3 × 4 = 12` High-Signal Official FRED Catalog**:
   - Curates exactly **3 high-impact indicators per category** across `Inflation`, `Labor`, `Rates`, and `Growth` (`12` total):
     - **Inflation (3)**: CPI Inflation YoY (`CPIAUCSL`, `2×`), Core PCE YoY (`PCEPILFE`, `2×`), **PPI Final Demand YoY (`PPIFIS`, `1×`)**
     - **Labor (3)**: Unemployment Rate (`UNRATE`, `2×`), Nonfarm Payrolls MoM (`PAYEMS`, `2×`), **Initial Jobless Claims (`ICSA`, weekly, `1×`)**
     - **Rates (3)**: Fed Funds Rate (`FEDFUNDS`, `2×`), 10Y Treasury Yield (`DGS10`, `2×`), 10Y–2Y Yield Spread (`T10Y2Y`, `1×`)
     - **Growth (3)**: Real GDP Growth QoQ Annualized (`A191RL1Q225SBEA`, `2×`), **Retail Sales MoM % (`RSAFS`, `2×`)**, **Consumer Sentiment (`UMCSENT`, `1×`)**
   - Drops the two lower-impact labor level series (`CIVILIAN_LABOR_FORCE` / `CLF16OV`, `LABOR_FORCE_PARTICIPATION` / `CIVPART`) so every category carries equal representation (`3` rows) and equal aggregate weight (`5` pts per category, `20` pts total).
   - **No "Expected / Consensus" column**: Keeps data 100% official FRED CSV (`fredgraph.csv`) + honest `DEMO · Offline Sample` fallback, avoiding fragile scraping or paid economic-calendar APIs.
2. **Zero-Scroll Desktop Layout (`~720–780px` usable canvas height)**:
   - **Single slim top toolbar (`~40px`)**: Merges title (`U.S. Macro Economy`), `FRED · Official` / `DEMO` badge, category filter pills (`All | Inflation | Labor | Rates | Growth`), sync time, `Refresh`, and `Chart` back button onto one row.
   - **Compact 3-Pillar Macro Pulse Strip (`~68px`)**: Three side-by-side cards for **Stocks (Equities)**, **USD**, and **Bonds** showing the weighted net stance (`Tailwind`, `Mild Tailwind`, `Mixed`, `Mild Headwind`, `Headwind`), indicator vote tallies (`↑ · — · ↓`), and an auto-generated 1-line top-driver summary across all 12 loaded indicators.
   - **Full-Width 12-Row Scorecard Table (`~42–45px` per row, collapsed by default)**:
     - Columns: `Indicator` · `Previous` · `Actual` · `Change / Growth %` · `Stocks` · `USD` · `Bonds` · `Meaning`
     - Fits all 12 rows cleanly above the fold on standard desktop screens (`1280×800`, `1440×900`, `1920×1080`) with **zero window scrolling** in the default collapsed state.
   - **Click-to-Expand Inline Inspector Drawer**: Clicking any indicator row toggles a compact 2-column inline drawer directly beneath that row (one expanded row at a time; collapses back to zero-scroll when clicked again):
     - *Left*: Plain-English definition, the exact deterministic `ruleTrace` that fired, recent 5 official releases mini-table, and official FRED link.
     - *Right*: Slim (`~170px` height) `MacroHistoryChart` with `1Y | 5Y | 10Y | MAX` horizon toggles.
3. **Smart Unit-Aware Change & Relative Growth %**:
   - Displays period-over-period delta (`+0.2 pp`, `+47K`, `-8K`, `+2.4 pts`) **and** secondary relative growth `%` (`(actual - previous) / |previous| × 100%`, e.g. `+7.4%`) whenever `previous !== 0` and `actual` & `previous` share the same sign.
   - Cleanly omits relative `%` when `previous === 0` or when a series crosses zero (e.g. `10Y–2Y Spread` or `Real GDP` flipping sign) to prevent misleading math.
4. **Deterministic Conditional Evaluation Engine (`src/core/analytics/macroEvaluation.ts`)**:
   - Pure, headless, Zod-validated rule engine combining **Direction (`Actual vs. Previous`) + Regime Thresholds + Noise Deadband** for every indicator.
   - Produces per-indicator `Stocks / USD / Bonds` verdicts (`tailwind | neutral | headwind`), short `regimeLabel`, concise 1-line `takeaway`, transparent `ruleTrace`, and the top-level weighted `MacroPulseSummary`.

### 1.2 Architectural Invariants Check
- [x] **Zero DOM/UI imports in `src/core/`**: `src/core/schemas/macro.ts`, `src/core/analytics/macroMetrics.ts`, `src/core/analytics/macroEvaluation.ts`, `src/core/providers/*Macro*.ts`, and `src/core/stores/macroStore.ts` import ONLY `zod`, `zustand/vanilla`, and internal `src/core/` modules — zero `react`, `react-dom`, `lightweight-charts`, or browser DOM globals.
  - **Guard for `architecture-boundaries.test.ts`**: Do **NOT** use the identifiers `window`, `document`, `localStorage`, or `HTMLElement` anywhere in non-comment code inside `src/core/**` (use `horizon`, `period`, `csvText`, etc.).
- [x] **All external data flows through `MacroDataProvider` ports**: UI components in `src/features/info/` MUST NEVER call `fetch()`. All FRED CSV data continues flowing through `FredMacroProvider` → `ResilientMacroDataProvider` → `CachedMacroDataProvider`, validated by `MacroSeriesSnapshotSchema`.
- [x] **FRED proxy security allowlist synced across all 3 runtimes**: Updating the catalog updates `ALLOWED_FRED_SERIES_IDS` in `src/core/schemas/macro.ts` (auto-imported by `vite.config.ts`), `api/macro.mjs` (Vercel serverless), and `scripts/prod-server.mjs` (standalone Node server). No open proxy / SSRF.
- [x] **Chart overlay & persistence invariants untouched**: `ChartAnnotationSchema`, `ChartOverlayPlugin`, `OverlayCanvas`, `StorageRepository`, `UserPreferencesSchema`, and Firebase Cloud Sync remain untouched. Macro observations remain logical `{ date, timestamp, value }` coordinates projected at render time.

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Updated Macro Domain Schemas & 12-Indicator Catalog (`src/core/schemas/macro.ts`) — `[MODIFY]`

Extend `MacroIndicatorIdSchema`, `MacroTransformSchema`, `MacroFrequencySchema`, `MacroUnitSchema`, `MacroIndicatorDefinitionSchema`, and `MacroSeriesSnapshotSchema`, and add the deterministic signal evaluation schemas:

```typescript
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
  'yoy_percent',     // ((curr - yearAgo) / yearAgo) * 100
  'mom_diff',        // curr - prev (e.g. Nonfarm Payrolls monthly net change in K)
  'mom_percent',     // ((curr - prev) / prev) * 100 (e.g. Retail Sales MoM %)
  'scale_thousands', // curr / 1000 (e.g. Initial Jobless Claims raw persons -> thousands)
  'scale_millions',  // curr / 1000 (retained for utility completeness)
  'raw',             // Already published in final display unit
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
  'percent',           // e.g. "2.7%", delta "+0.2 pp"
  'percentage_points', // e.g. "+0.24%" (signed), delta "+0.08 pp"
  'thousands',         // e.g. "+227K" (signed net change), delta "+47K"
  'thousands_count',   // e.g. "215K" (unsigned level), delta "-8K"
  'index',             // e.g. "71.6" (unsigned index), delta "+2.4 pts"
  'millions',          // e.g. "168.5M" (retained for utility completeness)
]);
export type MacroUnit = z.infer<typeof MacroUnitSchema>;

export const MacroPulseWeightSchema = z.union([z.literal(1), z.literal(2)]);
export type MacroPulseWeight = z.infer<typeof MacroPulseWeightSchema>;

export const MacroAssetPillarSchema = z.enum(['stocks', 'usd', 'bonds']);
export type MacroAssetPillar = z.infer<typeof MacroAssetPillarSchema>;

export const MacroImpactStanceSchema = z.enum(['tailwind', 'neutral', 'headwind']);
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
```

Add `pulseWeight: MacroPulseWeightSchema` to `MacroIndicatorDefinitionSchema` and `relativeChangePercent: z.number().finite().nullable()` to `MacroSeriesSnapshotSchema`.

#### Canonical 12-Indicator Catalog (`MACRO_INDICATOR_CATALOG`)

Ordered cleanly by category (`Rates`, `Inflation`, `Labor`, `Growth` — with the daily-updated Treasury series first in `All` view so users immediately see live daily movers at the top, followed by monthly/weekly/quarterly releases):

| # | `id` | `fredSeriesId` | `shortName` | `category` | `agency` | `frequency` | `transform` | `unit` | `chartStyle` | `decimals` | `pulseWeight` | `referenceLine` | `deltaSemantic` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `TREASURY_10Y` | `DGS10` | `10Y Treasury Yield` | `rates` | `Treasury` | `daily` | `raw` | `percent` | `line` | `2` | `2` | `null` | `neutral` |
| 2 | `YIELD_SPREAD_10Y2Y` | `T10Y2Y` | `10Y–2Y Spread` | `rates` | `Treasury` | `daily` | `raw` | `percentage_points` | `line` | `2` | `1` | `{ value: 0, label: '0% Inversion' }` | `sign_colored` |
| 3 | `FED_FUNDS_RATE` | `FEDFUNDS` | `Fed Funds Rate` | `rates` | `Fed` | `monthly` | `raw` | `percent` | `line` | `2` | `2` | `null` | `neutral` |
| 4 | `CPI_YOY` | `CPIAUCSL` | `CPI Inflation (YoY)` | `inflation` | `BLS` | `monthly` | `yoy_percent` | `percent` | `line` | `1` | `2` | `{ value: 2.0, label: 'Fed 2% Target' }` | `neutral` |
| 5 | `CORE_PCE_YOY` | `PCEPILFE` | `Core PCE (YoY)` | `inflation` | `BEA` | `monthly` | `yoy_percent` | `percent` | `line` | `1` | `2` | `{ value: 2.0, label: 'Fed 2% Target' }` | `neutral` |
| 6 | `PPI_YOY` | `PPIFIS` | `PPI Inflation (YoY)` | `inflation` | `BLS` | `monthly` | `yoy_percent` | `percent` | `line` | `1` | `1` | `{ value: 2.0, label: '2% Baseline' }` | `neutral` |
| 7 | `UNEMPLOYMENT_RATE` | `UNRATE` | `Unemployment Rate` | `labor` | `BLS` | `monthly` | `raw` | `percent` | `line` | `1` | `2` | `null` | `neutral` |
| 8 | `NONFARM_PAYROLLS_MOM` | `PAYEMS` | `Nonfarm Payrolls` | `labor` | `BLS` | `monthly` | `mom_diff` | `thousands` | `bar` | `0` | `2` | `{ value: 0, label: '0 Jobs' }` | `sign_colored` |
| 9 | `INITIAL_JOBLESS_CLAIMS` | `ICSA` | `Initial Jobless Claims` | `labor` | `DOL` | `weekly` | `scale_thousands` | `thousands_count` | `line` | `0` | `1` | `{ value: 250, label: '250K Watch' }` | `neutral` |
| 10 | `REAL_GDP_GROWTH` | `A191RL1Q225SBEA` | `Real GDP Growth` | `growth` | `BEA` | `quarterly` | `raw` | `percent` | `bar` | `1` | `2` | `{ value: 0, label: '0% Growth' }` | `sign_colored` |
| 11 | `RETAIL_SALES_MOM` | `RSAFS` | `Retail Sales (MoM)` | `growth` | `Census` | `monthly` | `mom_percent` | `percent` | `bar` | `1` | `2` | `{ value: 0, label: '0% Flat' }` | `sign_colored` |
| 12 | `CONSUMER_SENTIMENT` | `UMCSENT` | `Consumer Sentiment` | `growth` | `UMich` | `monthly` | `raw` | `index` | `line` | `1` | `1` | `{ value: 85, label: 'Long-Run Avg' }` | `neutral` |

> **Verified Official FRED Raw Units**:
> - `PPIFIS`: Index Nov 2009 = 100 (Monthly, SA) → `yoy_percent`
> - `ICSA`: Number of individual claims (Weekly, SA, e.g. `223000`) → `scale_thousands` (`223K`)
> - `RSAFS`: Millions of Dollars (Monthly, SA) → `mom_percent` (`+0.4%`)
> - `UMCSENT`: Index 1966:Q1 = 100 (Monthly, NSA) → `raw` (`71.6`)

---

### 2.2 Updated Transforms, Relative Growth %, & Formatting (`src/core/analytics/macroMetrics.ts`) — `[MODIFY]`

Add the following deterministic helpers and extensions:

1. **`applyMacroTransform` extensions**:
   - `'mom_percent'`: For each `i >= 1`, if `prev.value > 0`, compute `Number((((curr.value - prev.value) / prev.value) * 100).toFixed(6))`.
   - `'scale_thousands'`: For each point, compute `Number((p.value / 1000).toFixed(3))`.
2. **`computeRelativeGrowthPercent(latestValue: number, previousValue: number | null): number | null`**:
   - Returns `null` if `previousValue === null || previousValue === 0`.
   - Returns `null` if `latestValue` and `previousValue` have opposite signs (`(latestValue > 0 && previousValue < 0) || (latestValue < 0 && previousValue > 0)`), avoiding misleading sign-flip percentages.
   - Otherwise returns `Number((((latestValue - previousValue) / Math.abs(previousValue)) * 100).toFixed(2))`.
3. **`buildMacroSeriesSnapshot`**:
   - Computes and populates `relativeChangePercent: computeRelativeGrowthPercent(latest.value, previous?.value ?? null)` in the returned Zod-validated `MacroSeriesSnapshot`.
4. **Formatting updates**:
   - `formatMacroValue`:
     - `'thousands_count'` → unsigned `${formattedNum}K` (e.g. `223K`)
     - `'index'` → unsigned `${formattedNum}` (e.g. `71.6`)
   - `formatMacroDelta`:
     - `'thousands_count'` → signed `${formattedNum}K` (e.g. `-8K`, `+12K`)
     - `'index'` → signed `${formattedNum} pts` (e.g. `+2.4 pts`, `-1.8 pts`)
   - `formatRelativeGrowthPercent(pct: number): string`:
     - Returns signed 1-decimal percentage string using zero-normalized formatting (e.g., `+7.4%`, `-3.2%`, `0.0%`).
   - `formatMacroPeriod`:
     - `'weekly'` → `${monthLabel} ${day}, ${year}` (compact, same as `'daily'`).

---

### 2.3 Deterministic Conditional Signal Engine (`src/core/analytics/macroEvaluation.ts`) — `[NEW]`

Pure, zero-side-effect headless module exporting:
- `evaluateMacroIndicator(definition: MacroIndicatorDefinition, snapshot: MacroSeriesSnapshot): MacroIndicatorEvaluation`
- `computeMacroPulseSummary(seriesById: Partial<Record<MacroIndicatorId, MacroSeriesSnapshot>>): MacroPulseSummary`

#### Noise Deadbands & Direction Helper
```typescript
function classifyDirection(delta: number | null, deadband: number): MacroDirection {
  if (delta === null || Math.abs(delta) < deadband) return 'flat';
  return delta > 0 ? 'rising' : 'falling';
}
```

#### Exact Conditional Rule Matrix (All 12 Indicators)

| Indicator(s) | Deadband | Condition Branch (evaluated top-to-bottom) | Regime Label | Stocks | USD | Bonds | Plain-English Takeaway |
|---|---|---|---|---|---|---|---|
| **`CPI_YOY`**, **`CORE_PCE_YOY`**, **`PPI_YOY`** | `0.1` pp | `actual > 2.2 && dir === 'rising'` | `Re-accelerating` | `headwind` | `tailwind` | `headwind` | Hotter inflation keeps Fed hawkish — pressures stocks & bonds, lifts USD. |
| | | `actual > 2.2 && dir === 'falling'` | `Disinflation` | `tailwind` | `headwind` | `tailwind` | Cooling inflation opens room for rate cuts — tailwind for stocks & bonds. |
| | | `actual > 2.2 && dir === 'flat'` | `Sticky Above 2%` | `headwind` | `tailwind` | `headwind` | Inflation stuck above 2% target — limits Fed easing and supports USD. |
| | | `actual < 1.0 && dir !== 'rising'` | `Deflation Risk` | `headwind` | `headwind` | `tailwind` | Very low inflation flags weak demand — safe-haven tailwind for bonds. |
| | | `actual > 1.8 && dir === 'rising'` | `Ticking Up` | `neutral` | `tailwind` | `headwind` | Inflation edging up near 2% target — mild lift to yields and USD. |
| | | *(else)* | `Near Target` | `tailwind` | `neutral` | `tailwind` | Inflation aligned with 2% goal — constructive backdrop for risk assets. |
| **`UNEMPLOYMENT_RATE`** | `0.1` pp | `actual >= 4.8 \|\| (actual >= 4.3 && dir === 'rising')` | `Labor Softening` | `headwind` | `headwind` | `tailwind` | Rising joblessness signals downturn risk — hurts stocks & USD, bids bonds. |
| | | `dir === 'falling' && actual < 4.8` | `Tightening Labor` | `tailwind` | `tailwind` | `headwind` | Falling unemployment shows resilient hiring — supports stocks & USD. |
| | | `dir === 'rising' && actual < 4.3` | `Mild Cooling` | `neutral` | `headwind` | `tailwind` | Slight uptick from tight labor eases wage heat — mild bond tailwind. |
| | | *(else)* | `Steady Labor` | `tailwind` | `neutral` | `neutral` | Stable unemployment supports household income without overheating. |
| **`NONFARM_PAYROLLS_MOM`** | `20` K | `actual < 0` | `Job Losses` | `headwind` | `headwind` | `tailwind` | Net job contraction flags recession risk — bearish stocks & USD, bids bonds. |
| | | `actual < 100` | `Slow Hiring` | `headwind` | `headwind` | `tailwind` | Sub-100K job gains signal cooling economy — favors bonds over USD. |
| | | `actual > 250 && dir === 'rising'` | `Hot Hiring` | `neutral` | `tailwind` | `headwind` | Surging payrolls lift USD & yields, but risk keeping Fed hawkish. |
| | | `dir === 'falling'` | `Moderating Jobs` | `tailwind` | `headwind` | `tailwind` | Healthy but cooling job growth — Goldilocks balance for stocks & bonds. |
| | | *(else)* | `Solid Hiring` | `tailwind` | `tailwind` | `headwind` | Solid job creation backs earnings & USD while lifting Treasury yields. |
| **`INITIAL_JOBLESS_CLAIMS`** | `8` K | `actual >= 300 \|\| (actual >= 250 && dir === 'rising')` | `Layoff Spike` | `headwind` | `headwind` | `tailwind` | Elevated jobless claims warn of rising layoffs — safe-haven bid for bonds. |
| | | `actual < 250 && dir === 'falling'` | `Low Layoffs` | `tailwind` | `tailwind` | `headwind` | Declining weekly claims confirm firm labor demand — supports stocks & USD. |
| | | `actual < 250 && dir === 'rising'` | `Claims Edging Up` | `neutral` | `headwind` | `tailwind` | Claims rising within healthy range — eases wage heat, supports bonds. |
| | | *(else)* | `Steady Claims` | `tailwind` | `neutral` | `neutral` | Contained weekly layoffs keep consumer income momentum steady. |
| **`FED_FUNDS_RATE`** | `0.05` pp | `dir === 'rising'` | `Rate Hike` | `headwind` | `tailwind` | `headwind` | Higher Fed policy rate tightens liquidity — lifts USD, pressures stocks & bonds. |
| | | `dir === 'falling'` | `Rate Cut` | `tailwind` | `headwind` | `tailwind` | Fed easing lowers borrowing costs — tailwind for stocks & bonds, softer USD. |
| | | `actual >= 4.0` | `Restrictive Hold` | `headwind` | `tailwind` | `neutral` | Rate held in restrictive territory — sustains USD yield advantage. |
| | | `actual < 2.0` | `Accommodative Hold` | `tailwind` | `headwind` | `neutral` | Low policy rate keeps financial conditions loose — supports equities. |
| | | *(else)* | `Neutral Hold` | `neutral` | `neutral` | `neutral` | Fed on hold near neutral — minimal policy surprise across markets. |
| **`TREASURY_10Y`** | `0.05` pp | `dir === 'rising'` | `Yields Rising` | `headwind` | `tailwind` | `headwind` | Rising 10Y yield lifts discount rates & USD while pressuring bond prices. |
| | | `dir === 'falling'` | `Yields Easing` | `tailwind` | `headwind` | `tailwind` | Falling 10Y yield eases equity valuation pressure & boosts bond prices. |
| | | `actual >= 4.5` | `Elevated Yield` | `headwind` | `tailwind` | `neutral` | 10Y yield stuck above 4.5% — ongoing valuation headwind for stocks. |
| | | *(else)* | `Stable Yield` | `neutral` | `neutral` | `neutral` | Contained 10Y yield keeps cross-asset discount rates steady. |
| **`YIELD_SPREAD_10Y2Y`** | `0.05` pp | `actual < 0 && dir === 'falling'` | `Deepening Inversion` | `headwind` | `neutral` | `tailwind` | Deepening curve inversion flashes recession warning — favors long Treasuries. |
| | | `actual < 0` | `Inverted Curve` | `headwind` | `neutral` | `tailwind` | Inverted 10Y–2Y curve signals tight policy & late-cycle caution for stocks. |
| | | `previous !== null && previous < 0` | `Un-inverting` | `neutral` | `neutral` | `neutral` | Curve crossing back above 0% — watch labor data closely for cycle turn. |
| | | `dir === 'rising'` | `Steepening Curve` | `tailwind` | `tailwind` | `headwind` | Positive steepening curve reflects expansion — favors stocks over bonds. |
| | | *(else)* | `Positive Curve` | `tailwind` | `neutral` | `neutral` | Normal upward-sloping yield curve supports credit creation & equities. |
| **`REAL_GDP_GROWTH`** | `0.2` pp | `actual < 0` | `Contraction` | `headwind` | `headwind` | `tailwind` | Negative real GDP signals economic contraction — hurts stocks & USD, bids bonds. |
| | | `actual < 1.5` | `Sluggish Growth` | `headwind` | `headwind` | `tailwind` | Sub-1.5% growth signals stall-speed risk — favors defensive bonds. |
| | | `dir === 'falling'` | `Moderating Growth` | `tailwind` | `neutral` | `tailwind` | Solid expansion cooling gently — constructive soft-landing backdrop. |
| | | *(else)* | `Expansion` | `tailwind` | `tailwind` | `headwind` | Healthy GDP growth backs corporate earnings & USD while pressuring bonds. |
| **`RETAIL_SALES_MOM`** | `0.15` pp | `actual < -0.15` | `Spending Drop` | `headwind` | `headwind` | `tailwind` | Contracting retail sales signal weak demand — bids bonds, pressures USD. |
| | | `actual >= 0.3 && dir !== 'falling'` | `Strong Consumer` | `tailwind` | `tailwind` | `headwind` | Brisk retail spending powers GDP — bullish stocks & USD, lifts yields. |
| | | `actual >= 0 && dir === 'falling'` | `Cooling Spending` | `neutral` | `headwind` | `tailwind` | Positive but slower spending eases inflation heat — supportive for bonds. |
| | | *(else)* | `Steady Consumer` | `tailwind` | `neutral` | `neutral` | Modest retail growth keeps consumption steady without overheating. |
| **`CONSUMER_SENTIMENT`** | `1.5` pts | `actual < 65 && dir !== 'rising'` | `Weak Confidence` | `headwind` | `headwind` | `tailwind` | Depressed consumer mood clouds spending outlook — defensive bid for bonds. |
| | | `dir === 'rising'` | `Improving Mood` | `tailwind` | `tailwind` | `headwind` | Rising household optimism supports discretionary spending & risk appetite. |
| | | `dir === 'falling'` | `Fading Mood` | `headwind` | `headwind` | `tailwind` | Slipping consumer sentiment signals cautious spending — mild bond tailwind. |
| | | *(else)* | `Steady Mood` | `neutral` | `neutral` | `neutral` | Stable household sentiment implies unchanged consumption momentum. |

Each evaluation populates `ruleTrace` with the exact numbers and threshold that matched, e.g.:
`"CPI YoY 2.7% (> 2.2% target) · Δ -0.2 pp (≤ -0.1 pp deadband) → Disinflation"`

#### Weighted Macro Pulse Aggregation (`computeMacroPulseSummary`)
For each pillar (`stocks`, `usd`, `bonds`) across all loaded snapshots in `MACRO_INDICATOR_CATALOG`:
- `weightedScore += weight * (stance === 'tailwind' ? 1 : stance === 'headwind' ? -1 : 0)`
- `maxWeight += weight` (`20` when all 12 indicators are loaded; `5` per category)
- `ratio = maxWeight > 0 ? weightedScore / maxWeight : 0`
- Stance classification:
  - `ratio >= 0.35` → `'Tailwind'` (`tone: 'bullish'`)
  - `ratio >= 0.12` → `'Mild Tailwind'` (`tone: 'bullish'`)
  - `ratio <= -0.35` → `'Headwind'` (`tone: 'bearish'`)
  - `ratio <= -0.12` → `'Mild Headwind'` (`tone: 'bearish'`)
  - Otherwise → `'Mixed'` (`tone: 'neutral'`)
- `driverSummary`:
  - Collect up to 2 highest-weight agreeing indicators (matching dominant side, or top tailwind & headwind if `Mixed`) plus up to 1 highest-weight opposing indicator, formatting cleanly:
    - Dominant bullish/bearish with offset: `"Led by CPI YoY & Real GDP; offset by 10Y Yield"`
    - Dominant with no offset: `"Led by CPI YoY & Real GDP"`
    - Mixed: `"Tailwinds (CPI YoY) balanced by headwinds (10Y Yield)"`
    - No data: `"Awaiting macro releases"`

---

### 2.4 Updated Demo Provider & Headless Store (`src/core/`)

1. **`DeterministicDemoMacroProvider.ts` (`[MODIFY]`)**:
   - Remove `CIVILIAN_LABOR_FORCE` and `LABOR_FORCE_PARTICIPATION` cases.
   - Add realistic 15-year deterministic raw series for:
     - `PPI_YOY` (`PPIFIS`): 192 monthly index points (Nov 2009 = 100 baseline → ~144–148 by 2025, simulating 2021–2022 surge and 2023–2025 disinflation).
     - `INITIAL_JOBLESS_CLAIMS` (`ICSA`): 780 weekly raw person counts (`200_000–350_000` typical range with 2020 spike, stabilizing ~`215_000–230_000`, so `scale_thousands` yields `215K–230K`).
     - `RETAIL_SALES_MOM` (`RSAFS`): 181 monthly millions-of-dollars raw levels (~`360_000` → ~`725_000`, with 2020 dip/rebound and realistic `~0.1%–0.6%` MoM variations).
     - `CONSUMER_SENTIMENT` (`UMCSENT`): 180 monthly index readings (`50–100` range, recent ~`68–76`).

2. **`macroStore.ts` (`[MODIFY]`)**:
   - Add `expandedIndicatorId: MacroIndicatorId | null` (initial value: **`null`** so the scorecard opens collapsed and zero-scroll).
   - Add actions:
     - `toggleExpandedIndicator: (indicatorId: MacroIndicatorId) => void` (collapses if already expanded, otherwise expands `indicatorId` and syncs `selectedIndicatorId`).
     - `setExpandedIndicator: (indicatorId: MacroIndicatorId | null) => void`
   - Update `setSelectedCategory`: if `expandedIndicatorId` does not belong to the new category (when `category !== 'all'`), reset `expandedIndicatorId: null`.
   - Retain `selectedIndicatorId` + `setSelectedIndicator` for non-breaking store compatibility.

3. **`src/core/index.ts` (`[MODIFY]`)**:
   - Export `export * from './analytics/macroEvaluation';`.

4. **FRED Proxy Allowlists (`[MODIFY]`)**:
   - `api/macro.mjs` and `scripts/prod-server.mjs`: update `ALLOWED_FRED_SERIES_IDS` to the exact 12 FRED series IDs (`CPIAUCSL`, `PCEPILFE`, `PPIFIS`, `UNRATE`, `PAYEMS`, `ICSA`, `FEDFUNDS`, `DGS10`, `T10Y2Y`, `A191RL1Q225SBEA`, `RSAFS`, `UMCSENT`), removing `CLF16OV` and `CIVPART`.
   - (`vite.config.ts` already imports `ALLOWED_FRED_SERIES_IDS` dynamically from `./src/core/schemas/macro` — zero manual list duplication there.)

---

## 3. UI & Presentation Layer (`src/features/info/`)

### 3.1 Component Hierarchy & Zero-Scroll Visual Architecture

```text
InfoHubView (unchanged shell)
 └── MacroDashboardView [MODIFY]
      ├── Slim Unified Top Toolbar (~40px)
      │    ├── Landmark icon + "U.S. Macro Economy" + source badge (FRED · Official / DEMO)
      │    ├── Category Filter Pills: All (12) | Inflation (3) | Labor (3) | Rates (3) | Growth (3)
      │    └── Last-synced time + Refresh button + Chart back button
      ├── MacroPulseStrip [NEW] (~68px)
      │    ├── Pillar Card: Equities (Stocks) — net stance pill, ↑/—/↓ tally, 1-line driver summary
      │    ├── Pillar Card: USD — net stance pill, ↑/—/↓ tally, 1-line driver summary
      │    └── Pillar Card: Bonds — net stance pill, ↑/—/↓ tally, 1-line driver summary
      └── Full-Width Compact Scorecard Table (12 rows × ~42px, zero vertical scroll when collapsed)
           ├── Table Header: Indicator | Previous | Actual | Change / % | Stocks | USD | Bonds | Meaning
           └── Indicator Rows (`data-testid="macro-row-<ID>"`, clickable button/row)
                ├── Indicator cell: shortName + subtle meta (`BLS · Monthly · Mar 2025`) + chevron
                ├── Previous cell: formatted prior value (`font-mono`)
                ├── Actual cell: bold formatted latest value (`font-mono`, sign-colored where unambiguous)
                ├── Change / % cell: unit-aware delta (`+0.2 pp` / `+47K`) + subtle relative `%` (`+7.4%`) when non-null
                ├── Stocks / USD / Bonds cells: crisp directional pills (`↑ Tailwind` emerald, `— Neutral` slate, `↓ Headwind` rose)
                ├── Meaning cell: regime badge + concise 1-line plain-English takeaway (truncated cleanly with `title` tooltip)
                └── Expanded Inline Drawer (`data-testid="macro-expanded-drawer-<ID>"`, rendered ONLY when `expandedIndicatorId === def.id`)
                     ├── Left Column:
                     │    ├── Indicator full name + agency + FRED external link
                     │    ├── Plain-English description ("What it measures")
                     │    ├── Rule Trace box ("Why this signal fired": exact `evaluation.ruleTrace`)
                     │    └── Compact 5-row Recent Official Releases table (`data-testid="macro-recent-readings-table"`)
                     └── Right Column:
                          ├── Horizon Toggle Bar (`1Y | 5Y | 10Y | MAX`, `data-testid="macro-horizon-btn-*"`)
                          └── Compact `MacroHistoryChart` (`height={176}`, default `280` preserved as prop)
```

### 3.2 `MacroHistoryChart.tsx` (`[MODIFY]`)
- Add optional `height?: number` prop (default `280`, passed `176` by the inline expanded drawer in `MacroDashboardView`) so the SVG renders cleanly at `176px` without clipping labels or distorting aspect ratio (`ResizeObserver`-measured 1:1 viewBox, zero `preserveAspectRatio="none"`).

### 3.3 `MacroPulseStrip.tsx` (`[NEW]`)
- Presentational component under `src/features/info/MacroPulseStrip.tsx`.
- Props: `{ pulse: MacroPulseSummary }`.
- Renders `data-testid="macro-pulse-strip"` with 3 equal columns (`grid-cols-1 md:grid-cols-3 gap-2.5`):
  - `data-testid="macro-pulse-stocks"`, `data-testid="macro-pulse-usd"`, `data-testid="macro-pulse-bonds"`.
  - Each card displays pillar title, weighted stance badge (`Tailwind` / `Mild Tailwind` in emerald, `Mixed` in slate, `Mild Headwind` / `Headwind` in rose), compact tally (`X↑ · Y— · Z↓`), and single-line `driverSummary`.

### 3.4 Zero-Scroll Layout Guardrails
- `MacroDashboardView` outer container: `flex flex-1 min-h-0 flex-col overflow-hidden bg-slate-950`.
- Scorecard table wrapper: `flex-1 min-h-0 overflow-y-auto` so:
  - In the default collapsed state (12 rows at `~38–42px` each), total content height (`40 + 68 + 30 + 12*40 + 24 ≈ 642px`) fits **completely inside a standard `720–780px` desktop canvas with zero scrolling**.
  - When a user clicks a row to open its inline drawer (or views on a smaller laptop/mobile screen), only the table region scrolls gracefully without clipping the top bar or Macro Pulse strip.
- Keyboard accessibility: each row is keyboard-focusable (`Enter` / `Space` toggles expansion) with `aria-expanded={isExpanded}`.

---

## 4. Ordered File Manifest

Execute strictly in dependency order (zero-dependency schemas → analytics → providers → proxies → store → UI → tests):

1. `[MODIFY]` `src/core/schemas/macro.ts` — Update to the 12-indicator `3 × 4` catalog (`PPI_YOY`, `INITIAL_JOBLESS_CLAIMS`, `RETAIL_SALES_MOM`, `CONSUMER_SENTIMENT`; remove `CIVILIAN_LABOR_FORCE`, `LABOR_FORCE_PARTICIPATION`), add `'weekly'`, `'mom_percent'`, `'scale_thousands'`, `'thousands_count'`, `'index'`, `pulseWeight`, `relativeChangePercent`, and the deterministic evaluation/pulse Zod schemas.
2. `[MODIFY]` `src/core/analytics/macroMetrics.ts` — Implement `'mom_percent'` & `'scale_thousands'` transforms, `computeRelativeGrowthPercent`, `formatRelativeGrowthPercent`, `'thousands_count'` / `'index'` formatting, and `'weekly'` period formatting; wire `relativeChangePercent` into `buildMacroSeriesSnapshot`.
3. `[NEW]` `src/core/analytics/macroEvaluation.ts` — Implement pure deterministic conditional rule engine (`evaluateMacroIndicator`, `computeMacroPulseSummary`) covering all 12 indicators with direction + regime thresholds + noise deadbands and Zod validation.
4. `[MODIFY]` `src/core/providers/DeterministicDemoMacroProvider.ts` — Replace dropped labor demo generators with realistic 15-year deterministic raw data for `PPI_YOY`, `INITIAL_JOBLESS_CLAIMS`, `RETAIL_SALES_MOM`, and `CONSUMER_SENTIMENT`.
5. `[MODIFY]` `src/core/stores/macroStore.ts` — Add `expandedIndicatorId` (default `null`), `toggleExpandedIndicator`, `setExpandedIndicator`, and category-change collapse sync.
6. `[MODIFY]` `src/core/index.ts` — Re-export `./analytics/macroEvaluation`.
7. `[MODIFY]` `api/macro.mjs` — Sync `ALLOWED_FRED_SERIES_IDS` to the 12 canonical FRED IDs.
8. `[MODIFY]` `scripts/prod-server.mjs` — Sync `ALLOWED_FRED_SERIES_IDS` to the 12 canonical FRED IDs.
9. `[MODIFY]` `src/features/info/MacroHistoryChart.tsx` — Support optional `height?: number` prop for compact inline drawer rendering (`176px`).
10. `[NEW]` `src/features/info/MacroPulseStrip.tsx` — Compact 3-pillar summary strip (`Stocks`, `USD`, `Bonds`).
11. `[MODIFY]` `src/features/info/MacroDashboardView.tsx` — Replace bulky master-detail split with the unified slim top bar, `MacroPulseStrip`, full-width 12-row compact scorecard table (Previous, Actual, Change/%, Stocks/USD/Bonds pills, Meaning), and on-click inline expandable drawer.
12. `[MODIFY]` `src/core/__tests__/macro-core.test.ts` — Update catalog count (`12`, `3 × 4` balance), test new transforms (`mom_percent`, `scale_thousands`), relative growth `%` (including zero-crossing guard), `expandedIndicatorId` store toggle, and full deterministic signal engine coverage (`evaluateMacroIndicator` & `computeMacroPulseSummary`).
13. `[MODIFY]` `src/test/macro-proxy.test.ts` — Verify new allowlisted IDs (`PPIFIS`, `ICSA`, `RSAFS`, `UMCSENT`) are accepted and removed IDs (`CLF16OV`, `CIVPART`) are rejected with HTTP 400.
14. `[MODIFY]` `src/features/info/__tests__/macro-info-hub.test.tsx` — Update UI tests for the 12-row scorecard table, Macro Pulse strip, default-collapsed state, and inline drawer expansion (rule trace + compact chart + recent 5 releases + `Fed 2% Target` reference line).

---

## 5. Verification & Test Matrix

All checks MUST pass with zero errors before sign-off:

| # | Check / Test Suite | Target File | Assertions Required |
|---|---|---|---|
| **V1** | TypeScript strict check | `npm run typecheck` (`tsc --noEmit`) | Zero errors (`strict: true`, `noUncheckedIndexedAccess: true`). |
| **V2** | Architecture boundaries | `src/core/__tests__/architecture-boundaries.test.ts` | Zero React/UI/DOM imports or forbidden globals (`window`, `document`, `localStorage`, `HTMLElement`) in `src/core/**` including new `macroEvaluation.ts`. |
| **V3** | 12-indicator `3 × 4` catalog & weight balance | `src/core/__tests__/macro-core.test.ts` | Exactly 12 indicators; 3 per category (`inflation`, `labor`, `rates`, `growth`); each category sums to `pulseWeight === 5` (`totalWeight === 20`). |
| **V4** | New transforms & relative growth % | `src/core/__tests__/macro-core.test.ts` | `mom_percent` (`RSAFS`), `scale_thousands` (`ICSA`: `223000 → 223`, formatted `223K` unsigned), `index` (`UMCSENT`: `71.6`, delta `+2.4 pts`), `computeRelativeGrowthPercent` returns exact `%` for same-sign non-zero prior and `null` on `0` or sign-crossing (`-0.10 → +0.10`). |
| **V5** | Deterministic signal engine (all 12 indicators) | `src/core/__tests__/macro-core.test.ts` | Test regime/direction/deadband branches across Inflation (re-accelerating vs disinflation vs sticky vs target), Labor (softening, job losses, hot hiring, layoff spike), Rates (hike, cut, restrictive hold, inverted curve), Growth (contraction, expansion, spending drop, fading mood), plus deadband neutrality (e.g., `+0.02 pp` on 10Y yield evaluates `'flat'`). |
| **V6** | Macro Pulse weighted roll-up | `src/core/__tests__/macro-core.test.ts` | Verify `computeMacroPulseSummary` Zod validity, exact weighted score/counts, all 5 stance bands (`Tailwind` through `Headwind`), and non-empty `driverSummary`. |
| **V7** | Store inline expansion state | `src/core/__tests__/macro-core.test.ts` | `expandedIndicatorId` starts `null`; `toggleExpandedIndicator('CPI_YOY')` expands then collapses; switching category to `'rates'` collapses `'CPI_YOY'`. |
| **V8** | FRED proxy allowlist sync | `src/test/macro-proxy.test.ts` | `api/macro.mjs` and `scripts/prod-server.mjs` accept all 12 IDs (including `PPIFIS`, `ICSA`, `RSAFS`, `UMCSENT`) and reject removed/unknown IDs (`CLF16OV`, `CIVPART`, `../etc/passwd`) with HTTP 400. |
| **V9** | Scorecard UI & inline drawer SSR tests | `src/features/info/__tests__/macro-info-hub.test.tsx` | Renders `macro-pulse-strip` (`stocks`, `usd`, `bonds`), all 12 `macro-row-*` rows, zero expanded drawers by default; expanding `CPI_YOY` renders `macro-expanded-drawer-CPI_YOY`, rule trace, `Fed 2% Target` line, compact `MacroHistoryChart`, and 5 recent readings; expanding `NONFARM_PAYROLLS_MOM` renders bar chart. |
| **V10** | Full test suite & production build | `npm run test` & `npm run build` | 100% of Vitest suites pass and Vite production bundle builds cleanly. |
