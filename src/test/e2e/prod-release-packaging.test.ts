import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const ROOT_DIR = path.resolve(process.cwd());

interface ProdServerInstance extends http.Server {
  distDir: string;
  port: number;
  rewriteYahooProxyPath: (rawUrl: string) => string | null;
  clearCache: () => void;
}

interface ProdServerModule {
  YAHOO_UPSTREAM_HOSTS: string[];
  YAHOO_USER_AGENT: string;
  QUOTE_TTL_MS: number;
  CANDLE_TTL_MS: number;
  MIME_TYPES: Record<string, string>;
  rewriteYahooProxyPath: (rawUrl: string) => string | null;
  getYahooCacheTtlMs: (upstreamPath: string) => number;
  createMarketViewServer: (options?: {
    distDir?: string;
    port?: number;
    fetchImpl?: typeof fetch;
    maxYahooCacheEntries?: number;
    maxMacroCacheEntries?: number;
    macroTtlMs?: number;
  }) => ProdServerInstance;
}

interface YahooServerlessModule {
  CACHE_CONTROL_HEADER: string;
  resolveYahooUpstreamPath: (req: {
    url?: string;
    query?: Record<string, string | string[] | undefined>;
  }) => string;
  default: (
    req: { url?: string; query?: Record<string, string | string[] | undefined> },
    res: undefined,
    fetchImpl?: typeof fetch,
  ) => Promise<Response>;
}

async function importProdServer(): Promise<ProdServerModule> {
  const moduleUrl = pathToFileURL(path.join(ROOT_DIR, 'scripts/prod-server.mjs')).href;
  return (await import(moduleUrl)) as ProdServerModule;
}

async function importYahooApi(): Promise<YahooServerlessModule> {
  const moduleUrl = pathToFileURL(path.join(ROOT_DIR, 'api/yahoo.mjs')).href;
  return (await import(moduleUrl)) as YahooServerlessModule;
}

async function dispatchServerRequest(
  server: http.Server,
  reqOptions: { method?: string; url: string },
): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const reqStream = new Readable({
      read() {
        this.push(null);
      },
    });
    const req = Object.assign(reqStream, {
      method: reqOptions.method ?? 'GET',
      url: reqOptions.url,
      headers: {},
    }) as unknown as http.IncomingMessage;

    const headers: Record<string, string> = {};
    let statusCode = 200;
    let headersSent = false;
    let writableEnded = false;
    const chunks: Buffer[] = [];

    const res = {
      get headersSent() {
        return headersSent;
      },
      get writableEnded() {
        return writableEnded;
      },
      writeHead(code: number, hdrs?: Record<string, string>) {
        statusCode = code;
        headersSent = true;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) {
            headers[k.toLowerCase()] = String(v);
          }
        }
        return this;
      },
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = String(value);
      },
      destroy() {
        writableEnded = true;
      },
      end(chunk?: string | Buffer) {
        if (chunk !== undefined) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
        writableEnded = true;
        resolve({
          statusCode,
          headers,
          body: Buffer.concat(chunks).toString('utf-8'),
        });
      },
    } as unknown as http.ServerResponse;

    try {
      server.emit('request', req, res);
    } catch (err) {
      reject(err);
    }
  });
}

