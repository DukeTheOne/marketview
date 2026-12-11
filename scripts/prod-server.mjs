import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ALLOWED_NEWS_FEEDS,
  setBoundedCache,
  TICKER_SYMBOL_REGEX,
  touchBoundedCache,
} from '../api/news-shared.mjs';
import { createNewsProxyHandler } from '../api/news.mjs';

export { ALLOWED_NEWS_FEEDS, TICKER_SYMBOL_REGEX };

export const YAHOO_UPSTREAM_HOSTS = [
  'https://query1.finance.yahoo.com',
  'https://query2.finance.yahoo.com',
];

export const YAHOO_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

export const QUOTE_TTL_MS = 10_000;
export const CANDLE_TTL_MS = 45_000;
export const MACRO_TTL_MS = 3_600_000;

export const ALLOWED_FRED_SERIES_IDS = new Set([
  'CPIAUCSL',
  'PCEPILFE',
  'PPIFIS',
  'UNRATE',
  'PAYEMS',
  'ICSA',
  'FEDFUNDS',
  'DGS10',
  'T10Y2Y',
  'A191RL1Q225SBEA',
  'RSAFS',
  'UMCSENT',
]);

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/**
 * Rewrites an incoming `/api/yahoo/*` request URL to the upstream Yahoo Finance path + query.
 * Returns null if the request URL does not target `/api/yahoo`.
 *
 * @param {string} rawUrl
 * @returns {string | null}
 */
