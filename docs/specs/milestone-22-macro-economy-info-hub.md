# Vertical Slice Specification: Milestone 22 — Full-Window Macro Economy & Info Hub (`milestone-22-macro-economy-info-hub`)

## 1. Slice Scope & Architectural Invariants Check

### 1.1 Feature Goal & Minimalist Design Ethos
Add a dedicated, full-canvas **Macro Economy & Info Hub** workspace view inside MarketView—replacing the stock chart on demand—starting with **official US government macroeconomic indicators** (Inflation, Labor, Interest Rates, and Growth) and structured cleanly so a **Market News** tab can drop into the same hub in a future milestone with zero layout rework.

Key design decisions locked for v1:
1. **Full-Canvas Workspace Mode (`activeViewMode === 'macro'`)**:
   - Extends `WorkspaceViewMode` with `'macro'` alongside `'historical'` and `'daily_1d'`.
   - Toggled from a new **`Macro`** button in `TopHeaderBar` and keyboard shortcut `m`.
   - Keeps `TopHeaderBar` and `WatchlistSidebar` (respecting its normal collapsed/expanded state) visible; hides the stock-specific right `StockDetailSplitPanel` while in `'macro'` mode.
   - Zero-friction exit: clicking **`Macro`** again, pressing `m` or `Escape`, clicking any watchlist ticker, or clicking any timeframe (`1D`–`1Y`) returns immediately to the stock chart (`lastChartViewMode`, defaulting to `'historical'`).
   - Clicking `Info` (`i`) while in `'macro'` mode returns to the stock chart and opens `StockDetailSplitPanel`.
   - Clicking `Refresh` in `TopHeaderBar` while in `'macro'` mode refreshes macro indicators (`macroStore.getState().refreshAll()`).
2. **Curated 10-Indicator US Government Core Set (Derived Metrics Only)**:
   - Maximally minimalist: displays **investor-standard derived metrics only** (no Raw Index toggle) across 4 categories (`Inflation`, `Labor`, `Rates`, `Growth`):
     - **Inflation**: Headline CPI YoY % (`CPIAUCSL`), Core PCE YoY % (`PCEPILFE`)
     - **Labor**: Unemployment Rate (`UNRATE`), Nonfarm Payrolls Monthly Change (`PAYEMS`, MoM net change in `K`), Civilian Labor Force (`CLF16OV`, Millions), Labor Force Participation Rate (`CIVPART`, %)
     - **Rates**: Effective Federal Funds Rate (`FEDFUNDS`), 10-Year Treasury Yield (`DGS10`), 10Y–2Y Treasury Yield Spread (`T10Y2Y`)
     - **Growth**: Real GDP Growth QoQ Annualized % (`A191RL1Q225SBEA`)
   - Neutral directional delta styling for ambiguous macro metrics (e.g. rising CPI or Fed Funds is styled in neutral slate/sky rather than misleading "bullish green"), reserving emerald/rose coloring strictly for unambiguous sign-colored series (`T10Y2Y` positive vs. inverted, `PAYEMS` job gains vs. losses, `Real GDP` expansion vs. contraction).