describe('Production Release Packaging, Cloud Proxy & PWA Manifest', () => {
  it('validates public/manifest.webmanifest and public/icon.svg for installable PWA support', async () => {
    const manifestRaw = await fs.readFile(
      path.join(ROOT_DIR, 'public/manifest.webmanifest'),
      'utf-8',
    );
    const manifest = JSON.parse(manifestRaw) as {
      name: string;
      short_name: string;
      display: string;
      background_color: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
    };

    expect(manifest.name).toBe('MarketView');
    expect(manifest.short_name).toBe('MarketView');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toBe('#020617');
    expect(manifest.theme_color).toBe('#020617');
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: '/icon.svg',
          sizes: 'any',
          type: 'image/svg+xml',
          purpose: 'any maskable',
        }),
      ]),
    );

    const iconSvg = await fs.readFile(path.join(ROOT_DIR, 'public/icon.svg'), 'utf-8');
    expect(iconSvg).toContain('<svg');
    expect(iconSvg).toContain('#020617');
    expect(iconSvg).toContain('#10b981');
  });

  it('validates vercel.json cloud proxy rewrite and SPA fallback routing', async () => {
    const vercelRaw = await fs.readFile(path.join(ROOT_DIR, 'vercel.json'), 'utf-8');
    const vercelConfig = JSON.parse(vercelRaw) as {
      rewrites: Array<{ source: string; destination: string }>;
    };

    expect(Array.isArray(vercelConfig.rewrites)).toBe(true);
    expect(vercelConfig.rewrites).toEqual(
      expect.arrayContaining([
        {
          source: '/api/yahoo/(.*)',
          destination: '/api/yahoo.mjs?path=$1',
        },
        expect.objectContaining({
          destination: '/index.html',
        }),
      ]),
    );
  });

  it('links manifest, SVG icon, and theme-color meta tag in index.html', async () => {
    const indexHtml = await fs.readFile(path.join(ROOT_DIR, 'index.html'), 'utf-8');

    expect(indexHtml).toContain('<meta name="theme-color" content="#020617" />');
    expect(indexHtml).toContain('<link rel="icon" type="image/svg+xml" href="/icon.svg" />');
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
  });

  it('exposes npm start in package.json pointing to scripts/prod-server.mjs', async () => {
    const pkgRaw = await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf-8');
    const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string> };

    expect(pkg.scripts?.start).toBe('node scripts/prod-server.mjs');
  });

  it('rewrites /api/yahoo/* paths and performs failover + caching in scripts/prod-server.mjs', async () => {
    const {
      createMarketViewServer,
      rewriteYahooProxyPath,
      getYahooCacheTtlMs,
      QUOTE_TTL_MS,
      CANDLE_TTL_MS,
    } = await importProdServer();

    expect(rewriteYahooProxyPath('/api/yahoo/v8/finance/chart/AAPL?interval=1d&range=1mo')).toBe(
      '/v8/finance/chart/AAPL?interval=1d&range=1mo',
    );
    expect(rewriteYahooProxyPath('/api/yahoo/v7/finance/quote?symbols=NVDA')).toBe(
      '/v7/finance/quote?symbols=NVDA',
    );
    expect(rewriteYahooProxyPath('/watchlist')).toBeNull();
    expect(rewriteYahooProxyPath('/api/yahoo-settings')).toBeNull();
    expect(rewriteYahooProxyPath('/api/yahoo')).toBe('/');
    expect(rewriteYahooProxyPath('/api/yahoo?foo=bar')).toBe('/?foo=bar');

    expect(getYahooCacheTtlMs('/v7/finance/quote?symbols=AAPL')).toBe(QUOTE_TTL_MS);
    expect(getYahooCacheTtlMs('/v8/finance/chart/AAPL?interval=1d&range=3mo')).toBe(CANDLE_TTL_MS);

    const tempDistDir = await fs.mkdtemp(path.join(os.tmpdir(), 'marketview-dist-'));
    await fs.writeFile(
      path.join(tempDistDir, 'index.html'),
      '<!doctype html><html><body>MarketView SPA</body></html>',
      'utf-8',
    );

    try {
      const mockPayload = JSON.stringify({ chart: { result: [{ meta: { symbol: 'AAPL' } }] } });
      const fetchMock = vi
        .fn<typeof fetch>()
        // 1st call (query1) fails -> triggers failover to query2
        .mockResolvedValueOnce(new Response('Upstream 1 error', { status: 503 }))
        // 2nd call (query2) succeeds
        .mockResolvedValueOnce(
          new Response(mockPayload, {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8' },
          }),
        );

      const server = createMarketViewServer({
        distDir: tempDistDir,
        port: 0,
        fetchImpl: fetchMock,
      });

      const firstRes = await dispatchServerRequest(server, {
        url: '/api/yahoo/v8/finance/chart/AAPL?interval=1d&range=1mo',
      });
      expect(firstRes.statusCode).toBe(200);
      expect(firstRes.headers['x-marketview-cache']).toBe('MISS');
      expect(firstRes.body).toBe(mockPayload);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[0]?.[0]).toContain(
        'https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=1mo',
      );
      expect(fetchMock.mock.calls[1]?.[0]).toContain(
        'https://query2.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=1mo',
      );

      // Cached hit within TTL
      const secondRes = await dispatchServerRequest(server, {
        url: '/api/yahoo/v8/finance/chart/AAPL?interval=1d&range=1mo',
      });
      expect(secondRes.statusCode).toBe(200);
      expect(secondRes.headers['x-marketview-cache']).toBe('HIT');
      expect(secondRes.body).toBe(mockPayload);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // SPA fallback for client route
      const spaRes = await dispatchServerRequest(server, { url: '/journal' });
      expect(spaRes.statusCode).toBe(200);
      expect(spaRes.headers['content-type']).toContain('text/html');
      expect(spaRes.body).toContain('MarketView SPA');
    } finally {
      await fs.rm(tempDistDir, { recursive: true, force: true });
    }
  });

  it('hardens prod-server.mjs against malformed URIs, null bytes, sibling traversal, and boundary bypasses', async () => {
    const { createMarketViewServer, rewriteYahooProxyPath } = await importProdServer();

    expect(rewriteYahooProxyPath('/api/yahoo-settings')).toBeNull();

    const tempDistDir = await fs.mkdtemp(path.join(os.tmpdir(), 'marketview-dist-'));
    const siblingDir = `${tempDistDir}-sibling`;
    const siblingBasename = path.basename(siblingDir);

    await fs.mkdir(siblingDir, { recursive: true });
    await fs.writeFile(
      path.join(tempDistDir, 'index.html'),
      '<!doctype html><html><body>MarketView SPA</body></html>',
      'utf-8',
    );
    await fs.writeFile(path.join(siblingDir, 'secret.txt'), 'TOP_SECRET', 'utf-8');

    try {
      const server = createMarketViewServer({
        distDir: tempDistDir,
        port: 0,
        fetchImpl: vi.fn<typeof fetch>(),
      });

      // 1. Malformed percent-encoding returns 400 and does not crash subsequent requests
      const malformedRes = await dispatchServerRequest(server, { url: '/%E0%A4%A' });
      expect(malformedRes.statusCode).toBe(400);
      expect(malformedRes.body).toBe('Bad Request');

      const healthyRes = await dispatchServerRequest(server, { url: '/' });
      expect(healthyRes.statusCode).toBe(200);
      expect(healthyRes.body).toContain('MarketView SPA');

      // 2. Null byte in path returns 400
      const nullByteRes = await dispatchServerRequest(server, { url: '/index.html%00.js' });
      expect(nullByteRes.statusCode).toBe(400);
      expect(nullByteRes.body).toBe('Bad Request');

      // 3. Sibling-directory prefix traversal returns 403 Forbidden
      const siblingTraversalRes = await dispatchServerRequest(server, {
        url: `/%2e%2e/${siblingBasename}/secret.txt`,
      });
      expect(siblingTraversalRes.statusCode).toBe(403);
      expect(siblingTraversalRes.body).toBe('Forbidden');

      // 4. /api/yahoo-settings falls through to SPA instead of proxying to Yahoo
      const yahooSiblingRes = await dispatchServerRequest(server, { url: '/api/yahoo-settings' });
      expect(yahooSiblingRes.statusCode).toBe(200);
      expect(yahooSiblingRes.body).toContain('MarketView SPA');

      // 5. Unexpected top-level handler error returns 500 without crashing
      const crashRes = await new Promise<{ statusCode: number; body: string }>((resolve) => {
        const req = Object.assign(new Readable({ read() { this.push(null); } }), {
          method: 'GET',
          headers: {},
        }) as unknown as http.IncomingMessage;
        Object.defineProperty(req, 'url', {
          get() {
            throw new Error('simulated request error');
          },
        });
        let statusCode = 200;
        let headersSent = false;
        let writableEnded = false;
        const chunks: Buffer[] = [];
        const res = {
          get headersSent() { return headersSent; },
          get writableEnded() { return writableEnded; },
          writeHead(code: number) {
            statusCode = code;
            headersSent = true;
            return this;
          },
          destroy() { writableEnded = true; },
          end(chunk?: string | Buffer) {
            if (chunk !== undefined) {
              chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
            }
            writableEnded = true;
            resolve({ statusCode, body: Buffer.concat(chunks).toString('utf-8') });
          },
        } as unknown as http.ServerResponse;
        server.emit('request', req, res);
      });
      expect(crashRes.statusCode).toBe(500);
      expect(crashRes.body).toBe('Internal Server Error');
    } finally {
      await fs.rm(tempDistDir, { recursive: true, force: true });
      await fs.rm(siblingDir, { recursive: true, force: true });
    }
  });

  it('forwards serverless /api/yahoo/* requests with Cache-Control in api/yahoo.mjs', async () => {
    const { default: handler, resolveYahooUpstreamPath, CACHE_CONTROL_HEADER } =
      await importYahooApi();

    expect(
      resolveYahooUpstreamPath({
        url: '/api/yahoo.mjs?path=v8/finance/chart/MSFT&interval=1d&range=1mo',
      }),
    ).toBe('/v8/finance/chart/MSFT?interval=1d&range=1mo');

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const response = await handler(
      { url: '/api/yahoo.mjs?path=v8/finance/chart/MSFT&interval=1d&range=1mo' },
      undefined,
      fetchMock,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe(CACHE_CONTROL_HEADER);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('AUD-012: bounds Yahoo responseCache and FRED macroCache with LRU + expired eviction in prod-server.mjs', async () => {
    const { createMarketViewServer } = await importProdServer();
    const tempDistDir = await fs.mkdtemp(path.join(os.tmpdir(), 'marketview-dist-'));
    await fs.writeFile(
      path.join(tempDistDir, 'index.html'),
      '<!doctype html><html><body>MarketView SPA</body></html>',
      'utf-8',
    );

    try {
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        if (url.includes('fred.stlouisfed.org')) {
          return new Response(`observation_date,VAL\n2026-12-01,100\n`, {
            status: 200,
            headers: { 'content-type': 'text/csv; charset=utf-8' },
          });
        }
        return new Response(JSON.stringify({ ok: true, url }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      });

      const server = createMarketViewServer({
        distDir: tempDistDir,
        port: 0,
        fetchImpl: fetchMock,
        maxYahooCacheEntries: 2,
        maxMacroCacheEntries: 2,
      });

      // 1. Yahoo responseCache (max 2)
      const y1 = '/api/yahoo/v8/finance/chart/AAPL?interval=1d&range=1mo';
      const y2 = '/api/yahoo/v8/finance/chart/MSFT?interval=1d&range=1mo';
      const y3 = '/api/yahoo/v8/finance/chart/NVDA?interval=1d&range=1mo';

      expect((await dispatchServerRequest(server, { url: y1 })).headers['x-marketview-cache']).toBe('MISS');
      expect((await dispatchServerRequest(server, { url: y2 })).headers['x-marketview-cache']).toBe('MISS');
      // Touch y1 so y2 becomes oldest
      expect((await dispatchServerRequest(server, { url: y1 })).headers['x-marketview-cache']).toBe('HIT');
      // Insert y3 -> evicts y2, retains y1 and y3
      expect((await dispatchServerRequest(server, { url: y3 })).headers['x-marketview-cache']).toBe('MISS');
      expect((await dispatchServerRequest(server, { url: y1 })).headers['x-marketview-cache']).toBe('HIT');
      expect((await dispatchServerRequest(server, { url: y3 })).headers['x-marketview-cache']).toBe('HIT');
      expect((await dispatchServerRequest(server, { url: y2 })).headers['x-marketview-cache']).toBe('MISS');

      // 2. FRED macroCache (max 2)
      const m1 = '/api/macro/fred?id=CPIAUCSL';
      const m2 = '/api/macro/fred?id=PCEPILFE';
      const m3 = '/api/macro/fred?id=PPIFIS';

      expect((await dispatchServerRequest(server, { url: m1 })).headers['x-marketview-cache']).toBe('MISS');
      expect((await dispatchServerRequest(server, { url: m2 })).headers['x-marketview-cache']).toBe('MISS');
      // Touch m1 so m2 becomes oldest
      expect((await dispatchServerRequest(server, { url: m1 })).headers['x-marketview-cache']).toBe('HIT');
      // Insert m3 -> evicts m2, retains m1 and m3
      expect((await dispatchServerRequest(server, { url: m3 })).headers['x-marketview-cache']).toBe('MISS');
      expect((await dispatchServerRequest(server, { url: m1 })).headers['x-marketview-cache']).toBe('HIT');
      expect((await dispatchServerRequest(server, { url: m3 })).headers['x-marketview-cache']).toBe('HIT');
      expect((await dispatchServerRequest(server, { url: m2 })).headers['x-marketview-cache']).toBe('MISS');
    } finally {
      await fs.rm(tempDistDir, { recursive: true, force: true });
    }
  });
});