export function rewriteYahooProxyPath(rawUrl) {
  if (
    !rawUrl ||
    (rawUrl !== '/api/yahoo' &&
      !rawUrl.startsWith('/api/yahoo/') &&
      !rawUrl.startsWith('/api/yahoo?'))
  ) {
    return null;
  }
  const stripped = rawUrl.slice('/api/yahoo'.length);
  if (!stripped || stripped === '/') {
    return '/';
  }
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

/**
 * Checks whether an incoming URL targets `/api/macro`.
 * Returns parsed seriesId (or empty string if invalid) when targeting `/api/macro`,
 * or `null` if the request does not target `/api/macro`.
 *
 * @param {string} rawUrl
 * @returns {{ valid: boolean; seriesId: string | null } | null}
 */
export function parseMacroProxyRequest(rawUrl) {
  if (!rawUrl || !rawUrl.startsWith('/api/macro')) {
    return null;
  }
  const parsed = new URL(rawUrl, 'http://localhost');
  if (parsed.pathname !== '/api/macro/fred') {
    return { valid: false, seriesId: null };
  }
  const seriesId = (parsed.searchParams.get('id') || '').trim();
  if (!ALLOWED_FRED_SERIES_IDS.has(seriesId)) {
    return { valid: false, seriesId: null };
  }
  return { valid: true, seriesId };
}

/**
 * Checks whether an incoming request URL targets `/api/news/*`.
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isNewsProxyRequest(rawUrl) {
  if (!rawUrl) {
    return false;
  }
  return (
    rawUrl === '/api/news' ||
    rawUrl.startsWith('/api/news/') ||
    rawUrl.startsWith('/api/news?')
  );
}

/**
 * Determines cache TTL (10s for quotes, 45s for historical candles).
 *
 * @param {string} upstreamPath
 * @returns {number}
 */
export function getYahooCacheTtlMs(upstreamPath) {
  if (
    upstreamPath.includes('/v7/finance/quote') ||
    (upstreamPath.includes('range=1d') && upstreamPath.includes('interval=1m')) ||
    (upstreamPath.includes('range=5d') && upstreamPath.includes('interval=1d'))
  ) {
    return QUOTE_TTL_MS;
  }
  if (upstreamPath.includes('/v8/finance/chart/')) {
    return CANDLE_TTL_MS;
  }
  return QUOTE_TTL_MS;
}

/**
 * Creates a standalone MarketView production HTTP server with:
 * - `/api/yahoo/*` resilient caching + failover proxy
 * - `dist/` static asset serving + SPA fallback to `dist/index.html`
 *
 * @param {{
 *   distDir?: string;
 *   port?: number;
 *   fetchImpl?: typeof fetch;
 *   maxYahooCacheEntries?: number;
 *   maxMacroCacheEntries?: number;
 *   macroTtlMs?: number;
 * }} [options]
 */
export function createMarketViewServer(options = {}) {
  const distDir = path.resolve(options.distDir ?? path.resolve(process.cwd(), 'dist'));
  const port = Number(options.port ?? process.env.PORT ?? 4173);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  /** @type {Map<string, { body: string; status: number; contentType: string; timestamp: number; ttlMs: number }>} */
  const responseCache = new Map();
  const maxYahooCacheEntries = Number(options.maxYahooCacheEntries ?? 250);
  /** @type {Map<string, Promise<{ body: string; status: number; contentType: string }>>} */
  const inFlightRequests = new Map();

  /** @type {Map<string, { body: string; timestamp: number }>} */
  const macroCache = new Map();
  const maxMacroCacheEntries = Number(options.maxMacroCacheEntries ?? 64);
  /** @type {Map<string, Promise<string>>} */
  const macroInFlight = new Map();
  const macroTtlMs = Number(options.macroTtlMs ?? MACRO_TTL_MS);

  const newsProxy = createNewsProxyHandler({
    fetchImpl,
    feedTtlMs: options.newsFeedTtlMs,
    tickerTtlMs: options.newsTickerTtlMs,
    curateTtlMs: options.newsCurateTtlMs,
    maxCacheEntries: options.newsMaxCacheEntries,
    env: options.env,
  });

  async function fetchFromYahooUpstream(upstreamPath) {
    let lastError = null;

    for (const host of YAHOO_UPSTREAM_HOSTS) {
      const targetUrl = `${host}${upstreamPath}`;
      try {
        const response = await fetchImpl(targetUrl, {
          method: 'GET',
          headers: {
            'User-Agent': YAHOO_USER_AGENT,
            Accept: 'application/json,text/plain,*/*',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });

        if (response.ok) {
          const body = await response.text();
          const contentType =
            response.headers.get('content-type') || 'application/json; charset=utf-8';
          return {
            body,
            status: response.status,
            contentType,
          };
        }

        lastError = new Error(`Upstream ${host} responded with HTTP ${response.status}`);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    throw lastError ?? new Error('All Yahoo Finance upstream hosts failed');
  }

  async function handleYahooProxy(req, res, upstreamPath) {
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    const now = Date.now();
    const cached = responseCache.get(upstreamPath);
    if (cached && now - cached.timestamp < cached.ttlMs) {
      touchBoundedCache(responseCache, upstreamPath);
      res.writeHead(cached.status, {
        'Content-Type': cached.contentType,
        'Cache-Control': 'public, max-age=10, stale-while-revalidate=45',
        'X-MarketView-Cache': 'HIT',
      });
      res.end(cached.body);
      return;
    }

    let requestPromise = inFlightRequests.get(upstreamPath);
    if (!requestPromise) {
      requestPromise = fetchFromYahooUpstream(upstreamPath).finally(() => {
        inFlightRequests.delete(upstreamPath);
      });
      inFlightRequests.set(upstreamPath, requestPromise);
    }

    try {
      const result = await requestPromise;
      const ttlMs = getYahooCacheTtlMs(upstreamPath);
      const writeNow = Date.now();
      setBoundedCache(
        responseCache,
        upstreamPath,
        {
          body: result.body,
          status: result.status,
          contentType: result.contentType,
          timestamp: writeNow,
          ttlMs,
        },
        maxYahooCacheEntries,
        (v) => writeNow - v.timestamp >= v.ttlMs,
      );

      res.writeHead(result.status, {
        'Content-Type': result.contentType,
        'Cache-Control': 'public, max-age=10, stale-while-revalidate=45',
        'X-MarketView-Cache': 'MISS',
      });
      res.end(result.body);
    } catch (err) {
      // Stale-if-error fallback
      if (cached) {
        res.writeHead(cached.status, {
          'Content-Type': cached.contentType,
          'Cache-Control': 'public, max-age=5, stale-if-error=60',
          'X-MarketView-Cache': 'STALE',
        });
        res.end(cached.body);
        return;
      }

      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          error: 'Yahoo Finance upstream unavailable',
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  async function fetchFromFredUpstream(seriesId) {
    const targetUrl = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
    const response = await fetchImpl(targetUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'curl/8.5.0',
        Accept: '*/*',
      },
    });
    if (!response.ok) {
      throw new Error(`FRED upstream returned HTTP ${response.status}`);
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const body = await response.text();
    if (contentType.includes('text/html') || body.trimStart().startsWith('<')) {
      throw new Error('FRED upstream returned unexpected HTML response');
    }
    return body;
  }

  async function handleMacroProxy(req, res, macroRequest) {
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    if (!macroRequest.valid || !macroRequest.seriesId) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Unsupported FRED series id' }));
      return;
    }

    const seriesId = macroRequest.seriesId;
    const now = Date.now();
    const cached = macroCache.get(seriesId);
    if (cached && now - cached.timestamp < macroTtlMs) {
      touchBoundedCache(macroCache, seriesId);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Cache-Control': 's-maxage=3600, stale-while-revalidate=86400',
        'X-MarketView-Cache': 'HIT',
      });
      res.end(cached.body);
      return;
    }

    let requestPromise = macroInFlight.get(seriesId);
    if (!requestPromise) {
      requestPromise = fetchFromFredUpstream(seriesId).finally(() => {
        macroInFlight.delete(seriesId);
      });
      macroInFlight.set(seriesId, requestPromise);
    }

    try {
      const body = await requestPromise;
      const writeNow = Date.now();
      setBoundedCache(
        macroCache,
        seriesId,
        {
          body,
          timestamp: writeNow,
        },
        maxMacroCacheEntries,
        (v) => writeNow - v.timestamp >= macroTtlMs,
      );

      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Cache-Control': 's-maxage=3600, stale-while-revalidate=86400',
        'X-MarketView-Cache': 'MISS',
      });
      res.end(body);
    } catch (err) {
      if (cached) {
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Cache-Control': 's-maxage=3600, stale-while-revalidate=86400',
          'X-MarketView-Cache': 'STALE',
        });
        res.end(cached.body);
        return;
      }

      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          error: 'FRED upstream unavailable',
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  async function handleStaticOrSpa(req, res) {
    const rawUrl = req.url || '/';
    let parsedUrl;
    let decodedPathname;
    let decodedRawPathname;
    try {
      parsedUrl = new URL(rawUrl, 'http://localhost');
      decodedPathname = decodeURIComponent(parsedUrl.pathname);
      const rawPathMatch = rawUrl.match(/^(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*)?([^?#]*)/);
      const rawPathname = rawPathMatch ? rawPathMatch[1] || '/' : '/';
      decodedRawPathname = decodeURIComponent(rawPathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (decodedPathname.includes('\0') || decodedRawPathname.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    // Check raw decoded path before WHATWG URL dot-segment clamping so `/%2e%2e/...` escapes are 403
    const rawRelativePath = decodedRawPathname.replace(/^\/+/, '');
    const rawCandidatePath = path.resolve(distDir, rawRelativePath || 'index.html');
    const rawRel = path.relative(distDir, rawCandidatePath);

    const relativePath = decodedPathname.replace(/^\/+/, '');
    const candidatePath = path.resolve(distDir, relativePath || 'index.html');

    // Prevent path traversal outside distDir (including sibling-prefix directories)
    const rel = path.relative(distDir, candidatePath);
    if (
      rawRel.startsWith('..') ||
      path.isAbsolute(rawRel) ||
      rel.startsWith('..') ||
      path.isAbsolute(rel)
    ) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      const stat = await fs.stat(candidatePath);
      if (stat.isFile()) {
        const ext = path.extname(candidatePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const content = await fs.readFile(candidatePath);
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content);
        return;
      }
    } catch {
      // File does not exist; determine whether to 404 (asset) or SPA fallback
    }

    const requestedExt = path.extname(decodedPathname).toLowerCase();
    if (requestedExt && requestedExt !== '.html') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const indexHtmlPath = path.join(distDir, 'index.html');
    try {
      const indexHtml = await fs.readFile(indexHtmlPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
      res.end(indexHtml);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('dist/index.html not found. Run `npm run build` first.');
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const rawUrl = req.url || '/';
      if (isNewsProxyRequest(rawUrl)) {
        await newsProxy(req, res);
        return;
      }

      const macroRequest = parseMacroProxyRequest(rawUrl);

      if (macroRequest !== null) {
        await handleMacroProxy(req, res, macroRequest);
        return;
      }

      const upstreamYahooPath = rewriteYahooProxyPath(rawUrl);

      if (upstreamYahooPath !== null) {
        await handleYahooProxy(req, res, upstreamYahooPath);
        return;
      }

      await handleStaticOrSpa(req, res);
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      } else if (!res.writableEnded) {
        res.destroy();
      }
    }
  });

  Object.assign(server, {
    distDir,
    port,
    rewriteYahooProxyPath,
    parseMacroProxyRequest,
    isNewsProxyRequest,
    clearCache: () => {
      responseCache.clear();
      macroCache.clear();
      newsProxy.clearCache();
    },
  });

  return server;
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  const port = Number(process.env.PORT || 4173);
  const server = createMarketViewServer({ port });
  server.listen(port, () => {
    console.log(`MarketView production server listening on http://localhost:${port}`);
  });
}
