import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { ALLOWED_FRED_SERIES_IDS } from './src/core/schemas/macro';
import newsApiHandler from './api/news.mjs';
import { setBoundedCache, touchBoundedCache } from './api/news-shared.mjs';

/**
 * Clean server-side middleware for `/api/yahoo/*` that:
 * 1. Performs clean Node.js `fetch()` with only `User-Agent: Mozilla/5.0`
 *    (stripping browser `Origin`, `Referer`, `Cookie`, and `Sec-Fetch-*` headers
 *    that cause Yahoo Finance's edge server to reject proxied browser requests).
 * 2. Caches responses in Node memory (10s for quotes, 45s for candles/search)
 *    and deduplicates concurrent in-flight requests to prevent HTTP 429 burst blocks.
 * 3. Automatically fails over between `query1.finance.yahoo.com` and `query2.finance.yahoo.com`,
 *    and serves last-known-good cached real data if upstream ever blips.
 */
function yahooFinanceApiPlugin(): Plugin {
  const YAHOO_CACHE_MAX_ENTRIES = 250;
  const cache = new Map<string, { body: string; expiresAt: number }>();
  const inFlight = new Map<string, Promise<string>>();

  const UPSTREAMS = [
    'https://query1.finance.yahoo.com',
    'https://query2.finance.yahoo.com',
  ];

  async function fetchFromYahoo(targetPath: string): Promise<string> {
    let lastError: Error | null = null;
    for (const host of UPSTREAMS) {
      try {
        const res = await fetch(`${host}${targetPath}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Accept: 'application/json',
          },
        });
        if (res.ok) {
          return await res.text();
        }
        lastError = new Error(`Yahoo upstream ${host} returned HTTP ${res.status}`);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastError ?? new Error('All Yahoo Finance upstreams failed');
  }

  const middleware = async (
    req: { url?: string },
    res: {
      statusCode: number;
      setHeader(name: string, value: string): void;
      end(body: string): void;
    },
    next: () => void
  ) => {
    if (!req.url || !req.url.startsWith('/api/yahoo/')) {
      next();
      return;
    }

    const targetPath = req.url.replace(/^\/api\/yahoo/, '');
    const now = Date.now();
    const existing = cache.get(targetPath);

    if (existing && existing.expiresAt > now) {
      touchBoundedCache(cache, targetPath);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-MarketView-Cache', 'HIT');
      res.end(existing.body);
      return;
    }

    let promise = inFlight.get(targetPath);
    if (!promise) {
      promise = fetchFromYahoo(targetPath).finally(() => {
        inFlight.delete(targetPath);
      });
      inFlight.set(targetPath, promise);
    }

    try {
      const body = await promise;
      const isQuotePoll =
        targetPath.includes('range=5d') && targetPath.includes('interval=1d');
      const ttlMs = isQuotePoll ? 10_000 : 45_000;
      const writeNow = Date.now();
      setBoundedCache(
        cache,
        targetPath,
        { body, expiresAt: writeNow + ttlMs },
        YAHOO_CACHE_MAX_ENTRIES,
        (v: { expiresAt: number }) => v.expiresAt <= writeNow
      );

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-MarketView-Cache', 'MISS');
      res.end(body);
    } catch (err) {
      // If upstream transiently fails, serve stale real data if available
      if (existing) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('X-MarketView-Cache', 'STALE');
        res.end(existing.body);
        return;
      }
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Yahoo upstream error',
        })
      );
    }
  };

  return {
    name: 'marketview-yahoo-finance-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

/**
 * Clean server-side middleware for `/api/macro/fred?id=<SERIES_ID>`:
 * 1. Validates requested series ID against ALLOWED_FRED_SERIES_IDS (no open proxy).
 * 2. Caches CSV responses for 1 hour (3_600_000 ms) with in-flight deduplication.
 * 3. Serves stale cached CSV on transient upstream errors (`X-MarketView-Cache: STALE`).
 */
function fredMacroApiPlugin(): Plugin {
  const MACRO_TTL_MS = 3_600_000;
  const FRED_CACHE_MAX_ENTRIES = 64;
  const cache = new Map<string, { body: string; expiresAt: number }>();
  const inFlight = new Map<string, Promise<string>>();

  async function fetchFromFred(seriesId: string): Promise<string> {
    const res = await fetch(
      `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(
        seriesId
      )}`,
      {
        headers: {
          'User-Agent': 'curl/8.5.0',
          Accept: '*/*',
        },
      }
    );
    if (!res.ok) {
      throw new Error(`FRED upstream returned HTTP ${res.status}`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const body = await res.text();
    if (contentType.includes('text/html') || body.trimStart().startsWith('<')) {
      throw new Error('FRED upstream returned unexpected HTML response');
    }
    return body;
  }

  const middleware = async (
    req: { url?: string; method?: string },
    res: {
      statusCode: number;
      setHeader(name: string, value: string): void;
      end(body: string): void;
    },
    next: () => void
  ) => {
    if (!req.url || !req.url.startsWith('/api/macro/')) {
      next();
      return;
    }

    const parsed = new URL(req.url, 'http://localhost');
    if (parsed.pathname !== '/api/macro/fred') {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Unsupported FRED series id' }));
      return;
    }

    const seriesId = (parsed.searchParams.get('id') || '').trim();
    if (!ALLOWED_FRED_SERIES_IDS.has(seriesId)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Unsupported FRED series id' }));
      return;
    }

    const now = Date.now();
    const existing = cache.get(seriesId);
    if (existing && existing.expiresAt > now) {
      touchBoundedCache(cache, seriesId);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Cache-Control',
        's-maxage=3600, stale-while-revalidate=86400'
      );
      res.setHeader('X-MarketView-Cache', 'HIT');
      res.end(existing.body);
      return;
    }

    let promise = inFlight.get(seriesId);
    if (!promise) {
      promise = fetchFromFred(seriesId).finally(() => {
        inFlight.delete(seriesId);
      });
      inFlight.set(seriesId, promise);
    }

    try {
      const body = await promise;
      const writeNow = Date.now();
      setBoundedCache(
        cache,
        seriesId,
        { body, expiresAt: writeNow + MACRO_TTL_MS },
        FRED_CACHE_MAX_ENTRIES,
        (v: { expiresAt: number }) => v.expiresAt <= writeNow
      );

      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Cache-Control',
        's-maxage=3600, stale-while-revalidate=86400'
      );
      res.setHeader('X-MarketView-Cache', 'MISS');
      res.end(body);
    } catch (err) {
      if (existing) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Cache-Control',
          's-maxage=3600, stale-while-revalidate=86400'
        );
        res.setHeader('X-MarketView-Cache', 'STALE');
        res.end(existing.body);
        return;
      }
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'FRED upstream error',
        })
      );
    }
  };

  return {
    name: 'marketview-fred-macro-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

/**
 * Clean server-side middleware for `/api/news/*` delegating to `api/news.mjs`:
 * - `GET /api/news/feed` (allowlisted financial RSS aggregation)
 * - `GET /api/news/ticker?symbol=<TICKER>` (validated Yahoo ticker RSS)
 * - `GET /api/news/status` (server LLM configuration check, never leaks secrets)
 * - `POST /api/news/curate` (Stage-2 Gemini / OpenAI-compatible or BYOK curation)
 */
function marketNewsApiPlugin(): Plugin {
  const middleware = async (
    req: {
      url?: string;
      method?: string;
      headers?: Record<string, string | string[] | undefined>;
    },
    res: {
      statusCode: number;
      setHeader(name: string, value: string): void;
      end(body: string): void;
    },
    next: () => void
  ) => {
    const rawUrl = req.url || '';
    if (
      rawUrl !== '/api/news' &&
      !rawUrl.startsWith('/api/news/') &&
      !rawUrl.startsWith('/api/news?')
    ) {
      next();
      return;
    }

    await newsApiHandler(req as never, res as never);
  };

  return {
    name: 'marketview-market-news-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [
    react(),
    tailwindcss(),
    yahooFinanceApiPlugin(),
    fredMacroApiPlugin(),
    marketNewsApiPlugin(),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-charts': ['lightweight-charts'],
          'vendor-react': ['react', 'react-dom'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