3. **Zero-Key FRED Public CSV Data Pipeline + Honest Demo Fallback**:
   - Fetches official government series aggregated by St. Louis Fed (`https://fred.stlouisfed.org/graph/fredgraph.csv?id=<SERIES_ID>`) via a lightweight `/api/macro/fred` proxy (mirroring MarketView's `/api/yahoo/*` architecture in `vite.config.ts`, `scripts/prod-server.mjs`, and `api/macro.mjs` + `vercel.json`) with strict series-ID validation (no open proxy / SSRF).
   - Wraps `FredMacroProvider` inside `ResilientMacroDataProvider` → `DeterministicDemoMacroProvider` (for static-only hosts like GitHub Pages or offline usage) and `CachedMacroDataProvider` (1-hour TTL + in-flight deduplication).
   - Explicitly badges demo fallback data as `DEMO · Offline Sample` (`isEstimated: true`) in keeping with Milestone 21's honest-data invariant.
4. **Master-Detail Layout & Hub-Ready Extensibility**:
   - Category filter tabs (`All`, `Inflation`, `Labor`, `Rates`, `Growth`), scannable KPI Card Grid (latest derived value, prior-period delta, release period, agency tag, mini SVG sparkline), and an Interactive Detail Inspector (responsive 1:1 `ResizeObserver`-measured SVG line/bar chart with `1Y | 5Y | 10Y | MAX` horizon buttons, dashed reference lines such as `Fed 2% Target` / `0% Inversion`, hover crosshair readout, recent readings table, and concise official source description).
   - **Zero dead UI in v1**: No disabled "News — Coming Soon" tab is rendered. Instead, `src/features/info/` and `InfoHubSectionSchema` provide the clean container seam so the future News milestone adds a `'news'` section purely additively.
5. **Lazy Loading & Zero Sync Footprint**:
   - Macro data is **never fetched at app startup**; it lazy-loads only on first entry into `'macro'` mode.
   - Macro UI state (`selectedCategory`, `selectedIndicatorId`, `selectedHorizon`) and cached macro series are **ephemeral in-memory** and excluded from `IndexedDB`, `UserPreferencesSchema`, `WorkspaceBackupSchema`, and Firebase Cloud Sync (zero impact on the 150 KB cloud vault or dirty guard).

### 1.2 Architectural Invariants Check
- [x] **Zero DOM/UI imports in `src/core/`**: All macro schemas (`src/core/schemas/macro.ts`), CSV parsers and metric transformers (`src/core/analytics/macroMetrics.ts`), macro data providers (`src/core/providers/*Macro*.ts`), and headless store (`src/core/stores/macroStore.ts`) use only `zod`, `zustand/vanilla`, and injected `fetchImpl`—zero `react`, `react-dom`, `lightweight-charts`, or browser DOM globals.
  - **Guard for `architecture-boundaries.test.ts`**: Do **NOT** name any variable, parameter, or property `window`, `document`, `localStorage`, or `HTMLElement` inside `src/core/**` (use `horizon`, `range`, `csvText`, etc.).
- [x] **All external data flows through headless provider ports**: UI components in `src/features/info/` and `src/ui/` MUST NEVER call `fetch()`. All government macro data flows through `MacroDataProvider` wrapped by `ResilientMacroDataProvider` and `CachedMacroDataProvider`, validated with `MacroSeriesSnapshotSchema` before leaving the provider boundary.
- [x] **Logical chart coordinates & overlay contracts untouched**: Existing `ChartAnnotationSchema`, `ChartOverlayPlugin`, and `OverlayCanvas` are unmodified. Macro observations store logical `{ date, timestamp, value }` points (Unix seconds UTC + numeric value) and project to SVG viewport coordinates strictly at render time.
- [x] **StorageRepository & Cloud Sync isolation**: No new persisted collections or schema breaking changes to `StorageRepository`, `UserPreferencesSchema`, or `WorkspaceBackupSchema`.

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Workspace View Mode Extension (`src/core/schemas/market.ts`)
Update `WorkspaceViewModeSchema` to include `'macro'`:

```typescript
/**
 * Workspace view mode:
 * - 'historical': Full-width multi-day candlestick/price chart (1W, 1M, 3M, 6M, 1Y)
 * - 'daily_1d': Dedicated Latest Trading Day chart view
 * - 'macro': Full-canvas Macro Economy & Info Hub view (replaces stock chart)
 */
export const WorkspaceViewModeSchema = z.enum(['historical', 'daily_1d', 'macro']);
export type WorkspaceViewMode = z.infer<typeof WorkspaceViewModeSchema>;
```

### 2.2 Macro Domain Schemas & Catalog (`src/core/schemas/macro.ts`) — `[NEW]`

```typescript
import { z } from 'zod';

/**
 * Top-level section inside the Info Hub window.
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
  'UNEMPLOYMENT_RATE',
  'NONFARM_PAYROLLS_MOM',
  'CIVILIAN_LABOR_FORCE',
  'LABOR_FORCE_PARTICIPATION',
  'FED_FUNDS_RATE',
  'TREASURY_10Y',
  'YIELD_SPREAD_10Y2Y',
  'REAL_GDP_GROWTH',
]);
export type MacroIndicatorId = z.infer<typeof MacroIndicatorIdSchema>;

export const MacroTransformSchema = z.enum([
  'yoy_percent',    // ((curr - yearAgo) / yearAgo) * 100
  'mom_diff',       // curr - prev (e.g. Nonfarm Payrolls monthly net change in K)
  'scale_millions', // curr / 1000 (e.g. Civilian Labor Force thousands -> millions)
  'raw',            // Already published in final display unit
]);
export type MacroTransform = z.infer<typeof MacroTransformSchema>;

export const MacroFrequencySchema = z.enum(['daily', 'monthly', 'quarterly']);
export type MacroFrequency = z.infer<typeof MacroFrequencySchema>;

export const MacroUnitSchema = z.enum([
  'percent',           // e.g. "2.7%"
  'thousands',         // e.g. "+227K"
  'millions',          // e.g. "168.5M"
  'percentage_points', // e.g. "+0.24%"
]);
export type MacroUnit = z.infer<typeof MacroUnitSchema>;

export const MacroChartStyleSchema = z.enum(['line', 'bar']);
export type MacroChartStyle = z.infer<typeof MacroChartStyleSchema>;

export const MacroHorizonSchema = z.enum(['1Y', '5Y', '10Y', 'MAX']);
export type MacroHorizon = z.infer<typeof MacroHorizonSchema>;

export const MacroDeltaSemanticSchema = z.enum(['neutral', 'sign_colored']);
export type MacroDeltaSemantic = z.infer<typeof MacroDeltaSemanticSchema>;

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
  description: z.string().min(1),
  sourceUrl: z.string().url(),
  referenceLine: MacroReferenceLineSchema.nullable(),
  deltaSemantic: MacroDeltaSemanticSchema,
});
export type MacroIndicatorDefinition = z.infer<typeof MacroIndicatorDefinitionSchema>;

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
  /** Chronological ascending derived observations */
  points: z.array(MacroObservationSchema).min(1),
});
export type MacroSeriesSnapshot = z.infer<typeof MacroSeriesSnapshotSchema>;
```

#### Canonical 10-Indicator Catalog (`MACRO_INDICATOR_CATALOG`)
Export `MACRO_INDICATOR_CATALOG: readonly MacroIndicatorDefinition[]`, `MACRO_INDICATOR_BY_ID: Record<MacroIndicatorId, MacroIndicatorDefinition>`, and `ALLOWED_FRED_SERIES_IDS: ReadonlySet<string>` with these exact 10 entries:

| `id` | `fredSeriesId` | `shortName` | `category` | `agency` | `frequency` | `transform` | `unit` | `chartStyle` | `decimals` | `referenceLine` | `deltaSemantic` |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `CPI_YOY` | `CPIAUCSL` | `CPI Inflation (YoY)` | `inflation` | `BLS` | `monthly` | `yoy_percent` | `percent` | `line` | `1` | `{ value: 2.0, label: 'Fed 2% Target' }` | `neutral` |
| `CORE_PCE_YOY` | `PCEPILFE` | `Core PCE (YoY)` | `inflation` | `BEA` | `monthly` | `yoy_percent` | `percent` | `line` | `1` | `{ value: 2.0, label: 'Fed 2% Target' }` | `neutral` |
| `UNEMPLOYMENT_RATE` | `UNRATE` | `Unemployment Rate` | `labor` | `BLS` | `monthly` | `raw` | `percent` | `line` | `1` | `null` | `neutral` |
| `NONFARM_PAYROLLS_MOM` | `PAYEMS` | `Nonfarm Payrolls` | `labor` | `BLS` | `monthly` | `mom_diff` | `thousands` | `bar` | `0` | `{ value: 0, label: '0 Jobs' }` | `sign_colored` |
| `CIVILIAN_LABOR_FORCE` | `CLF16OV` | `Civilian Labor Force` | `labor` | `BLS` | `monthly` | `scale_millions` | `millions` | `line` | `2` | `null` | `neutral` |
| `LABOR_FORCE_PARTICIPATION` | `CIVPART` | `Labor Participation` | `labor` | `BLS` | `monthly` | `raw` | `percent` | `line` | `1` | `null` | `neutral` |
| `FED_FUNDS_RATE` | `FEDFUNDS` | `Fed Funds Rate` | `rates` | `Federal Reserve` | `monthly` | `raw` | `percent` | `line` | `2` | `null` | `neutral` |
| `TREASURY_10Y` | `DGS10` | `10Y Treasury Yield` | `rates` | `U.S. Treasury` | `daily` | `raw` | `percent` | `line` | `2` | `null` | `neutral` |
| `YIELD_SPREAD_10Y2Y` | `T10Y2Y` | `10Y–2Y Yield Spread` | `rates` | `U.S. Treasury` | `daily` | `raw` | `percentage_points` | `line` | `2` | `{ value: 0, label: '0% Inversion' }` | `sign_colored` |
| `REAL_GDP_GROWTH` | `A191RL1Q225SBEA` | `Real GDP Growth` | `growth` | `BEA` | `quarterly` | `raw` | `percent` | `bar` | `1` | `{ value: 0, label: '0% Growth' }` | `sign_colored` |

Each entry also includes a concise 1-sentence `description` and `sourceUrl: 'https://fred.stlouisfed.org/series/<fredSeriesId>'`.

---

### 2.3 Pure CSV Parsing, Metric Transforms & Formatting (`src/core/analytics/macroMetrics.ts`) — `[NEW]`

```typescript
export function parseFredCsv(csvText: string): MacroObservation[];
export function applyMacroTransform(
  rawPoints: readonly MacroObservation[],
  transform: MacroTransform
): MacroObservation[];
export function filterMacroPointsByHorizon(
  points: readonly MacroObservation[],
  horizon: MacroHorizon
): MacroObservation[];
export function buildMacroSeriesSnapshot(
  definition: MacroIndicatorDefinition,
  rawPoints: readonly MacroObservation[],
  source: 'fred' | 'demo',
  fetchedAt?: number
): MacroSeriesSnapshot;
export function formatMacroValue(
  value: number,
  unit: MacroUnit,
  decimals?: number,
  options?: { signed?: boolean }
): string;
export function formatMacroDelta(
  delta: number,
  unit: MacroUnit,
  decimals?: number
): string;
export function formatMacroPeriod(
  dateStr: string,
  frequency: MacroFrequency
): string;
```

**Exact Behavioral Rules**:
1. **`parseFredCsv(csvText)`**:
   - Handles both legacy (`DATE,<ID>`) and modern (`observation_date,<ID>`) FRED CSV headers (skips the first non-empty header line or any line not starting with `YYYY-MM-DD`).
   - Ignores blank lines, carriage returns (`\r\n`), and FRED missing-value placeholders (`.` or empty value or `NaN`).
   - Parses `YYYY-MM-DD` strictly as UTC midnight (`Date.UTC(y, m - 1, d) / 1000`).
   - Sorts ascending by `timestamp` and deduplicates by `date` (keeping the latest occurrence).
2. **`applyMacroTransform(rawPoints, transform)`**:
   - `'raw'`: returns sorted copy.
   - `'scale_millions'`: maps each `value` to `Number((value / 1000).toFixed(4))`.
   - `'mom_diff'`: for `i >= 1`, emits `rawPoints[i].value - rawPoints[i - 1].value` anchored to `rawPoints[i].date`/`timestamp`.
   - `'yoy_percent'`: builds a `Map<string, number>` of `YYYY-MM -> value`. For each observation `YYYY-MM-DD`, looks up `(YYYY - 1)-MM`; if present and `prior > 0`, emits `((curr - prior) / prior) * 100`. Drops leading observations without a 12-month prior baseline.
3. **`filterMacroPointsByHorizon(points, horizon)`**:
   - `'MAX'` returns all points.
   - `'1Y'`, `'5Y'`, `'10Y'` compute `cutoff = latest.timestamp - years * 366 * 86400` and return all points with `timestamp >= cutoff` (guaranteed to keep at least the last 2 points if `points.length >= 2` so sparklines/charts never collapse).
4. **`buildMacroSeriesSnapshot(...)`**:
   - Calls `applyMacroTransform`, throws a descriptive `Error` if zero derived points remain.
   - Sets `latest = points[points.length - 1]`, `previous = points.length >= 2 ? points[points.length - 2] : null`, `delta = previous ? latest.value - previous.value : null`, `isEstimated = source === 'demo'`.
   - Validates and returns `MacroSeriesSnapshotSchema.parse(...)`.
5. **Formatting**:
   - `formatMacroValue`:
     - `'percent'`: e.g. `2.7%` (or `+2.4%` when `signed: true` and `value > 0`).
     - `'percentage_points'`: signed by default (`+0.24%` / `-0.35%`).
     - `'thousands'`: signed by default (`+227K` / `-45K`).
     - `'millions'`: e.g. `168.50M`.
   - `formatMacroDelta`:
     - `'percent'` or `'percentage_points'`: `+0.1 pp` / `-0.2 pp` (or `0.0 pp`).
     - `'thousands'`: `+18K` / `-24K`.
     - `'millions'`: `+0.32M` / `-0.10M`.
   - `formatMacroPeriod`:
     - `'monthly'`: `2025-03-01` → `Mar 2025`
     - `'quarterly'`: `2025-01-01` → `Q1 2025` (`Math.floor((month - 1) / 3) + 1`)
     - `'daily'`: `2025-03-14` → `Mar 14, 2025`

---

### 2.4 Headless Macro Data Providers (`src/core/providers/`)

#### `src/core/providers/MacroDataProvider.ts` — `[NEW]`
```typescript
import type { MacroIndicatorId, MacroSeriesSnapshot } from '../schemas/macro';

export interface MacroDataProvider {
  readonly id: string;
  getSeries(indicatorId: MacroIndicatorId): Promise<MacroSeriesSnapshot>;
  getAllSeries(): Promise<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
}
```

#### `src/core/providers/FredMacroProvider.ts` — `[NEW]`
```typescript
export const FRED_PROXY_TIMEOUT_MS = 6000;

export type MacroTextFetcher = (url: string) => Promise<string>;

export function resetMacroProxyState(): void;

export class FredMacroProvider implements MacroDataProvider {
  public readonly id = 'fred';
  constructor(fetcher?: MacroTextFetcher);
  getSeries(indicatorId: MacroIndicatorId): Promise<MacroSeriesSnapshot>;
  getAllSeries(): Promise<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
}
```
- Default fetcher calls `/api/macro/fred?id=${def.fredSeriesId}` with `AbortController` timeout (`FRED_PROXY_TIMEOUT_MS = 6000`).
- **Status-aware static-host detection** (matching Milestone 21's `YahooFinanceProvider`):
  - Permanently latches `localMacroProxyDisabled = true` **ONLY** when `url.startsWith('/api/macro/')` and either `res.status === 404` or `contentType.includes('text/html')`.
  - Transient errors (`5xx`, timeout, network errors) throw **without** latching `localMacroProxyDisabled`, so a future manual Refresh recovers automatically.
- Rejects non-CSV HTML/JSON error responses before calling `parseFredCsv`.

#### `src/core/providers/DeterministicDemoMacroProvider.ts` — `[NEW]`
```typescript
export class DeterministicDemoMacroProvider implements MacroDataProvider {
  public readonly id = 'deterministic-demo-macro';
  constructor(anchorTimestampSec?: number);
  getSeries(indicatorId: MacroIndicatorId): Promise<MacroSeriesSnapshot>;
  getAllSeries(): Promise<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
}
```
- Deterministically generates realistic 15-year historical raw series for all 10 indicators (monthly ~180+ points, quarterly ~60 points, daily business-day series ~2,600 points or ~360 weekly-sampled daily points for 10Y/Spread so `1Y`, `5Y`, `10Y`, `MAX` are all richly populated), passes them through `buildMacroSeriesSnapshot(def, rawPoints, 'demo')` so `isEstimated === true` and transform logic is exercised identically in demo mode.

#### `src/core/providers/ResilientMacroDataProvider.ts` — `[NEW]`
```typescript
export class ResilientMacroDataProvider implements MacroDataProvider {
  constructor(primary: MacroDataProvider, fallback: MacroDataProvider);
  readonly id: string; // `${primary.id}+${fallback.id}`
  getSeries(indicatorId: MacroIndicatorId): Promise<MacroSeriesSnapshot>;
  getAllSeries(): Promise<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
}
```
- Maintains per-indicator `lastGoodSeries = new Map<MacroIndicatorId, MacroSeriesSnapshot>()`.
- `getAllSeries()` resolves all 10 indicators in parallel via `Promise.allSettled(MACRO_INDICATOR_CATALOG.map((def) => this.getSeries(def.id)))` so a single slow/failing FRED series degrades gracefully to `lastGoodSeries` or `fallback` without blanking the other 9 live series.

#### `src/core/providers/CachedMacroDataProvider.ts` — `[NEW]`
```typescript
export interface CachedMacroProviderOptions {
  /** Cache TTL in milliseconds (default: 3_600_000 = 1 hour) */
  seriesTtlMs?: number;
  now?: () => number;
}

export class CachedMacroDataProvider implements MacroDataProvider {
  constructor(inner: MacroDataProvider, options?: CachedMacroProviderOptions);
  readonly id: string;
  getSeries(indicatorId: MacroIndicatorId): Promise<MacroSeriesSnapshot>;
  getAllSeries(): Promise<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
  clearCache(): void;
}
```
- Deduplicates concurrent in-flight `getSeries(id)` and `getAllSeries()` calls.
- Serves cached snapshots while `now() < expiresAt`.
- `clearCache()` wipes cached entries so manual Refresh fetches fresh upstream data.

---

### 2.5 Headless Macro Store (`src/core/stores/macroStore.ts`) — `[NEW]`

```typescript
import { createStore, type StoreApi } from 'zustand/vanilla';

export interface MacroState {
  seriesById: Partial<Record<MacroIndicatorId, MacroSeriesSnapshot>>;
  selectedCategory: MacroCategory | 'all';
  selectedIndicatorId: MacroIndicatorId;
  selectedHorizon: MacroHorizon;
  isLoading: boolean;
  hasLoadedOnce: boolean;
  error: string | null;
  providerId: string;

  loadAll: (options?: { force?: boolean }) => Promise<void>;
  refreshAll: () => Promise<void>;
  setSelectedCategory: (category: MacroCategory | 'all') => void;
  setSelectedIndicator: (indicatorId: MacroIndicatorId) => void;
  setSelectedHorizon: (horizon: MacroHorizon) => void;
  setProvider: (provider: MacroDataProvider) => void;
}

export type MacroStore = StoreApi<MacroState>;

export function createMacroStore(provider: MacroDataProvider): MacroStore;
```

**Store Invariants**:
- Initial state: `selectedCategory: 'all'`, `selectedIndicatorId: 'CPI_YOY'`, `selectedHorizon: '5Y'`, `isLoading: false`, `hasLoadedOnce: false`, `error: null`.
- `loadAll({ force = false })`:
  - If `!force && get().hasLoadedOnce && Object.keys(get().seriesById).length > 0`, returns immediately (zero redundant fetches when switching back and forth between Chart and Macro).
  - Deduplicates concurrent `loadAll` invocations while `isLoading === true` (unless `force` clears cache first).
  - When `force === true` and `provider` exposes `clearCache()`, calls `clearCache()` before fetching.
  - Updates `seriesById`, `hasLoadedOnce: true`, `isLoading: false`, `error: null` (or sets `error` string on unexpected failure while keeping any previously loaded `seriesById`).
- `setSelectedCategory(category)`:
  - Updates `selectedCategory`.
  - If `category !== 'all'` and `MACRO_INDICATOR_BY_ID[get().selectedIndicatorId].category !== category`, automatically sets `selectedIndicatorId` to the first indicator in `MACRO_INDICATOR_CATALOG` matching `category` so the Detail Inspector always stays synchronized with the active category filter.

---

### 2.6 Server-Side Zero-Key FRED Proxy (`/api/macro/fred`)
Mirror MarketView's `/api/yahoo/*` proxy across all 3 server layers with **strict allowlist validation** (`ALLOWED_FRED_SERIES_IDS`: `CPIAUCSL`, `PCEPILFE`, `UNRATE`, `PAYEMS`, `CLF16OV`, `CIVPART`, `FEDFUNDS`, `DGS10`, `T10Y2Y`, `A191RL1Q225SBEA`) to prevent open-proxy abuse:

- Endpoint shape: `GET /api/macro/fred?id=<SERIES_ID>`
- Validation: Reject missing or non-allowlisted `id` with `HTTP 400 { error: 'Unsupported FRED series id' }`.
- Upstream target: `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}` with clean `User-Agent: Mozilla/5.0` and `Accept: text/csv,text/plain,*/*`.
- Caching: `3_600_000` ms (1 hour) in-memory cache + in-flight request deduplication + stale-if-error fallback (`X-MarketView-Cache: HIT | MISS | STALE`).
- Response headers: `Content-Type: text/csv; charset=utf-8` and `Cache-Control: s-maxage=3600, stale-while-revalidate=86400`.
- Implement in:
  1. `vite.config.ts` (`fredMacroApiPlugin()` alongside `yahooFinanceApiPlugin()`)
  2. `scripts/prod-server.mjs` (`handleMacroProxy` alongside `handleYahooProxy`)
  3. `api/macro.mjs` (`[NEW]`) + `vercel.json` rewrite `{ "source": "/api/macro/(.*)", "destination": "/api/macro.mjs?path=$1" }`

---

## 3. UI & Info Hub Layer (`src/features/info/`, `src/ui/`, `src/App.tsx`)

### 3.1 Component Tree (`src/features/info/`)

```text
InfoHubView (src/features/info/InfoHubView.tsx)
 └── MacroDashboardView (src/features/info/MacroDashboardView.tsx)
      ├── Header Strip (Title, FRED/DEMO Source Badge, Last Synced Time, Refresh & "← Chart" Buttons)
      ├── Category Filter Bar (All | Inflation | Labor | Rates | Growth)
      └── Master-Detail Content Area (flex-1 min-h-0 overflow-hidden)
           ├── Left / Top Scrollable Grid: MacroIndicatorCard[] (10 cards or filtered subset)
           │    ├── Short Name + Agency/Frequency pill ("BLS · Monthly")
           │    ├── Latest Derived Reading (bold monospace) + Period ("Mar 2025")
           │    ├── Delta Badge (neutral slate/sky OR sign-colored emerald/rose)
           │    └── Inline Mini Sparkline SVG (last 24–36 points)
           └── Right / Bottom Scrollable Detail Inspector: MacroDetailPanel
                ├── Indicator Title, Agency, Frequency, Official FRED External Link, 1-line Description
                ├── Key Stats Strip (Latest, Prior, Change, Horizon Range Min–Max)
                ├── Horizon Selector (1Y | 5Y | 10Y | MAX)
                ├── MacroHistoryChart (src/features/info/MacroHistoryChart.tsx)
                │    ├── ResizeObserver 1:1 viewBox SVG (NO preserveAspectRatio="none"; 760×280 fallback in Node/SSR)
                │    ├── Area/Line series OR Zero-anchored Bar series (per definition.chartStyle)
                │    ├── Optional dashed Reference Line ("Fed 2% Target", "0% Inversion", "0% Growth")
                │    ├── Y-axis min/max labels + X-axis date ticks
                │    └── Pointer hover vertical crosshair + formatted date/value readout pill
                └── Recent Official Readings Table (last 8 derived releases: Period | Value | Change)
```

#### Component Props & `data-testid` Contracts
1. **`InfoHubViewProps`** (`src/features/info/InfoHubView.tsx`):
   ```typescript
   export interface InfoHubViewProps {
     macroStore: MacroStore;
     onBackToChart: () => void;
   }
   ```
   - Root wrapper: `data-testid="info-hub-view"`, `className="flex flex-1 min-w-0 flex-col overflow-hidden bg-slate-950"`.
   - Uses `InfoHubSection` (`'economy'`) internally so future News adds a clean section switcher without changing `App.tsx`.

2. **`MacroDashboardViewProps`** (`src/features/info/MacroDashboardView.tsx`):
   - Subscribes to `macroStore` via `useStore`.
   - Renders loading skeleton/spinner (`data-testid="macro-loading-state"`) when `isLoading && Object.keys(seriesById).length === 0`.
   - Category pills: `data-testid="macro-category-all"`, `data-testid="macro-category-inflation"`, `data-testid="macro-category-labor"`, `data-testid="macro-category-rates"`, `data-testid="macro-category-growth"`.
   - Indicator cards: `data-testid={`macro-card-${def.id}`}`, `aria-pressed={isSelected}`.
   - Source badge: `data-testid="macro-source-badge"` showing `FRED · Official` when all loaded series have `source === 'fred'`, `FRED + DEMO` when mixed, or `DEMO · Offline Sample` when `source === 'demo'`.
   - Detail inspector: `data-testid="macro-detail-panel"`.
   - Horizon buttons: `data-testid={`macro-horizon-btn-${h}`}` (`1Y`, `5Y`, `10Y`, `MAX`).
   - Chart container: `data-testid="macro-history-chart"`.
   - Recent readings table: `data-testid="macro-recent-readings-table"`.
   - Back to chart button: `data-testid="macro-back-to-chart-btn"`.
   - Refresh button: `data-testid="macro-refresh-btn"`.

3. **Responsive Layout Behavior**:
   - On desktop (`xl:`): side-by-side split inside the full canvas — left scrollable KPI card grid (`xl:w-[46%] xl:max-w-[540px]`, 2 columns of compact cards) + right scrollable `MacroDetailPanel` (`flex-1`).
   - Below `xl`: stacked scrollable layout with `MacroDetailPanel` cleanly accessible below (or above) the compact KPI card grid so nothing ever clips or overflows horizontally.

### 3.2 Header, Shortcuts & Workspace Wiring (`TopHeaderBar.tsx`, `useWorkspaceShortcuts.ts`, `KeyboardShortcutsPopover.tsx`, `App.tsx`)

1. **`TopHeaderBar.tsx`**:
   - Add optional props:
     ```typescript
     onToggleMacroView?: () => void;
     onExitMacroToChart?: () => void;
     ```
   - Render **`Macro`** toggle button (`data-testid="toggle-macro-view-btn"`, `aria-pressed={activeViewMode === 'macro'}`, `title="Macro Economy & Info Hub (m)"`, `Landmark` icon from `lucide-react`) immediately to the left of the existing `Info` split panel button.
   - Active styling when `activeViewMode === 'macro'`: `border-emerald-500/50 bg-emerald-500/15 text-emerald-300` (consistent with `Info` button active state).
   - When `activeViewMode === 'macro'`, clicking the active ticker quote summary in the header calls `onExitMacroToChart?.()` so clicking the ticker returns directly to its chart.

2. **`useWorkspaceShortcuts.ts`**:
   - Add optional callbacks:
     ```typescript
     onToggleMacroView?: () => void;
     onExitMacroView?: () => void;
     ```
   - `m` (lowercase, non-editable, no modifiers): `e.preventDefault(); onToggleMacroView?.();`
   - `Escape`: if `activeViewMode === 'macro'`, call `onExitMacroView?.()` (alongside existing tool/selection clearing).
   - `s` and `t`: guard `if (activeViewMode === 'daily_1d' || activeViewMode === 'macro') return;` so drawing tools are never armed invisibly in macro mode.

3. **`KeyboardShortcutsPopover.tsx`**:
   - Add `{ keys: ['m'], description: 'Toggle Macro Economy window' }` to `MINIMALIST_SHORTCUT_CATEGORIES` under `Navigation & Watchlist`.

4. **`App.tsx`**:
   - Add `createConfiguredMacroProvider()`:
     - On static-only hosts (`isStaticHostingWithoutBackend() === true`), pass a throwing fetcher to `FredMacroProvider` (or return `CachedMacroDataProvider(new DeterministicDemoMacroProvider())` directly) so GitHub Pages emits zero `/api/macro/fred` 404 console errors.
     - Otherwise, wrap `new CachedMacroDataProvider(new ResilientMacroDataProvider(new FredMacroProvider(), new DeterministicDemoMacroProvider()), { seriesTtlMs: 3_600_000 })`.
   - Instantiate `macroStore = createMacroStore(createConfiguredMacroProvider())` inside `useMemo`.
   - Maintain `lastChartViewModeRef = useRef<'historical' | 'daily_1d'>('historical')`:
     - Update `lastChartViewModeRef.current` whenever `activeViewMode` is `'historical'` or `'daily_1d'`.
     - `handleToggleMacroView`: toggles between `'macro'` and `lastChartViewModeRef.current`.
     - `handleExitMacroView`: sets `activeViewMode` to `lastChartViewModeRef.current`.
     - `handleToggleSplitPanel`: if `activeViewMode === 'macro'`, exits macro to `lastChartViewModeRef.current` and opens split panel (`setIsSplitPanelOpen(true)`); otherwise toggles `isSplitPanelOpen`.
   - Lazy-load effect:
     ```typescript
     useEffect(() => {
       if (activeViewMode === 'macro') {
         void macroStore.getState().loadAll();
       }
     }, [activeViewMode, macroStore]);
     ```
   - In `WatchlistSidebar` `onSelectTicker` and `onAddTicker`: if `activeViewMode === 'macro'`, switch back to `lastChartViewModeRef.current`.
   - In `TopHeaderBar` `onRefresh`: if `activeViewMode === 'macro'`, call `void macroStore.getState().refreshAll()` instead of refreshing stock candles/quotes.
   - Main canvas rendering:
     - `activeViewMode === 'macro'` → `<InfoHubView macroStore={macroStore} onBackToChart={handleExitMacroView} />`
     - `activeViewMode === 'daily_1d'` → `<DailySessionSplitView ... />`
     - else (`'historical'`) → `<ChartContainer ... />`
   - Right split panel rendering:
     - `{isSplitPanelOpen && activeViewMode !== 'macro' && (<StockDetailSplitPanel ... />)}`

---

## 4. Ordered File Manifest

Execute strictly in dependency order (zero-dependency schemas → analytics → providers → store → exports → server proxies → UI → tests):

1. `[MODIFY]` `src/core/schemas/market.ts` — Extend `WorkspaceViewModeSchema` with `'macro'`.
2. `[NEW]` `src/core/schemas/macro.ts` — Add `InfoHubSectionSchema`, `MacroCategorySchema`, `MacroIndicatorIdSchema`, `MacroObservationSchema`, `MacroIndicatorDefinitionSchema`, `MacroSeriesSnapshotSchema`, `MACRO_INDICATOR_CATALOG` (10 US government series), `MACRO_INDICATOR_BY_ID`, and `ALLOWED_FRED_SERIES_IDS`.
3. `[NEW]` `src/core/analytics/macroMetrics.ts` — Pure `parseFredCsv`, `applyMacroTransform`, `filterMacroPointsByHorizon`, `buildMacroSeriesSnapshot`, `formatMacroValue`, `formatMacroDelta`, and `formatMacroPeriod`.
4. `[NEW]` `src/core/providers/MacroDataProvider.ts` — Headless `MacroDataProvider` port interface.
5. `[NEW]` `src/core/providers/FredMacroProvider.ts` — Zero-key `/api/macro/fred` CSV adapter with `FRED_PROXY_TIMEOUT_MS`, status-aware static-host detection, and `resetMacroProxyState()`.
6. `[NEW]` `src/core/providers/DeterministicDemoMacroProvider.ts` — Offline/static-host deterministic 15-year demo generator for all 10 indicators (`isEstimated: true`).
7. `[NEW]` `src/core/providers/ResilientMacroDataProvider.ts` — Per-series resilient fallback + `lastGoodSeries` cache using `Promise.allSettled`.
8. `[NEW]` `src/core/providers/CachedMacroDataProvider.ts` — 1-hour in-memory TTL cache + in-flight request deduplication + `clearCache()`.
9. `[NEW]` `src/core/stores/macroStore.ts` — Headless vanilla Zustand store (`createMacroStore`) with lazy `loadAll`, `refreshAll`, category/indicator/horizon selection, and category-sync selection guard.
10. `[MODIFY]` `src/core/index.ts` — Export `schemas/macro`, `analytics/macroMetrics`, `providers/*Macro*`, and `stores/macroStore`.
11. `[NEW]` `api/macro.mjs` — Vercel serverless `/api/macro/fred` handler with strict `ALLOWED_FRED_SERIES_IDS` validation and edge caching headers.
12. `[MODIFY]` `vercel.json` — Add `/api/macro/(.*)` rewrite to `/api/macro.mjs?path=$1`.
13. `[MODIFY]` `vite.config.ts` — Add `fredMacroApiPlugin()` dev/preview middleware with 1-hour cache, in-flight deduplication, stale-if-error fallback, and series allowlist validation.
14. `[MODIFY]` `scripts/prod-server.mjs` — Add `/api/macro/fred` proxy route with 1-hour cache and series allowlist validation matching `vite.config.ts`.
15. `[NEW]` `src/features/info/MacroHistoryChart.tsx` — Responsive `ResizeObserver` 1:1 SVG historical chart supporting `'line'` and `'bar'` styles, dashed reference lines, and interactive hover crosshair readout.
16. `[NEW]` `src/features/info/MacroDashboardView.tsx` — Category filter bar, KPI Card Grid with sparklines, and Detail Inspector with horizon toggles and recent readings table.
17. `[NEW]` `src/features/info/InfoHubView.tsx` — Top-level full-canvas Info Hub container wrapping `MacroDashboardView` with a clean `InfoHubSection` seam for future News.
18. `[MODIFY]` `src/ui/layout/TopHeaderBar.tsx` — Add `Macro` header button (`toggle-macro-view-btn`) and ticker click-to-exit-macro behavior.
19. `[MODIFY]` `src/features/workspace/useWorkspaceShortcuts.ts` — Wire `m` toggle, `Escape` exit from `'macro'`, and guard `s`/`t` drawing keys while in `'macro'` mode.
20. `[MODIFY]` `src/ui/shortcuts/KeyboardShortcutsPopover.tsx` — Document `m` shortcut in minimalist shortcuts list.
21. `[MODIFY]` `src/App.tsx` — Wire `macroStore`, lazy-load on `'macro'` entry, `InfoHubView` rendering, split-panel hiding in `'macro'` mode, ticker/timeframe return-to-chart, and macro refresh routing.
22. `[NEW]` `src/core/__tests__/macro-core.test.ts` — Headless unit tests for schemas, CSV parsing, derived transforms, providers, caching, resilience, and `macroStore`.
23. `[NEW]` `src/features/info/__tests__/macro-info-hub.test.tsx` — SSR/Node render & interaction tests for `InfoHubView`, `MacroDashboardView`, `MacroHistoryChart`, `TopHeaderBar` Macro button, and `m`/`Escape` shortcuts.
24. `[NEW]` `src/test/macro-proxy.test.ts` — Unit tests for `api/macro.mjs` and `scripts/prod-server.mjs` `/api/macro/fred` allowlist validation, caching, and upstream error handling.

---

## 5. Verification & Test Matrix

### 5.1 Static Verification & Existing Suite Regression
1. `npm run typecheck` (`tsc --noEmit`) — MUST exit with code `0` (`strict: true`, `noUncheckedIndexedAccess: true`).
2. `npm run test` (`vitest run`) — ALL existing tests (including `src/core/__tests__/architecture-boundaries.test.ts`, `src/core/__tests__/mobile-portability.test.ts`, and `src/core/__tests__/milestone-21-minimalist-hardening.test.ts`) AND all new Milestone 22 tests MUST pass with zero failures.
3. `npm run build` — MUST complete cleanly with zero Vite/TypeScript bundling errors.

### 5.2 Required New Test Cases

#### A. Headless Core Tests (`src/core/__tests__/macro-core.test.ts`)
- **CSV Parsing**:
  - Parses both legacy (`DATE,CPIAUCSL`) and modern (`observation_date,CPIAUCSL`) FRED CSV formats.
  - Skips `.` missing values, empty rows, and `\r\n` endings; sorts ascending by UTC timestamp.
- **Derived Metric Transformations**:
  - `yoy_percent` computes exact 12-month YoY % change (e.g., `300.0` → `309.0` = `3.0%`) and drops leading months without a year-ago baseline.
  - `mom_diff` computes exact monthly net payroll delta (e.g., `158000` → `158225` = `+225`).
  - `scale_millions` converts thousands (`168500`) → millions (`168.5`).
  - `raw` preserves values unaltered.
  - `filterMacroPointsByHorizon` slices accurately for `1Y`, `5Y`, `10Y`, `MAX` and never returns fewer than 2 points when source has `>= 2`.
- **Formatters**:
  - `formatMacroValue`, `formatMacroDelta`, and `formatMacroPeriod` format monthly (`Mar 2025`), quarterly (`Q1 2025`), daily (`Mar 14, 2025`), percentages, thousands (`+227K`), millions (`168.50M`), and `pp` deltas accurately.
- **Providers & Caching**:
  - `DeterministicDemoMacroProvider` returns valid `MacroSeriesSnapshot` for all 10 indicators with `source: 'demo'` and `isEstimated: true`.
  - `FredMacroProvider` parses mocked CSV responses into `source: 'fred'`, `isEstimated: false`; latches static-host disabled state ONLY on `404`/`text/html` (NOT on transient `502` or timeout); `resetMacroProxyState()` clears state.
  - `ResilientMacroDataProvider` handles partial failures (e.g., 1 of 10 series throws) by serving live FRED data for the 9 healthy series and demo/last-good fallback for the failed series.
  - `CachedMacroDataProvider` deduplicates concurrent calls, hits TTL cache on repeat calls, and re-fetches after `clearCache()`.
- **Headless Store (`createMacroStore`)**:
  - Does NOT call provider on creation (lazy-load invariant).
  - `loadAll()` populates all 10 series once; subsequent `loadAll()` without `force` makes zero provider calls; `refreshAll()` clears cache and re-fetches.
  - `setSelectedCategory('rates')` auto-switches `selectedIndicatorId` from `'CPI_YOY'` to `'FED_FUNDS_RATE'`.

#### B. Proxy Tests (`src/test/macro-proxy.test.ts`)
- `api/macro.mjs` rejects non-allowlisted or path-traversal series IDs (e.g. `../etc/passwd`, `UNKNOWN_ID`) with HTTP `400`.
- `api/macro.mjs` forwards allowlisted `CPIAUCSL` to `https://fred.stlouisfed.org/graph/fredgraph.csv?id=CPIAUCSL` with `text/csv` content type and `Cache-Control` header.
- `scripts/prod-server.mjs` caches `/api/macro/fred?id=CPIAUCSL` (`MISS` → `HIT`) and serves `STALE` on subsequent upstream failure.

#### C. UI & Shortcuts Tests (`src/features/info/__tests__/macro-info-hub.test.tsx`)
- Renders `InfoHubView` / `MacroDashboardView` cleanly via `renderToStaticMarkup` (matching MarketView's Node Vitest environment) showing all 10 indicator cards, derived headline metrics, category pills, `MacroHistoryChart` SVG (without `preserveAspectRatio="none"`), dashed reference line for `CPI_YOY` (`Fed 2% Target`), and recent readings table.
- Renders `DEMO · Offline Sample` badge honestly when backed by `DeterministicDemoMacroProvider` and `FRED · Official` when backed by live FRED snapshots.
- Renders `TopHeaderBar` `toggle-macro-view-btn` with `aria-pressed="true"` when `activeViewMode === 'macro'`.
- Verifies `useWorkspaceShortcuts` invokes `onToggleMacroView` on `m`, invokes `onExitMacroView` on `Escape` when `activeViewMode === 'macro'`, and suppresses `s`/`t` drawing tools while in `'macro'` mode.
