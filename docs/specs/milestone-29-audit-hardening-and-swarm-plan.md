# Vertical Slice Specification: Milestone 29 — Codebase Audit Hardening & Swarm Execution Plan (`milestone-29-audit-hardening-and-swarm-plan`)

> **Status**: Ready for Swarm Execution  
> **Source**: [audit-plan.md](file:///home/duke/Project/marketview/audit-plan.md)  
> **Scope**: Remediates all **16** findings from the codebase audit (**4 Critical**, **7 High**, **5 Medium**) across the production HTTP/proxy server, news extraction pipeline, MCP stdio transport, market data providers, headless Zustand stores, Cloud Sync/export, chart overlay plugins, intraday analytics, journal expectancy, and layered keyboard shortcuts — partitioned into **strictly file-disjoint swarm workstreams** (including disjoint test files) for conflict-free parallel execution.

---

## 1. Slice Scope & Architectural Invariants Check

### 1.1 Issue Inventory Summary
| Audit ID | Severity | Category | Summary | Swarm Worker |
| :--- | :--- | :--- | :--- | :--- |
| `AUD-001` | Critical | Logic | Guard `prod-server.mjs` against `URIError`, sibling-dir path traversal, Yahoo route boundary, and uncaught async errors | `server-hardening` (Wave 1) |
| `AUD-002` | Critical | Logic | Escape ticker regexes safely, validate `relatedTickers`, enforce `<= 0x10ffff` in `decodeXmlEntities`, wrap `handleStorySummary` | `news-pipeline` (Wave 1) |
| `AUD-003` | Critical | Logic | Fix `YahooFinanceProvider` `previousClose` selection (stop using 5d/2y `chartPreviousClose` and intraday candle quote caching) | `market-providers` (Wave 1) |
| `AUD-004` | Critical | Logic | Replace dual `stdin` consumers & UTF-16 framing in `src/mcp/server.mjs` with single `Buffer` byte framing; fix `calculate_position_size` | `mcp-stdio` (Wave 1) |
| `AUD-005` | High | Logic | Prevent `ResilientMarketDataProvider.getCandles` from silently degrading to demo candles once live primary succeeded | `market-providers` (Wave 1) |
| `AUD-006` | High | Logic | Add `providerEpoch` / `activeQuoteRequestId` guards in `marketStore.ts`; serialize startup hydration & provider hot-swap in `App.tsx` | `store-lifecycle` (Wave 1) |
| `AUD-007` | High | Logic | Return deletion boolean from `watchlistStore.deleteWatchlist` and only record tombstone in `App.tsx` when actually deleted | `store-lifecycle` (Wave 1) |
| `AUD-008` | High | Logic | Fix alert merge tie-breaking & `linkedAnnotationId` hash in `workspaceExport.ts`; preserve trades/alerts, provider sync, and token refresh in `useCloudSync.ts` | `cloud-sync` (Wave 1) |
| `AUD-009` | High | Logic | Reset `OverlayCanvas` draft/drag state on ticker switch; validate plugin payloads via `payloadSchema.safeParse` with default fallback | `chart-overlays` (Wave 1) |
| `AUD-010` | High | Logic | Fix right-to-left `TrendlinePlugin` ray geometry; clean up `window` drag listeners on unmount in `FibonacciPlugin` & `ChartContainer` | `chart-overlays` (Wave 1) |
| `AUD-011` | High | Performance | Remove inner-loop `IntradayPricePointSchema.parse()` in `buildIntradayPricePoints`; fix US exchange day-bucket join & session fallback | `intraday-perf` (Wave 1) |
| `AUD-012` | Medium | Performance | Bound all server/dev in-memory TTL `Map` caches with LRU + expired-entry eviction across `api/`, `scripts/`, and `vite.config.ts` | `proxy-cache-bounds` (Wave 2) |
| `AUD-013` | Medium | Logic | Align `DeterministicDemoNewsProvider` clock with runtime `Date.now()` (keeping `1765000000` in tests) and relative earnings dates | `news-store-providers` (Wave 1) |
| `AUD-014` | Medium | Logic | Hash BYOK/Finnhub API keys into `CachedNewsDataProvider` cache keys; clear all relevant caches on BYOK update; support `stock_only` stories in `newsStore.loadStorySummary` | `news-store-providers` (Wave 1) |
| `AUD-015` | Medium | Logic | Fix `CLOSED` trades missing `exitPrice` in `calculateJournalSummary` and break-even expectancy penalty in `JournalAnalyticsCard` | `journal-shortcuts` (Wave 1) |
| `AUD-016` | Medium | Logic | Add capture-phase `Escape` dismissal to `NewsAiSettingsModal` and block global view-exit in `useWorkspaceShortcuts` while modals/popovers are open | `journal-shortcuts` (Wave 1) |

### 1.2 Architectural Invariants Check
- [x] **Strict Headless Core (`src/core/`)**: Zero imports from `src/ui/**`, `src/features/**`, `react`, `react-dom`, `lightweight-charts`, or browser DOM globals (`window`, `document`, `localStorage`, `HTMLElement`). **CRITICAL**: Do NOT use `window`, `document`, `localStorage`, or `HTMLElement` even as local variable or parameter identifiers in `src/core/**` — `src/core/__tests__/architecture-boundaries.test.ts` scans stripped source with `/\b(window|document|localStorage|HTMLElement)\b/`.
- [x] **Market & News Data Adapter Pattern (`src/core/providers/`)**: Zero direct `fetch()` calls introduced in `src/ui/**` or `src/features/**`. All market and news data continues flowing through `MarketDataProvider` / `NewsDataProvider` decorators (`Cached*`, `Resilient*`, `YahooFinanceProvider`, `DeterministicDemoNewsProvider`).
- [x] **Logical Chart Coordinates & `ChartOverlayPlugin`**: All annotations (`sticker`, `trendline`, `fibonacci`, `trade_marker`) persist strictly logical `{ timestamp, price }` anchors via `ChartAnnotationSchema`; `OverlayCanvas` validates payloads via each registered plugin's `payloadSchema` before rendering.
- [x] **Storage Repository (`src/core/repositories/StorageRepository.ts`)**: All watchlist, annotation, trade, alert, and preference persistence flows strictly through `StorageRepository` (`repo.getTrades()`, `repo.saveTrades()`, `repo.getAlerts()`, `repo.saveAlerts()`).

---

## 2. Headless Core & Server Contracts (`src/core/`, `api/`, `scripts/`, `src/mcp/`)

### 2.1 Production Server Hardening (`AUD-001` — `scripts/prod-server.mjs`)
1. **`rewriteYahooProxyPath(rawUrl)`**:
   - Require an explicit path/query boundary matching `isNewsProxyRequest`:
     ```js
     if (
       !rawUrl ||
       (rawUrl !== '/api/yahoo' &&
         !rawUrl.startsWith('/api/yahoo/') &&
         !rawUrl.startsWith('/api/yahoo?'))
     ) {
       return null;
     }
     ```
   - Paths such as `/api/yahoo-settings` must return `null` so they fall through to SPA routing.
2. **`handleStaticOrSpa(req, res)`**:
   - Wrap `new URL(req.url || '/', 'http://localhost')` and `decodeURIComponent(parsedUrl.pathname)` in `try/catch`:
     - On `URIError` / `TypeError`, return HTTP `400` (`text/plain; charset=utf-8`, body `'Bad Request'`) and return early.
   - Reject null bytes (`decodedPathname.includes('\0')`) with HTTP `400`.
   - Replace `!candidatePath.startsWith(distDir)` with strict directory containment:
     ```js
     const rel = path.relative(distDir, candidatePath);
     if (rel.startsWith('..') || path.isAbsolute(rel)) {
       res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
       res.end('Forbidden');
       return;
     }
     ```
3. **Top-Level Request Handler Guard (`createMarketViewServer`)**:
   - Wrap the entire `async (req, res) => { ... }` callback body in `try/catch`:
     ```js
     try {
       // existing newsProxy / macro / yahoo / static routing
     } catch {
       if (!res.headersSent) {
         res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
         res.end('Internal Server Error');
       } else if (!res.writableEnded) {
         res.destroy();
       }
     }
     ```

---

### 2.2 News Pipeline Regex & XML Entity Hardening (`AUD-002` — `api/news-shared.mjs`, `api/news.mjs`, `src/core/analytics/newsScoring.ts`)
1. **Safe Ticker Mention Regex Helper** (implemented identically in `api/news-shared.mjs` and exported from `src/core/analytics/newsScoring.ts`):
   ```ts
   export function escapeRegExpLiteral(value: string): string {
     return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
   }

   export function buildSafeTickerMentionRegex(rawTicker: string): RegExp | null {
     const cleaned = String(rawTicker ?? '').trim();
     if (!cleaned) return null;
     const escaped = escapeRegExpLiteral(cleaned);
     return new RegExp(`(?:^|[^A-Za-z0-9_])${escaped}(?=$|[^A-Za-z0-9_])`, 'i');
   }
   ```
   - Replace `new RegExp(\`\\b\${...replace('.', '\\\\.')}\\b\`, 'i')` at:
     - `api/news-shared.mjs` (`buildDeterministicStorySummaryServer`, ~line 1312)
     - `src/core/analytics/newsScoring.ts` (`buildExtractiveArticleSummary`, ~line 1039; `buildStoryConcreteBullet`, ~line 1522)
   - Never throw on arbitrary symbols (`NVDA(`, `[BAD`, `A+B`) and accurately match index/dotted tickers (`^VIX`, `^GSPC`, `BRK.B`) mid-sentence.
2. **Unicode Upper-Bound Guard in `api/news-shared.mjs` (`decodeXmlEntities`, ~lines 869–884)**:
   - For both hex (`#x` / `#X`) and decimal (`#`) numeric entities:
     ```js
     return Number.isInteger(code) && code >= 1 && code <= 0x10ffff
       ? String.fromCodePoint(code)
       : full;
     ```
3. **Input Validation & Error Boundary in `api/news.mjs` (`handleStorySummary`, ~lines 895–1010)**:
   - Normalize and filter `body.relatedTickers` through `validateTickerSymbol` (deduplicated, capped at 12 valid tickers):
     ```js
     const relatedTickers = Array.isArray(body.relatedTickers)
       ? Array.from(
           new Set(
             body.relatedTickers
               .map((t) => (typeof t === 'string' ? validateTickerSymbol(t) : null))
               .filter(Boolean)
           )
         ).slice(0, 12)
       : [];
     ```
   - Wrap the `isByok` `await buildSummaryPayload()` and cached `await pending` branches in `try/catch`, responding with `sendJson(res, 500, { error: 'Failed to generate story summary', message: err instanceof Error ? err.message : String(err) })` rather than rejecting into Node's unhandled rejection handler.

---

### 2.3 Yahoo Finance `previousClose` & Resilient Candle Integrity (`AUD-003` & `AUD-005`)

#### `src/core/providers/YahooFinanceProvider.ts` (`AUD-003`)
1. Update signature:
   ```ts
   private extractQuoteFromResult(
     ticker: string,
     result: z.infer<typeof YahooChartResultSchema>,
     interval: '1d' | '15m' | '60m' = '1d'
   ): TickerQuote
   ```
2. **`previousClose` Resolution Order**:
   - **Priority 1**: `meta.previousClose` when finite and `> 0`.
   - **Priority 2**: When `interval === '1d'`, collect all valid positive daily closes from `result.indicators?.quote?.[0]?.close` paired with their index's `result.timestamp?.[i]` (if present):
     - Let `validDailyBars: Array<{ close: number; timestamp: number | null }>` be all entries with `typeof close === 'number' && Number.isFinite(close) && close > 0`.
     - If `validDailyBars.length >= 2`:
       - Let `lastBar = validDailyBars[validDailyBars.length - 1]!` and `prevBar = validDailyBars[validDailyBars.length - 2]!`.
       - Determine if `meta.regularMarketTime` is strictly on a newer UTC calendar day than `lastBar.timestamp` (i.e. both finite, `Math.floor(meta.regularMarketTime / 86400) > Math.floor(lastBar.timestamp / 86400)`):
         - If yes, the latest completed daily bar IS yesterday's close -> select `lastBar.close`.
         - Otherwise (normal case: last bar is today's/current session bar, or timestamps absent as in `[225.0, null, 229.45]`) -> select `prevBar.close`.
     - **Priority 3** (fallback when `< 2` valid daily closes or non-daily interval): `meta.chartPreviousClose` (if finite and `> 0`), else `price`.
3. **Restrict `recentCandleQuotes` Caching in `getCandles`**:
   - Populate `this.recentCandleQuotes.set(ticker, ...)` **only** when `interval === '1d'`. Never cache quotes extracted from `15m` or `60m` intraday responses.

#### `src/core/providers/ResilientMarketDataProvider.ts` (`AUD-005`)
1. Mirror `getQuote`'s live-online guarantee inside `getCandles(options: CandleQueryOptions): Promise<OHLCVCandle[]>`:
   ```ts
   public async getCandles(options: CandleQueryOptions): Promise<OHLCVCandle[]> {
     const key = `${options.ticker.trim().toUpperCase()}:${options.timeframe}:${options.limit ?? 120}`;
     let firstErr: unknown = null;
     try {
       const candles = await this.primary.getCandles(options);
       if (candles.length > 0) {
         this.hasPrimaryCandlesSucceeded = true;
         this.lastGoodCandles.set(key, candles);
         return candles;
       }
       if (this.hasPrimaryCandlesSucceeded) {
         const lastGood = this.lastGoodCandles.get(key);
         return lastGood && lastGood.length > 0 ? lastGood : [];
       }
     } catch (err) {
       firstErr = err;
       if (this.hasPrimaryCandlesSucceeded) {
         let retryErr: unknown = null;
         try {
           await new Promise((resolve) => globalThis.setTimeout(resolve, 250));
           const retryCandles = await this.primary.getCandles(options);
           if (retryCandles.length > 0) {
             this.lastGoodCandles.set(key, retryCandles);
             return retryCandles;
           }
           const lastGood = this.lastGoodCandles.get(key);
           return lastGood && lastGood.length > 0 ? lastGood : [];
         } catch (rErr) {
           retryErr = rErr;
         }
         const lastGood = this.lastGoodCandles.get(key);
         if (lastGood && lastGood.length > 0) {
           return lastGood;
         }
         throw retryErr ?? firstErr;
       }
     }
     const lastGood = this.lastGoodCandles.get(key);
     if (lastGood && lastGood.length > 0) {
       return lastGood;
     }
     return this.fallback.getCandles(options);
   }
   ```
   - Preserves Finnhub free-tier `403` fallback (where `hasPrimaryCandlesSucceeded` stays `false`) and offline/test fallback, while strictly forbidding synthetic demo candles once the live primary has succeeded.

---

### 2.4 MCP Stdio Framing & Position Sizing (`AUD-004` — `src/mcp/server.mjs`)
1. **Single Raw `Buffer` Stdio Parser (`startStdioServer`)**:
   - Remove `readline.createInterface(...)` completely (and remove unused `readline` import if no longer referenced).
   - Maintain `let rawBuffer = Buffer.alloc(0)` inside a single `process.stdin.on('data', (chunk) => { ... })` listener (`const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf-8'); rawBuffer = Buffer.concat([rawBuffer, buf]);`).
   - Loop while `rawBuffer.length > 0`:
     - Trim leading ASCII whitespace bytes (`0x20`, `0x09`, `0x0d`, `0x0a`). If empty, break.
     - **Case A — NDJSON line** (first byte is `0x7b` = `'{'`):
       - Find `newlineIdx = rawBuffer.indexOf(0x0a)` (`'\n'`). If `-1`, check if the entire buffer parses as a single complete JSON object ONLY if stream ended, otherwise break and wait for `\n`.
       - Slice `rawBuffer.subarray(0, newlineIdx).toString('utf-8').trim()`, advance `rawBuffer = rawBuffer.subarray(newlineIdx + 1)`, parse inside `try/catch` and call `handleMessage(parsed)`.
     - **Case B — `Content-Length` framed LSP/MCP packet**:
       - Locate `headerEndIdx = rawBuffer.indexOf('\r\n\r\n')`. If `-1`, break and wait for more bytes.
       - Decode header ASCII (`rawBuffer.subarray(0, headerEndIdx).toString('ascii')`), match `/Content-Length:\s*(\d+)/i`.
       - If no match, discard up to `headerEndIdx + 4` and continue (never throw uncaught `SyntaxError`).
       - Let `contentLength = Number.parseInt(match[1], 10)` and `bodyStart = headerEndIdx + 4`.
       - If `rawBuffer.length < bodyStart + contentLength`, break and wait for remaining **UTF-8 bytes**.
       - Decode `bodyStr = rawBuffer.subarray(bodyStart, bodyStart + contentLength).toString('utf-8')`, advance `rawBuffer = rawBuffer.subarray(bodyStart + contentLength)`.
       - Parse `JSON.parse(bodyStr)` inside `try/catch` and call `handleMessage(message)`.
2. **`calculate_position_size` Input Validation & Short-Side Targets**:
   - Validate all four inputs:
     ```js
     if (
       !Number.isFinite(account) || account <= 0 ||
       !Number.isFinite(riskPct) || riskPct <= 0 ||
       !Number.isFinite(entry) || entry <= 0 ||
       !Number.isFinite(stop) || stop <= 0
     ) {
       return JSON.stringify({
         error: 'accountSize, riskPercent, entryPrice, and stopLossPrice must all be finite positive numbers',
       });
     }
     ```
   - Compute directional R-multiple targets:
     ```js
     const direction = entry >= stop ? 1 : -1;
     const target2R = Math.round((entry + direction * perShareRisk * 2) * 100) / 100;
     const target3R = Math.round((entry + direction * perShareRisk * 3) * 100) / 100;
     const pct2R = Math.round(((target2R - entry) / entry) * 1000) / 10;
     const pct3R = Math.round(((target3R - entry) / entry) * 1000) / 10;
     const fmtPct = (v) => `${v >= 0 ? '+' : ''}${v}%`;
     ```
   - Include `side: direction === 1 ? 'LONG' : 'SHORT'` and format `twoR_Target: \`$${target2R.toFixed(2)} (${fmtPct(pct2R)})\`` / `threeR_Target: \`$${target3R.toFixed(2)} (${fmtPct(pct3R)})\`` (exact existing format for long setups, negative `%` and downside prices for short setups).

---

### 2.5 Headless Store Guards (`AUD-006` & `AUD-007`)

#### `src/core/stores/marketStore.ts` (`AUD-006`)
- Add closure guards inside `createMarketStore`:
  ```ts
  let providerEpoch = 0;
  let activeQuoteRequestId = 0;
  ```
- In `setProvider(newProvider)`:
  - Capture `const existingTickers = Object.keys(get().quotesByTicker)` **before** resetting state.
  - Increment `providerEpoch += 1`, `activeCandleRequestId += 1`, `activeQuoteRequestId += 1`.
  - Clear `inFlightIntradayRequests.clear()`.
  - Reset state atomically:
    ```ts
    set({
      providerId: provider.id,
      quotesByTicker: {},
      candlesByKey: {},
      intradayCandlesByTicker: {},
      searchResults: [],
      error: null,
    });
    ```
  - Refresh `[get().refreshActiveCandles(), get().refreshQuotes(tickersToRefresh)]`.
- In `ensureIntradayCandles(rawTicker?)`:
  - Capture `const requestEpoch = providerEpoch;` and `const activeProvider = provider;`.
  - Use `activeProvider.getCandles(...)`.
  - Before calling `set(...)`, check `if (requestEpoch !== providerEpoch) return [];`.
  - In `finally`, only delete if the map still holds this exact promise:
    ```ts
    if (inFlightIntradayRequests.get(targetTicker) === fetchPromise) {
      inFlightIntradayRequests.delete(targetTicker);
    }
    ```
- In `refreshQuotes(rawTickers)`:
  - Capture `const requestEpoch = providerEpoch; const quoteReqId = ++activeQuoteRequestId; const activeProvider = provider;`.
  - Call `activeProvider.getQuote(t)`.
  - Before `set(...)` (both in `try` and `catch`): if `requestEpoch !== providerEpoch`, return immediately without mutating state.
  - Set `isLoadingQuotes: quoteReqId === activeQuoteRequestId ? false : state.isLoadingQuotes` so an older quote batch resolving early does not clear loading state for a newer batch.
- In `searchTickers(query)`:
  - Capture `const requestEpoch = providerEpoch; const activeProvider = provider;`.
  - If `requestEpoch !== providerEpoch`, return `[]` without updating `searchResults`.

#### `src/core/stores/watchlistStore.ts` (`AUD-007`)
- Update `WatchlistState` interface signature:
  ```ts
  deleteWatchlist: (id: string) => Promise<boolean>;
  ```
- Update `deleteWatchlist(id)` implementation:
  ```ts
  deleteWatchlist: async (id: string): Promise<boolean> => {
    const current = get().watchlists;
    if (current.length <= 1) {
      return false;
    }
    const exists = current.some((w) => w.id === id);
    if (!exists) {
      return false;
    }
    const next = current.filter((w) => w.id !== id);
    const nextActiveId =
      get().activeWatchlistId === id ? (next[0]?.id ?? '') : get().activeWatchlistId;
    set({
      watchlists: next,
      activeWatchlistId: nextActiveId,
    });
    await repository.saveWatchlists(next);
    return true;
  },
  ```

---

### 2.6 Workspace Merge & Content Hash (`AUD-008` — `src/core/serialization/workspaceExport.ts`)
1. **Strict Tie-Breaking in `mergeWorkspaceSnapshots`**:
   - In `mergeCollections`, change `if (remoteTs >= localTs)` to `if (remoteTs > localTs)` so same-second local edits are preserved over remote copies.
   - Add an alert-specific merge (or optional tie-breaker parameter to `mergeCollections`):
     - Effective timestamp: `(al) => Math.max(al.createdAt ?? 0, al.triggeredAt ?? 0)`.
     - Status progression rank when `remoteTs === localTs`:
       ```ts
       const ALERT_STATUS_RANK: Record<PriceAlert['status'], number> = {
         ACTIVE: 0,
         TRIGGERED: 1,
         DISMISSED: 2,
       };
       ```
       Remote wins iff `remoteTs > localTs || (remoteTs === localTs && ALERT_STATUS_RANK[remoteItem.status] > ALERT_STATUS_RANK[localItem.status])`.
2. **Complete Trade Hash in `computeWorkspaceContentHash`**:
   - Add `linkedAnnotationId: t.linkedAnnotationId` to the mapped trade projection object (around line 428).

---

### 2.7 Intraday Performance & Exchange Day-Bucketing (`AUD-011` — `src/core/indicators/technicalIndicators.ts`, `src/core/analytics/tickerReport.ts`)
1. **Shared Pure Trading-Day Bucket Helper**:
   - Export `toTradingDayBucket(timestampSec: number, isDailyCandle = false): number` from `src/core/indicators/technicalIndicators.ts` (and reuse or mirror in `src/core/analytics/tickerReport.ts` — pure arithmetic, zero DOM/Intl dependencies):
     ```ts
     const US_EXCHANGE_UTC_SHIFT_SEC = 5 * 3600; // EST baseline; keeps 09:30 UTC tests AND 04:00-20:00 ET US sessions on day D

     export function toTradingDayBucket(
       timestampSec: number,
       isDailyCandle = false
     ): number {
       if (isDailyCandle && timestampSec % 86400 === 0) {
         return Math.floor(timestampSec / 86400);
       }
       return Math.floor((timestampSec - US_EXCHANGE_UTC_SHIFT_SEC) / 86400);
     }
     ```
   - **Backward-Compatibility Proof**:
     - Existing unit tests use daily timestamps at exact `00:00:00 UTC` (`% 86400 === 0` -> bucket `D`) and intraday timestamps at `09:30:00 UTC` (`(34200 - 18000) >= 0` -> bucket `D`): **100% preserved**.
     - Real Yahoo Finance US daily candles (`13:30 UTC` / `14:30 UTC` -> bucket `D`) and US extended-hours 15m bars (`00:00..01:00 UTC` next UTC day = `19:00..20:00 ET` -> shifted `-5h` -> bucket `D`): **now match on day `D` instead of splitting across UTC midnight**.
2. **Eliminate Inner-Loop Zod Parsing in `buildIntradayPricePoints` (`technicalIndicators.ts`, lines 643–703)**:
   - Use `toTradingDayBucket(candle.timestamp, false)` for intraday candles and `toTradingDayBucket(d.timestamp, true)` for daily candles.
   - Replace all three `IntradayPricePointSchema.parse({ ... })` calls inside the loops with direct typed object construction:
     ```ts
     points.push({
       dailyTimestamp: d.timestamp,
       timestamp: intra.timestamp,
       intraDayOffset,
       price: Math.max(0, round2(intra.close)),
     });
     ```
     (Similarly for the `K === 1` and 4-point fallback branches, keeping `IntradayPricePointSchema` exported for schema/boundary tests.)
3. **Resilient Latest-Session Match in `extractLatestTradingDaySession` (`tickerReport.ts`, lines 272–283)**:
   - Compute `dayBucket = toTradingDayBucket(latestDaily.timestamp, true)` and filter `intradayCandles` where `toTradingDayBucket(c.timestamp, false) === dayBucket`.
   - If `matchingIntraday.length < 2` and `intradayCandles.length >= 2`:
     - Sort valid finite intraday candles chronologically; let `latestIntra = validIntraday[validIntraday.length - 1]!`.
     - If `Math.abs(latestIntra.timestamp - latestDaily.timestamp) <= 18 * 3600`, take the cluster matching `toTradingDayBucket(latestIntra.timestamp, false)` when that cluster has `>= 2` bars.

---

### 2.8 Bounded Server & Dev Proxy Caches (`AUD-012` — `api/news-shared.mjs`, `api/news.mjs`, `scripts/prod-server.mjs`, `vite.config.ts`)
1. **Bounded LRU + TTL Eviction Helper**:
   - Export `setBoundedCache(map, key, value, maxEntries, isExpiredFn)` and `touchBoundedCache(map, key)` from `api/news-shared.mjs` (and use the same small helper in `scripts/prod-server.mjs` and `vite.config.ts`):
     ```js
     export function touchBoundedCache(map, key) {
       if (!map.has(key)) return undefined;
       const val = map.get(key);
       map.delete(key);
       map.set(key, val);
       return val;
     }

     export function setBoundedCache(map, key, value, maxEntries, isExpiredFn) {
       if (map.has(key)) {
         map.delete(key);
       }
       if (map.size >= maxEntries) {
         if (typeof isExpiredFn === 'function') {
           for (const [k, v] of map.entries()) {
             if (isExpiredFn(v)) {
               map.delete(k);
             }
           }
         }
         while (map.size >= maxEntries) {
           const oldestKey = map.keys().next().value;
           if (oldestKey === undefined) break;
           map.delete(oldestKey);
         }
       }
       map.set(key, value);
     }
     ```
2. **Cache Capacity Caps & Options**:
   - `scripts/prod-server.mjs`:
     - `responseCache`: default `maxEntries = options.maxYahooCacheEntries ?? 250`, expired when `now - v.timestamp >= v.ttlMs`.
     - `macroCache`: default `maxEntries = options.maxMacroCacheEntries ?? 64`, expired when `now - v.timestamp >= macroTtlMs`.
     - Touch cache entries on fresh HIT to preserve LRU order.
   - `api/news.mjs` & `api/news-shared.mjs`:
     - Allow optional `options.maxCacheEntries` overrides for fast deterministic unit testing, with production defaults:
       - `tickerCache`: `500`
       - `earningsCache`: `500`
       - `curateCache`: `200`
       - `articleExtractCache`: `250` (bounded inside `fetchAndExtractClusterArticle` in `api/news-shared.mjs` via optional `maxCacheEntries = 250`)
       - `storySummaryCache`: `500`
     - Touch entries on fresh HIT and write through `setBoundedCache(...)` on every MISS.
   - `vite.config.ts`:
     - Bound `yahooFinanceApiPlugin` `cache` (`maxEntries = 250`, expired when `v.expiresAt <= now`) and `fredMacroApiPlugin` `cache` (`maxEntries = 64`, expired when `v.expiresAt <= now`).

---

### 2.9 Demo News Epoch & Cached News Credential Keys (`AUD-013` & `AUD-014`)

#### `src/core/providers/DeterministicDemoNewsProvider.ts` (`AUD-013`)
1. Align constructor default with `DeterministicDemoProvider`:
   ```ts
   const isTestEnv =
     typeof process !== 'undefined' && process.env?.NODE_ENV === 'test';
   this.nowSecFn =
     options.nowSec ??
     (isTestEnv ? () => BASE_DEMO_ANCHOR_SEC : () => Math.floor(Date.now() / 1000));
   ```
2. In `getTickerEarnings`, `filingDate` and `nextEarningsDate` are already computed from `anchorSec`, EXCEPT verify `projectNextQuarterlyEarningsDate(filingDate, anchorSec)` always lands `14–75` days ahead of `anchorSec` (note: `filingDaysAgo = 35 + (seed % 21)` -> `filingDate` is 35–55 days before `anchorSec`, and quarterly +91d puts `nextEarningsDate` 36–56 days ahead of `anchorSec`! Also ensure `accessionNoHyphens` uses the year of `anchorSec` when `anchorSec > BASE_DEMO_ANCHOR_SEC + 60 * 86_400`, while remaining byte-for-byte identical at `BASE_DEMO_ANCHOR_SEC`).

#### `src/core/providers/CachedNewsDataProvider.ts` & `src/core/stores/newsStore.ts` (`AUD-014`)
1. **Non-Reversible FNV-1a Key Fingerprint (`CachedNewsDataProvider.ts`)**:
   ```ts
   function hashCredentialFingerprint(secret: string | undefined): string {
     const trimmed = secret?.trim() ?? '';
     if (!trimmed) return '0';
     let hash = 2166136261;
     for (let i = 0; i < trimmed.length; i += 1) {
       hash ^= trimmed.charCodeAt(i);
       hash = Math.imul(hash, 16777619);
     }
     return (hash >>> 0).toString(16);
   }

   function buildOptionsCacheKey(options: NewsQueryOptions = {}): string {
     const byok = options.byokLlmConfig;
     const byokKeyHash = hashCredentialFingerprint(byok?.apiKey);
     const byokPart =
       byok?.enabled && byokKeyHash !== '0'
         ? `byok:${byok.provider}:${byok.model}:${byok.baseUrl}:${byokKeyHash}`
         : 'no-byok';
     const fhHash = hashCredentialFingerprint(options.finnhubApiKey);
     const fhPart = `fh:${fhHash}`;
     const skipPart = options.skipLlm ? 'skip:1' : 'skip:0';
     return `${byokPart}|${fhPart}|${skipPart}`;
   }
   ```
   - `undefined` and `{}` now produce the exact same cache key `'no-byok|fh:0|skip:0'`.
   - Changing `byok.apiKey` or `finnhubApiKey` immediately produces a distinct cache key without ever embedding raw secrets.
   - Add `'all'` handling in `clearCache(scope?: 'all' | 'market' | 'ticker' | 'earnings' | 'summaries' | string)` so `clearCache('all')` and `clearCache()` both clear all 4 maps, and `clearCache('summaries')` clears `storySummaryCache`.
2. **`newsStore.ts`**:
   - In `setByokLlmConfig(config)`: call `clearable.clearCache('all')` (or `clearable.clearCache()` — clears market, ticker, and story summaries; if desired, clear `'market'`, `'ticker'`, `'summaries'` to keep SEC earnings warm, OR `'all'` for simplicity; spec standardizes on calling `clearable.clearCache('market'); clearable.clearCache('ticker');` since `clearCache('market')` already clears `storySummaryCache`, or `clearCache()` — use `clearable.clearCache()` to guarantee zero stale BYOK cache entries!).
   - In `loadStorySummary(storyId, options)`:
     - Locate `story` in `state.marketStories`, falling back to scanning `Object.values(state.tickerNewsBySymbol)` for a matching `item.id === storyId`.
     - When the summary resolves, patch matching story entries in **both** `prev.marketStories` and every ticker array in `prev.tickerNewsBySymbol` containing `storyId`.

---

### 2.10 Trade Journal Core Calculation (`AUD-015` — `src/core/schemas/trade.ts`)
- In `calculateJournalSummary(trades: TradeEntry[]): JournalSummary`:
  - Move `const pnl = calculateTradeRealizedPnL(trade); if (pnl === null) continue;` **above** `closedTrades += 1;` so malformed `CLOSED` trades without an `exitPrice` do not inflate `closedTrades` or depress `winRatePercent`.

---

## 3. UI, Workspace & Chart Plugin Layer (`src/features/`, `src/ui/`, `src/App.tsx`)

### 3.1 Startup Hydration, Provider Hot-Swap & Watchlist Deletion (`AUD-006` & `AUD-007` — `src/App.tsx`)
1. **Guard `[activeWatchlistId]` Quote Refresh Effect (`src/App.tsx`, ~line 472)**:
   - Add `if (!isHydrated) return;` at the top of the `useEffect` and include `isHydrated` in the dependency array (`[activeWatchlistId, isHydrated, watchlistStore, marketStore]`), preventing pre-hydration quote fetches against the unhydrated default provider.
2. **Serialize Provider Hot-Swap (`handleSelectProviderMode`, ~lines 500–506)**:
   - Chain `refreshQuotes(currentTickers)` after `setProvider(nextProvider)` completes:
     ```ts
     const currentTickers = activeWatchlist?.tickers ?? [activeTicker];
     void marketStore
       .getState()
       .setProvider(nextProvider)
       .then(() => marketStore.getState().refreshQuotes(currentTickers));
     ```
3. **Conditional Tombstone Recording (`onDeleteWatchlist`, ~lines 644–647)**:
   ```ts
   onDeleteWatchlist={async (id) => {
     const deleted = await watchlistStore.getState().deleteWatchlist(id);
     if (deleted) {
       await preferencesStore.getState().recordTombstone(id);
     }
   }}
   ```

---

### 3.2 Cloud Sync & Local JSON Persistence (`AUD-008` — `src/features/workspace/useCloudSync.ts`)
1. **Hydrate & Track Persisted Trades and Alerts** (self-contained in `useCloudSync.ts` — zero edits to `src/App.tsx`):
   - Maintain `persistedTradesRef` / `persistedAlertsRef` + state `persistedExtras: { trades: TradeEntry[]; alerts: PriceAlert[] }` initialized to `{ trades: [], alerts: [] }`.
   - On `isHydrated` becoming `true`, run `const [storedTrades, storedAlerts] = await Promise.all([repo.getTrades(), repo.getAlerts()])`, update refs and `persistedExtras`, and if `!isDirtyRef.current && lastSyncEpochMsRef.current === 0`, update `lastSyncedHashRef.current` with the complete hydrated snapshot so existing trades/alerts do not falsely trigger dirty auto-sync on boot.
   - Use `persistedExtras.trades` / `persistedExtras.alerts` in `currentContentHash`, `entityCounts`, and `persistedTradesRef.current` / `persistedAlertsRef.current` in `getWorkspaceBytes`.
2. **Preserve Trades & Alerts in `handleSyncNow`, `handleExportLocalJson`, and `handleImportLocalJson`**:
   - In `handleSyncNow`: load `const [storedTrades, storedAlerts] = await Promise.all([repo.getTrades(), repo.getAlerts()])` when constructing `local`; after merge (`remote` present), persist `await repo.saveTrades(finalToPush.trades)` and `await repo.saveAlerts(finalToPush.alerts)` and update `persistedExtras` + refs.
   - In `handleExportLocalJson`: make callback `async`, read `await Promise.all([repo.getTrades(), repo.getAlerts()])`, and pass them to `serializeWorkspaceBackup(...)`.
   - In `handleImportLocalJson`: persist `await repo.saveTrades(cleaned.trades)` and `await repo.saveAlerts(cleaned.alerts)`, update `persistedExtras` + refs, and compare `cleaned.preferences.providerMode` / `cleaned.preferences.finnhubApiKey` against pre-import `currentPrefs`: when changed, invoke `await marketStore.getState().setProvider(createProvider(cleaned.preferences.providerMode, cleaned.preferences.finnhubApiKey))`.
3. **Token Refresh & Error Handling in `handleDeleteCloudVault`**:
   - Wrap body in `try/catch` (setting `setCloudSyncError(...)` on failure).
   - Refresh `activeSession` via `client.refreshSession(activeSession)` + `updateAuthSession(...)` whenever `activeSession.expiresAtMs < Date.now() + 60_000` before calling `client.deleteWorkspaceVault(currentSession)`.

---

### 3.3 Chart Overlays & Drag Cleanup (`AUD-009` & `AUD-010`)

#### `OverlayCanvas.tsx` & `TradeMarkerPlugin.tsx` (`AUD-009`)
1. In `OverlayCanvas.tsx` (~line 110):
   - Add `hostContext.ticker` to the draft/drag reset effect dependencies: `}, [activeTool, hostContext.ticker]);`.
2. In `OverlayCanvas.tsx` (~lines 340–353):
   - Validate every annotation payload before calling `plugin.renderAnnotation(...)`:
     ```ts
     const parsedPayload = plugin.payloadSchema.safeParse(effectiveAnnotation.payload);
     let safePayload: unknown;
     if (parsedPayload.success) {
       safePayload = parsedPayload.data;
     } else {
       const fallbackBase = plugin.createDefaultPayload(effectiveAnnotation.anchors);
       const mergedAttempt = plugin.payloadSchema.safeParse({
         ...(fallbackBase && typeof fallbackBase === 'object' ? fallbackBase : {}),
         ...(effectiveAnnotation.payload && typeof effectiveAnnotation.payload === 'object'
           ? effectiveAnnotation.payload
           : {}),
       });
       safePayload = mergedAttempt.success ? mergedAttempt.data : fallbackBase;
     }
     ```
   - Pass `payload: safePayload` into `plugin.renderAnnotation(...)`.
3. In `TradeMarkerPlugin.tsx` (~line 59):
   - Add a defensive guard `const displayPrice = Number.isFinite(payload.price) ? payload.price : anchor.price;` when formatting `${displayPrice.toFixed(2)}` as defense-in-depth.

#### `TrendlinePlugin.tsx`, `FibonacciPlugin.tsx`, `ChartContainer.tsx` (`AUD-010`)
1. **`TrendlinePlugin.tsx` (`TrendlineAnnotationComponent`, ~lines 62–72 & 285–325)**:
   - Normalize ray endpoints so right-to-left trendlines (`p2.x < p1.x`) start at the leftmost anchor (`p2`), pass through `p1`, and extend right:
     ```ts
     const isRightToLeftExtended = payload.extendRight && p2.x < p1.x;
     const startPt = isRightToLeftExtended ? p2 : p1;
     const endPt = isRightToLeftExtended ? p1 : p2;

     let lineX2 = endPt.x;
     let lineY2 = endPt.y;

     if (payload.extendRight && endPt.x !== startPt.x) {
       const targetX = Math.max(endPt.x, 3000);
       const slope = (endPt.y - startPt.y) / (endPt.x - startPt.x);
       lineX2 = targetX;
       lineY2 = startPt.y + slope * (targetX - startPt.x);
     }
     ```
   - Render all three `<line>` elements (hitbox, visible line, selected glow) with `x1={startPt.x} y1={startPt.y} x2={lineX2} y2={lineY2}`.
2. **`FibonacciPlugin.tsx` (`FibonacciAnnotationComponent`, ~lines 65–296)**:
   - Add `const activeDragCleanupRef = useRef<(() => void) | null>(null);` and `useEffect(() => () => { activeDragCleanupRef.current?.(); }, []);` (mirroring `TrendlinePlugin.tsx`).
   - In both `handleStartDragHandle` and `handleStartDragBody`, call `activeDragCleanupRef.current?.()` before registering new listeners, assign a cleanup callback that removes `mousemove`/`mouseup` and resets drag refs, and clear `activeDragCleanupRef.current = null` inside `handleMouseUp`.
3. **`ChartContainer.tsx` (~lines 848–906)**:
   - Add `const panDragCleanupRef = useRef<(() => void) | null>(null);` and invoke `panDragCleanupRef.current?.()` inside an unmount `useEffect(() => () => { panDragCleanupRef.current?.(); }, [])`.
   - In `onMouseDownCapture`, clean up any prior drag via `panDragCleanupRef.current?.()`, store the listener + `document.body.style.cursor = ''` cleanup in `panDragCleanupRef.current`, and null it out inside `handleWindowMouseUp`.

---

### 3.4 Journal Expectancy & Layered `Escape` Shortcuts (`AUD-015` & `AUD-016`)

#### `src/features/journal/JournalAnalyticsCard.tsx` (`AUD-015`)
- Replace `winRate * summary.averageWin - (1 - winRate) * summary.averageLoss` (~lines 99–105) with exact break-even-safe expectancy:
  ```ts
  const rawExpectancy =
    summary.closedTrades > 0
      ? summary.totalRealizedPnL / summary.closedTrades
      : 0;
  const computedExpectancy = Math.round(rawExpectancy * 100) / 100;
  ```
  (Mathematically identical to `(winCount / closedTrades) * averageWin - (lossCount / closedTrades) * averageLoss` without intermediate rounding drift.)

#### `src/features/news/NewsAiSettingsModal.tsx` & `src/features/workspace/useWorkspaceShortcuts.ts` (`AUD-016`)
1. **`NewsAiSettingsModal.tsx`**:
   - When `isOpen` is `true`, register a capture-phase `keydown` listener on `globalThis`:
     ```ts
     useEffect(() => {
       if (!isOpen || typeof globalThis.addEventListener !== 'function') {
         return;
       }
       const handleEscape = (e: KeyboardEvent) => {
         if (e.key === 'Escape') {
           e.preventDefault();
           e.stopPropagation();
           onClose();
         }
       };
       globalThis.addEventListener('keydown', handleEscape, true);
       return () => {
         globalThis.removeEventListener?.('keydown', handleEscape, true);
       };
     }, [isOpen, onClose]);
     ```
2. **`useWorkspaceShortcuts.ts` (~lines 59–68)**:
   - Guard the `Escape` branch so open modals or header popovers consume `Escape` first without tearing down Macro/News views:
     ```ts
     if (e.key === 'Escape') {
       if (e.defaultPrevented) {
         return;
       }
       const hasBlockingOverlay =
         typeof document !== 'undefined' &&
         Boolean(
           document.querySelector(
             '[aria-modal="true"], [data-testid="popover-backdrop"]'
           )
         );
       if (hasBlockingOverlay) {
         return;
       }
       annotationStore.getState().setActiveTool(null);
       annotationStore.getState().selectAnnotation(null);
       if (activeViewMode === 'macro') {
         onExitMacroView?.();
       } else if (activeViewMode === 'news') {
         onExitNewsView?.();
       }
       return;
     }
     ```

---

## 4. Swarm Work Division & Parallel Execution Plan

This slice is engineered for **zero-conflict parallel execution** using `/swarm` with isolated worker workspaces (`workspace: "share"`). Every worker in Wave 1 owns a **100% disjoint set of production AND test files** — no two concurrent workers ever edit the same source file or the same test file.

### 4.1 Execution DAG & Wave Topology

```mermaid
flowchart LR
  subgraph W1["Wave 1: Parallel Workers (10 workers, workspace: share)"]
    w1["server-hardening\n(AUD-001)"]
    w2["news-pipeline\n(AUD-002)"]
    w3["mcp-stdio\n(AUD-004)"]
    w4["market-providers\n(AUD-003, AUD-005)"]
    w5["store-lifecycle\n(AUD-006, AUD-007)"]
    w6["cloud-sync\n(AUD-008)"]
    w7["chart-overlays\n(AUD-009, AUD-010)"]
    w8["intraday-perf\n(AUD-011)"]
    w9["news-store-providers\n(AUD-013, AUD-014)"]
    w10["journal-shortcuts\n(AUD-015, AUD-016)"]
  end

  subgraph W2["Wave 2: Dependent Server Cache Bounds (workspace: share)"]
    w11["proxy-cache-bounds\n(AUD-012)"]
  end

  subgraph W3["Wave 3: Final Integration & Sign-Off (workspace: inherit)"]
    v["verifier\n(Full typecheck + test + build)"]
  end

  w1 --> w11
  w2 --> w11
  w11 --> v
  w3 --> v
  w4 --> v
  w5 --> v
  w6 --> v
  w7 --> v
  w8 --> v
  w9 --> v
  w10 --> v
```

> **Pipelining Tip for Coordinator**: As soon as `server-hardening` and `news-pipeline` finish, merge their two branches into the coordinator working copy immediately and spawn `proxy-cache-bounds` (`AUD-012`) while the other Wave 1 workers are still running.

### 4.2 Strict File Ownership Matrix (Zero Overlap Verification)

| Wave | Worker Name | Audit IDs | Owned Production Files | Owned Test Files |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `server-hardening` | `AUD-001` | `scripts/prod-server.mjs` | `src/test/e2e/prod-release-packaging.test.ts` |
| 1 | `news-pipeline` | `AUD-002` | `api/news-shared.mjs`, `api/news.mjs`, `src/core/analytics/newsScoring.ts` | `src/test/news-proxy.test.ts` |
| 1 | `mcp-stdio` | `AUD-004` | `src/mcp/server.mjs` | `src/mcp/__tests__/mcp-server.test.ts` |
| 1 | `market-providers` | `AUD-003`, `AUD-005` | `src/core/providers/YahooFinanceProvider.ts`, `src/core/providers/ResilientMarketDataProvider.ts` | `src/core/__tests__/yahoo-resilient-provider.test.ts` |
| 1 | `store-lifecycle` | `AUD-006`, `AUD-007` | `src/core/stores/marketStore.ts`, `src/core/stores/watchlistStore.ts`, `src/App.tsx` | `src/core/__tests__/audit-store-lifecycle.test.ts` `[NEW]` |
| 1 | `cloud-sync` | `AUD-008` | `src/core/serialization/workspaceExport.ts`, `src/features/workspace/useCloudSync.ts` | `src/core/__tests__/firebase-sync-and-gc.test.ts` |
| 1 | `chart-overlays` | `AUD-009`, `AUD-010` | `src/features/chart/overlays/OverlayCanvas.tsx`, `src/features/chart/overlays/plugins/TradeMarkerPlugin.tsx`, `src/features/chart/overlays/plugins/TrendlinePlugin.tsx`, `src/features/chart/overlays/plugins/FibonacciPlugin.tsx`, `src/features/chart/ChartContainer.tsx` | `src/features/chart/overlays/__tests__/overlay-alerts-and-drag.test.ts` |
| 1 | `intraday-perf` | `AUD-011` | `src/core/indicators/technicalIndicators.ts`, `src/core/analytics/tickerReport.ts` | `src/core/indicators/__tests__/intradayPriceLine.test.ts` |
| 1 | `news-store-providers` | `AUD-013`, `AUD-014` | `src/core/providers/DeterministicDemoNewsProvider.ts`, `src/core/providers/CachedNewsDataProvider.ts`, `src/core/stores/newsStore.ts` | `src/core/__tests__/news-core.test.ts` |
| 1 | `journal-shortcuts` | `AUD-015`, `AUD-016` | `src/core/schemas/trade.ts`, `src/features/journal/JournalAnalyticsCard.tsx`, `src/features/news/NewsAiSettingsModal.tsx`, `src/features/workspace/useWorkspaceShortcuts.ts` | `src/core/__tests__/trade-journal.test.ts`, `src/features/journal/__tests__/journal-analytics.test.ts`, `src/features/news/__tests__/news-ui.test.tsx` |
| 2 | `proxy-cache-bounds` | `AUD-012` | `api/news-shared.mjs`, `api/news.mjs`, `scripts/prod-server.mjs`, `vite.config.ts` | `src/test/news-proxy.test.ts`, `src/test/e2e/prod-release-packaging.test.ts` |
| 3 | `verifier` | All | *(Read-only verification)* | *(Runs full test suite, typecheck, build)* |

### 4.3 Ready-to-Use Worker Briefs (Copy/Adapt for `swarm` `add`)

> **Global Worker Rules (include in every brief)**:
> - Read `docs/specs/milestone-29-audit-hardening-and-swarm-plan.md` (your assigned section) before editing.
> - Edit **ONLY** your listed Owned Production Files and Owned Test Files. Do not touch any other files.
> - Respect `src/core/` purity: never write `window`, `document`, `localStorage`, or `HTMLElement` even as local variable names inside `src/core/**`.
> - Commit or leave a clean diff in your shared workspace, run your targeted Vitest + `npm run typecheck`, and report exact command results back to `@coordinator`.

1. **`server-hardening`** (`workspace: "share"`):
   - **Owns**: `scripts/prod-server.mjs`, `src/test/e2e/prod-release-packaging.test.ts`.
   - **Task**: Implement `AUD-001` (Section 2.1). Tighten `rewriteYahooProxyPath` boundary, wrap `new URL` + `decodeURIComponent` with 400 + null-byte rejection, enforce `path.relative` sibling-dir traversal protection, and add top-level `try/catch` in `createMarketViewServer`.
   - **Done when**: `npx vitest run src/test/e2e/prod-release-packaging.test.ts` passes including malformed `%E0%A4%A` (`400`, server survives) and sibling-dir `%2e%2e/<basename>-sibling/secret.txt` (`403`) + `/api/yahoo-settings` tests.

2. **`news-pipeline`** (`workspace: "share"`):
   - **Owns**: `api/news-shared.mjs`, `api/news.mjs`, `src/core/analytics/newsScoring.ts`, `src/test/news-proxy.test.ts`.
   - **Task**: Implement `AUD-002` (Section 2.2). Add `escapeRegExpLiteral` / `buildSafeTickerMentionRegex`, replace unsafe `.replace('.', '\\.')` regexes in `api/news-shared.mjs` and `src/core/analytics/newsScoring.ts`, enforce `code <= 0x10ffff` in `decodeXmlEntities`, validate `relatedTickers` via `validateTickerSymbol` (cap 12), and wrap `handleStorySummary` awaits in `try/catch`.
   - **Done when**: `npm run typecheck && npx vitest run src/test/news-proxy.test.ts src/core/__tests__/architecture-boundaries.test.ts` passes with out-of-range XML entity and malformed ticker (`['NVDA(', '[BAD', '^VIX']`) tests.

3. **`mcp-stdio`** (`workspace: "share"`):
   - **Owns**: `src/mcp/server.mjs`, `src/mcp/__tests__/mcp-server.test.ts`.
   - **Task**: Implement `AUD-004` (Section 2.4). Remove competing `readline.createInterface`, replace string framing with single `Buffer` UTF-8 byte framing supporting both `Content-Length` and NDJSON, and add finite-positive validation + short-side direction support in `calculate_position_size`.
   - **Done when**: `npx vitest run src/mcp/__tests__/mcp-server.test.ts` passes including multi-byte UTF-8 (`"NVDA — 🚀"`) framed request with trailing `\n` (asserting exactly 1 response) and short-side `calculate_position_size` (`entryPrice: 125, stopLossPrice: 130`).

4. **`market-providers`** (`workspace: "share"`):
   - **Owns**: `src/core/providers/YahooFinanceProvider.ts`, `src/core/providers/ResilientMarketDataProvider.ts`, `src/core/__tests__/yahoo-resilient-provider.test.ts`.
   - **Task**: Implement `AUD-003` and `AUD-005` (Section 2.3). Fix `YahooFinanceProvider.extractQuoteFromResult` `previousClose` priority, restrict `recentCandleQuotes` caching to `interval === '1d'`, and prevent `ResilientMarketDataProvider.getCandles` from falling back to demo candles once `hasPrimaryCandlesSucceeded` is `true`.
   - **Done when**: `npm run typecheck && npx vitest run src/core/__tests__/yahoo-resilient-provider.test.ts src/core/__tests__/architecture-boundaries.test.ts` passes including `range=2y`/`range=5d` `previousClose` tests and HTTP 429 uncached candle rejection tests.

5. **`store-lifecycle`** (`workspace: "share"`):
   - **Owns**: `src/core/stores/marketStore.ts`, `src/core/stores/watchlistStore.ts`, `src/App.tsx`, `src/core/__tests__/audit-store-lifecycle.test.ts` `[NEW]`.
   - **Task**: Implement `AUD-006` and `AUD-007` (Sections 2.5 & 3.1). Add `providerEpoch`/`activeQuoteRequestId` guards and state resets in `marketStore.ts`, update `watchlistStore.deleteWatchlist` to return `Promise<boolean>`, guard `[activeWatchlistId]` effect with `isHydrated`, chain `setProvider(...).then(refreshQuotes)`, and conditionally call `recordTombstone` only when deleted.
   - **Done when**: `npm run typecheck && npx vitest run src/core/__tests__/audit-store-lifecycle.test.ts src/core/__tests__/watchlist-store.test.ts src/core/__tests__/architecture-boundaries.test.ts` passes.

6. **`cloud-sync`** (`workspace: "share"`):
   - **Owns**: `src/core/serialization/workspaceExport.ts`, `src/features/workspace/useCloudSync.ts`, `src/core/__tests__/firebase-sync-and-gc.test.ts`.
   - **Task**: Implement `AUD-008` (Sections 2.6 & 3.2). Change `mergeCollections` to strict `>` with alert status progression (`DISMISSED > TRIGGERED > ACTIVE`), add `linkedAnnotationId` to `computeWorkspaceContentHash`, load & save `trades`/`alerts` across sync/export/import in `useCloudSync.ts`, sync provider on JSON import, and refresh expired token + `try/catch` in `handleDeleteCloudVault`.
   - **Done when**: `npm run typecheck && npx vitest run src/core/__tests__/firebase-sync-and-gc.test.ts src/core/__tests__/workspace-export.test.ts src/core/__tests__/architecture-boundaries.test.ts` passes.

7. **`chart-overlays`** (`workspace: "share"`):
   - **Owns**: `src/features/chart/overlays/OverlayCanvas.tsx`, `src/features/chart/overlays/plugins/TradeMarkerPlugin.tsx`, `src/features/chart/overlays/plugins/TrendlinePlugin.tsx`, `src/features/chart/overlays/plugins/FibonacciPlugin.tsx`, `src/features/chart/ChartContainer.tsx`, `src/features/chart/overlays/__tests__/overlay-alerts-and-drag.test.ts`.
   - **Task**: Implement `AUD-009` and `AUD-010` (Section 3.3). Reset `OverlayCanvas` draft/drag on `hostContext.ticker`, validate payloads via `plugin.payloadSchema.safeParse` with default fallback, fix RTL extended `TrendlinePlugin` ray geometry, and add unmount `window` listener + cursor cleanups to `FibonacciPlugin` and `ChartContainer`.
   - **Done when**: `npm run typecheck && npx vitest run src/features/chart/overlays/__tests__/overlay-alerts-and-drag.test.ts src/features/chart/overlays/__tests__/fibonacci-plugin.test.ts src/features/chart/__tests__/ChartContainer.test.tsx` passes.

8. **`intraday-perf`** (`workspace: "share"`):
   - **Owns**: `src/core/indicators/technicalIndicators.ts`, `src/core/analytics/tickerReport.ts`, `src/core/indicators/__tests__/intradayPriceLine.test.ts`.
   - **Task**: Implement `AUD-011` (Section 2.7). Remove inner-loop `IntradayPricePointSchema.parse()` in `buildIntradayPricePoints`, add `toTradingDayBucket` (preserving exact UTC-midnight test fixtures while fixing US extended-hours midnight spillover), and add 18h intraday cluster fallback in `extractLatestTradingDaySession`.
   - **Done when**: `npm run typecheck && npx vitest run src/core/indicators/__tests__/intradayPriceLine.test.ts src/features/chart/__tests__/daily-session-split-view.test.ts src/core/__tests__/technical-indicators.test.ts src/core/__tests__/architecture-boundaries.test.ts` passes.

9. **`news-store-providers`** (`workspace: "share"`):
   - **Owns**: `src/core/providers/DeterministicDemoNewsProvider.ts`, `src/core/providers/CachedNewsDataProvider.ts`, `src/core/stores/newsStore.ts`, `src/core/__tests__/news-core.test.ts`.
   - **Task**: Implement `AUD-013` and `AUD-014` (Section 2.9). Use runtime `Date.now()` in `DeterministicDemoNewsProvider` outside `NODE_ENV === 'test'`, hash BYOK/Finnhub API keys in `CachedNewsDataProvider` cache keys (normalizing `undefined` & `{}`), clear all news caches in `newsStore.setByokLlmConfig`, and support `tickerNewsBySymbol` stories in `newsStore.loadStorySummary`.
   - **Done when**: `npm run typecheck && npx vitest run src/core/__tests__/news-core.test.ts src/core/__tests__/architecture-boundaries.test.ts` passes.

10. **`journal-shortcuts`** (`workspace: "share"`):
    - **Owns**: `src/core/schemas/trade.ts`, `src/features/journal/JournalAnalyticsCard.tsx`, `src/features/news/NewsAiSettingsModal.tsx`, `src/features/workspace/useWorkspaceShortcuts.ts`, `src/core/__tests__/trade-journal.test.ts`, `src/features/journal/__tests__/journal-analytics.test.ts`, `src/features/news/__tests__/news-ui.test.tsx`.
    - **Task**: Implement `AUD-015` and `AUD-016` (Sections 2.10 & 3.4). Skip null-PnL closed trades before incrementing `closedTrades` in `calculateJournalSummary`, compute break-even-safe expectancy in `JournalAnalyticsCard`, add capture-phase `Escape` dismissal to `NewsAiSettingsModal`, and guard `Escape` view-exit in `useWorkspaceShortcuts` against `e.defaultPrevented` and `[aria-modal="true"], [data-testid="popover-backdrop"]`.
    - **Done when**: `npm run typecheck && npx vitest run src/core/__tests__/trade-journal.test.ts src/features/journal/__tests__/journal-analytics.test.ts src/features/news/__tests__/news-ui.test.tsx src/core/__tests__/architecture-boundaries.test.ts` passes.

11. **`proxy-cache-bounds`** *(Wave 2 — launch after merging `server-hardening` + `news-pipeline`, `workspace: "share"`)*:
    - **Owns**: `api/news-shared.mjs`, `api/news.mjs`, `scripts/prod-server.mjs`, `vite.config.ts`, `src/test/news-proxy.test.ts`, `src/test/e2e/prod-release-packaging.test.ts`.
    - **Task**: Implement `AUD-012` (Section 2.8). Export `setBoundedCache` & `touchBoundedCache` in `api/news-shared.mjs` and bound all TTL caches across `api/news-shared.mjs` (`articleExtractCache`), `api/news.mjs` (`tickerCache`, `earningsCache`, `curateCache`, `storySummaryCache`), `scripts/prod-server.mjs` (`responseCache`, `macroCache`), and `vite.config.ts` (Yahoo + FRED dev caches).
    - **Done when**: `npm run typecheck && npx vitest run src/test/news-proxy.test.ts src/test/e2e/prod-release-packaging.test.ts` passes with capacity-eviction assertions.

12. **`verifier`** *(Wave 3 — launch after ALL branches merged into coordinator workspace, `workspace: "inherit"`)*:
    - **Task**: Run `npm run typecheck`, `npm run test`, `npm run build`, and audit the combined `git diff` against every item in Section 6. Report any regressions before killing workers.

### 4.4 Coordinator Merge Protocol
1. Merge `server-hardening` and `news-pipeline` first; immediately spawn `proxy-cache-bounds` (`AUD-012`) from the updated working copy.
2. Merge remaining Wave 1 workers as they complete (strictly zero merge conflicts guaranteed by the File Ownership Matrix).
3. Merge `proxy-cache-bounds` when complete.
4. Run `verifier` on the integrated working copy (`npm run typecheck && npm run test && npm run build`).
5. Only `kill` workers after `verifier` signs off green.

---

## 5. Ordered File Manifest

Ordered from zero-dependency schemas/helpers up to providers, stores, server/proxy, UI/overlays, and tests:

### Schemas, Analytics & Core Helpers
1. `[MODIFY]` `src/core/schemas/trade.ts` — Guard `pnl === null` before `closedTrades += 1` (`AUD-015`).
2. `[MODIFY]` `src/core/indicators/technicalIndicators.ts` — Add `toTradingDayBucket`, remove inner-loop `IntradayPricePointSchema.parse()` (`AUD-011`).
3. `[MODIFY]` `src/core/analytics/tickerReport.ts` — Use `toTradingDayBucket` + 18h cluster fallback in `extractLatestTradingDaySession` (`AUD-011`).
4. `[MODIFY]` `src/core/analytics/newsScoring.ts` — Export `escapeRegExpLiteral` / `buildSafeTickerMentionRegex`, replace unsafe ticker regexes (`AUD-002`).
5. `[MODIFY]` `src/core/serialization/workspaceExport.ts` — Strict `>` merge tie-breaking, alert status progression, `linkedAnnotationId` hash (`AUD-008`).

### Headless Providers & Stores
6. `[MODIFY]` `src/core/providers/YahooFinanceProvider.ts` — Accurate 1d `previousClose` extraction, limit `recentCandleQuotes` to `interval === '1d'` (`AUD-003`).
7. `[MODIFY]` `src/core/providers/ResilientMarketDataProvider.ts` — Never silently fall back to demo candles once `hasPrimaryCandlesSucceeded` is `true` (`AUD-005`).
8. `[MODIFY]` `src/core/providers/DeterministicDemoNewsProvider.ts` — Runtime `Date.now()` clock outside `NODE_ENV === 'test'` (`AUD-013`).
9. `[MODIFY]` `src/core/providers/CachedNewsDataProvider.ts` — FNV-1a credential fingerprints in cache keys, normalize `undefined`/`{}`, `'all'`/`'summaries'` `clearCache` (`AUD-014`).
10. `[MODIFY]` `src/core/stores/marketStore.ts` — `providerEpoch` / `activeQuoteRequestId` guards and `setProvider` resets (`AUD-006`).
11. `[MODIFY]` `src/core/stores/watchlistStore.ts` — Return `Promise<boolean>` from `deleteWatchlist` (`AUD-007`).
12. `[MODIFY]` `src/core/stores/newsStore.ts` — Clear all news caches on BYOK update; support `tickerNewsBySymbol` in `loadStorySummary` (`AUD-014`).

### Server, Proxy & MCP Transport
13. `[MODIFY]` `scripts/prod-server.mjs` — `URIError`/null-byte/traversal/Yahoo-boundary/top-level guards (`AUD-001`), then bounded `responseCache`/`macroCache` (`AUD-012`).
14. `[MODIFY]` `api/news-shared.mjs` — Safe ticker regex + `decodeXmlEntities` `0x10ffff` guard (`AUD-002`), then `setBoundedCache`/`touchBoundedCache` + bounded `articleExtractCache` (`AUD-012`).
15. `[MODIFY]` `api/news.mjs` — Validate `relatedTickers` + `handleStorySummary` try/catch (`AUD-002`), then bound all 4 endpoint caches (`AUD-012`).
16. `[MODIFY]` `vite.config.ts` — Bound Yahoo & FRED dev middleware caches (`AUD-012`).
17. `[MODIFY]` `src/mcp/server.mjs` — Single raw `Buffer` UTF-8 framing + `calculate_position_size` validation & short-side targets (`AUD-004`).

### UI, Hooks & Chart Overlay Plugins
18. `[MODIFY]` `src/App.tsx` — `isHydrated` guard on `[activeWatchlistId]` quote refresh, chained `setProvider().then(refreshQuotes)` (`AUD-006`), conditional `recordTombstone` (`AUD-007`).
19. `[MODIFY]` `src/features/workspace/useCloudSync.ts` — Persist/load trades & alerts, import provider sync, vault delete token refresh + try/catch (`AUD-008`).
20. `[MODIFY]` `src/features/chart/overlays/OverlayCanvas.tsx` — Reset drafts on `hostContext.ticker`, validate payloads via `plugin.payloadSchema.safeParse` (`AUD-009`).
21. `[MODIFY]` `src/features/chart/overlays/plugins/TradeMarkerPlugin.tsx` — Defensive finite price fallback (`AUD-009`).
22. `[MODIFY]` `src/features/chart/overlays/plugins/TrendlinePlugin.tsx` — Leftmost-to-rightmost RTL ray projection (`AUD-010`).
23. `[MODIFY]` `src/features/chart/overlays/plugins/FibonacciPlugin.tsx` — `activeDragCleanupRef` unmount listener cleanup (`AUD-010`).
24. `[MODIFY]` `src/features/chart/ChartContainer.tsx` — `panDragCleanupRef` unmount listener & cursor cleanup (`AUD-010`).
25. `[MODIFY]` `src/features/journal/JournalAnalyticsCard.tsx` — Break-even-safe expectancy formula (`AUD-015`).
26. `[MODIFY]` `src/features/news/NewsAiSettingsModal.tsx` — Capture-phase `Escape` dismissal (`AUD-016`).
27. `[MODIFY]` `src/features/workspace/useWorkspaceShortcuts.ts` — Respect `e.defaultPrevented` and open modals/popovers on `Escape` (`AUD-016`).

### Verification Tests
28. `[NEW]` `src/core/__tests__/audit-store-lifecycle.test.ts` (`AUD-006`, `AUD-007`).
29. `[MODIFY]` `src/test/e2e/prod-release-packaging.test.ts` (`AUD-001`, `AUD-012`).
30. `[MODIFY]` `src/test/news-proxy.test.ts` (`AUD-002`, `AUD-012`).
31. `[MODIFY]` `src/mcp/__tests__/mcp-server.test.ts` (`AUD-004`).
32. `[MODIFY]` `src/core/__tests__/yahoo-resilient-provider.test.ts` (`AUD-003`, `AUD-005`).
33. `[MODIFY]` `src/core/__tests__/firebase-sync-and-gc.test.ts` (`AUD-008`).
34. `[MODIFY]` `src/features/chart/overlays/__tests__/overlay-alerts-and-drag.test.ts` (`AUD-009`, `AUD-010`).
35. `[MODIFY]` `src/core/indicators/__tests__/intradayPriceLine.test.ts` (`AUD-011`).
36. `[MODIFY]` `src/core/__tests__/news-core.test.ts` (`AUD-013`, `AUD-014`).
37. `[MODIFY]` `src/core/__tests__/trade-journal.test.ts` & `src/features/journal/__tests__/journal-analytics.test.ts` (`AUD-015`).
38. `[MODIFY]` `src/features/news/__tests__/news-ui.test.tsx` (`AUD-016`).

---

## 6. Verification & Test Matrix

### 6.1 Required Automated Test Cases
| Audit ID | Test File | Required Assertions |
| :--- | :--- | :--- |
| `AUD-001` | `src/test/e2e/prod-release-packaging.test.ts` | (1) `GET /%E0%A4%A` returns `400` and subsequent `GET /` returns `200`; (2) `GET /%2e%2e/<basename>-sibling/secret.txt` returns `403`; (3) `rewriteYahooProxyPath('/api/yahoo-settings') === null`. |
| `AUD-002` | `src/test/news-proxy.test.ts` | (1) `parseNewsRssXml` with `&#x110000;` and `&#9999999;` parses cleanly without throwing `RangeError`; (2) `POST /api/news/story-summary` with `relatedTickers: ['NVDA(', '[BAD', '^VIX']` returns `200` and clean extractive output; (3) `buildSafeTickerMentionRegex('^VIX')` matches `"Stocks fell as ^VIX jumped 12%."`. |
| `AUD-003` | `src/core/__tests__/yahoo-resilient-provider.test.ts` | `range=2y` / `range=5d` payload with `meta.chartPreviousClose: 100.0`, no `meta.previousClose`, last two daily closes `[224.0, 229.45]`, `regularMarketPrice: 229.45` -> `getCandles` + `getQuote` yield `previousClose: 224.0`, `change: 5.45`; `15m` `getCandles` does NOT populate `recentCandleQuotes`. |
| `AUD-004` | `src/mcp/__tests__/mcp-server.test.ts` | (1) `Content-Length`-framed request containing `"NVDA — 🚀"` + trailing `\n` emits **exactly 1** valid JSON-RPC response frame without hanging; (2) `calculate_position_size` with `entryPrice: 125, stopLossPrice: 130` computes downside `twoR_Target` (`$115.00`) and `threeR_Target` (`$110.00`), and rejects non-positive/NaN inputs. |
| `AUD-005` | `src/core/__tests__/yahoo-resilient-provider.test.ts` | After `primary.getCandles` succeeds on `AAPL`, throwing HTTP `429` on uncached `MSFT` causes `resilient.getCandles({ ticker: 'MSFT', timeframe: '1D' })` to reject with the `429` error rather than returning synthetic demo candles. |
| `AUD-006` | `src/core/__tests__/audit-store-lifecycle.test.ts` | Slow initial provider's `getQuote` and `ensureIntradayCandles` resolving *after* `setProvider(fastProvider)` completes do NOT overwrite `quotesByTicker` or `intradayCandlesByTicker` from `fastProvider`. |
| `AUD-007` | `src/core/__tests__/audit-store-lifecycle.test.ts` | `deleteWatchlist(soleId)` when `watchlists.length === 1` returns `false`, keeping `deletedIds` untouched and surviving `garbageCollectWorkspace`. |
| `AUD-008` | `src/core/__tests__/firebase-sync-and-gc.test.ts` | (1) Local `'TRIGGERED'` and `'DISMISSED'` alerts are NOT overwritten by remote `'ACTIVE'` alerts with identical `createdAt`; (2) mutating `TradeEntry.linkedAnnotationId` changes `computeWorkspaceContentHash`. |
| `AUD-009` | `src/features/chart/overlays/__tests__/overlay-alerts-and-drag.test.ts` | Rendering `OverlayCanvas` via `renderToStaticMarkup` with a `trade_marker` having `payload: {}` and a `trendline` having `payload: {}` succeeds without throwing `TypeError` or emitting `strokeWidth="NaN"`. |
| `AUD-010` | `src/features/chart/overlays/__tests__/overlay-alerts-and-drag.test.ts` | `TrendlinePlugin` with `p1.x = 400, p2.x = 150, payload.extendRight = true` renders `<line>` starting at `x1="150"` extending through `400` to `x2="3000"`. |
| `AUD-011` | `src/core/indicators/__tests__/intradayPriceLine.test.ts` | (1) 365 daily + 600 intraday candles benchmark produces valid `IntradayPricePoint` outputs matching schema without inner-loop `.parse()`; (2) US extended-hours intraday bar at `00:30 UTC` joins to prior US trading day's daily bar rather than spilling into `D + 1`. |
| `AUD-012` | `src/test/news-proxy.test.ts` & `src/test/e2e/prod-release-packaging.test.ts` | Issuing `> maxEntries` unique cacheable requests evicts oldest entries while keeping most recent keys as `HIT`. |
| `AUD-013` | `src/core/__tests__/news-core.test.ts` | `new DeterministicDemoNewsProvider({ nowSec: () => Math.floor(Date.parse('2026-12-08T12:00:00Z') / 1000) })` returns market stories within 48h of `nowSec` and `getTickerEarnings('NVDA').nextEarningsDate > '2026-12-08'`. |
| `AUD-014` | `src/core/__tests__/news-core.test.ts` | (1) `CachedNewsDataProvider` triggers a fresh inner fetch when `byokLlmConfig.apiKey` rotates under identical `provider`/`model`/`baseUrl` and treats `undefined` / `{}` as the same cache key; (2) `newsStore.loadStorySummary(tickerOnlyStoryId)` enriches the story inside `tickerNewsBySymbol`. |
| `AUD-015` | `src/core/__tests__/trade-journal.test.ts` & `src/features/journal/__tests__/journal-analytics.test.ts` | 3 closed trades (`+$100`, `$0`, `-$50`) + 1 malformed `CLOSED` trade without `exitPrice` yield `closedTrades === 3` and `computedExpectancy === 16.67`. |
| `AUD-016` | `src/features/news/__tests__/news-ui.test.tsx` | Dispatching `Escape` while `NewsAiSettingsModal` (`aria-modal="true"`) or `[data-testid="popover-backdrop"]` is active closes the modal/popover without invoking `onExitNewsView` / `onExitMacroView`. |

### 6.2 Final Sign-Off Commands (`verifier`)
```bash
npm run typecheck
npm run test
npm run build
```
All three commands must exit with code `0`, including `src/core/__tests__/architecture-boundaries.test.ts`.
