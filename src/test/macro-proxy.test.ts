import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ALLOWED_FRED_SERIES_IDS as CORE_FRED_SERIES_IDS } from '../core/schemas/macro';

const ROOT_DIR = path.resolve(process.cwd());

interface MacroApiModule {
  ALLOWED_FRED_SERIES_IDS: Set<string>;
  CACHE_CONTROL_HEADER: string;
  resolveFredSeriesId: (req: {
    url?: string;
    query?: Record<string, string | string[] | undefined>;
  }) => string | null;
  default: (
    req: {
      method?: string;
      url?: string;
      query?: Record<string, string | string[] | undefined>;
    },
    res: undefined,
    fetchImpl?: typeof fetch
  ) => Promise<Response>;
}

interface ProdServerModule {
  ALLOWED_FRED_SERIES_IDS: Set<string>;
  createMarketViewServer: (options?: {
    distDir?: string;
    port?: number;
    fetchImpl?: typeof fetch;
    macroTtlMs?: number;
  }) => http.Server & { clearCache: () => void };
}

async function importMacroApi(): Promise<MacroApiModule> {
  const moduleUrl = pathToFileURL(path.join(ROOT_DIR, 'api/macro.mjs')).href;
  return (await import(moduleUrl)) as MacroApiModule;
}

async function importProdServer(): Promise<ProdServerModule> {
  const moduleUrl = pathToFileURL(
    path.join(ROOT_DIR, 'scripts/prod-server.mjs')
  ).href;
  return (await import(moduleUrl)) as ProdServerModule;
}

async function dispatchServerRequest(
  server: http.Server,
  reqOptions: { method?: string; url: string }
): Promise<{
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}> {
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
    const chunks: Buffer[] = [];

    const res = {
      writeHead(code: number, hdrs?: Record<string, string>) {
        statusCode = code;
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
      end(chunk?: string | Buffer) {
        if (chunk !== undefined) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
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

describe('Milestone 23: FRED Macro Proxy Allowlist Sync, Security & Caching', () => {
  it('syncs the 12-series FRED allowlist identically across core, api/macro.mjs, and scripts/prod-server.mjs', async () => {
    const macroApi = await importMacroApi();
    const prodServer = await importProdServer();

    expect(CORE_FRED_SERIES_IDS.size).toBe(12);
    expect(macroApi.ALLOWED_FRED_SERIES_IDS.size).toBe(12);
    expect(prodServer.ALLOWED_FRED_SERIES_IDS.size).toBe(12);

    for (const id of CORE_FRED_SERIES_IDS) {
      expect(macroApi.ALLOWED_FRED_SERIES_IDS.has(id)).toBe(true);
      expect(prodServer.ALLOWED_FRED_SERIES_IDS.has(id)).toBe(true);
    }

    for (const addedId of ['PPIFIS', 'ICSA', 'RSAFS', 'UMCSENT']) {
      expect(macroApi.ALLOWED_FRED_SERIES_IDS.has(addedId)).toBe(true);
      expect(prodServer.ALLOWED_FRED_SERIES_IDS.has(addedId)).toBe(true);
    }

    for (const removedId of ['CLF16OV', 'CIVPART']) {
      expect(macroApi.ALLOWED_FRED_SERIES_IDS.has(removedId)).toBe(false);
      expect(prodServer.ALLOWED_FRED_SERIES_IDS.has(removedId)).toBe(false);
    }
  });

  it('api/macro.mjs rejects removed, non-allowlisted, and path-traversal series IDs with HTTP 400', async () => {
    const { default: handler } = await importMacroApi();
    const fetchSpy = vi.fn<typeof fetch>();

    const invalidRequests = [
      { url: '/api/macro/fred?id=../etc/passwd' },
      { url: '/api/macro/fred?id=UNKNOWN_ID' },
      { url: '/api/macro/fred?id=CLF16OV' },
      { url: '/api/macro/fred?id=CIVPART' },
      { url: '/api/macro/fred' },
      { url: '/api/macro.mjs?path=../secret&id=CPIAUCSL' },
    ];

    for (const req of invalidRequests) {
      const response = await handler(req, undefined, fetchSpy);
      expect(response.status).toBe(400);
      const json = (await response.json()) as { error: string };
      expect(json.error).toBe('Unsupported FRED series id');
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('api/macro.mjs accepts all 12 allowlisted IDs including PPIFIS, ICSA, RSAFS, and UMCSENT', async () => {
    const { default: handler, CACHE_CONTROL_HEADER } = await importMacroApi();
    const sampleCsv = 'observation_date,PPIFIS\n2025-01-01,146.2\n';

    for (const id of ['CPIAUCSL', 'PPIFIS', 'ICSA', 'RSAFS', 'UMCSENT']) {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(sampleCsv, {
          status: 200,
          headers: { 'content-type': 'text/csv; charset=utf-8' },
        })
      );

      const response = await handler(
        { url: `/api/macro.mjs?path=fred&id=${id}` },
        undefined,
        fetchMock
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toContain('text/csv');
      expect(response.headers.get('Cache-Control')).toBe(CACHE_CONTROL_HEADER);
      expect(await response.text()).toBe(sampleCsv);
    }
  });

  it('scripts/prod-server.mjs validates the 12-series allowlist, rejects CLF16OV/CIVPART, caches MISS -> HIT, and serves STALE on error', async () => {
    const { createMarketViewServer } = await importProdServer();
    const tempDistDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'marketview-macro-dist-')
    );
    await fs.writeFile(
      path.join(tempDistDir, 'index.html'),
      '<!doctype html><html><body>MarketView</body></html>',
      'utf-8'
    );

    try {
      const sampleCsv = 'observation_date,ICSA\n2025-03-15,223000\n';
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(sampleCsv, {
            status: 200,
            headers: { 'content-type': 'text/csv; charset=utf-8' },
          })
        )
        .mockResolvedValueOnce(
          new Response('Upstream Error', { status: 503 })
        );

      let nowMs = 1_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

      const server = createMarketViewServer({
        distDir: tempDistDir,
        port: 0,
        fetchImpl: fetchMock,
        macroTtlMs: 1_000,
      });

      // Removed & invalid series rejected with 400
      for (const badId of ['BAD_SERIES', 'CLF16OV', 'CIVPART']) {
        const badRes = await dispatchServerRequest(server, {
          url: `/api/macro/fred?id=${badId}`,
        });
        expect(badRes.statusCode).toBe(400);
        expect(JSON.parse(badRes.body)).toEqual({
          error: 'Unsupported FRED series id',
        });
      }

      // 1st valid request for new series ICSA -> MISS
      const missRes = await dispatchServerRequest(server, {
        url: '/api/macro/fred?id=ICSA',
      });
      expect(missRes.statusCode).toBe(200);
      expect(missRes.headers['content-type']).toContain('text/csv');
      expect(missRes.headers['x-marketview-cache']).toBe('MISS');
      expect(missRes.body).toBe(sampleCsv);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 2nd valid request within TTL -> HIT
      nowMs += 500;
      const hitRes = await dispatchServerRequest(server, {
        url: '/api/macro/fred?id=ICSA',
      });
      expect(hitRes.statusCode).toBe(200);
      expect(hitRes.headers['x-marketview-cache']).toBe('HIT');
      expect(hitRes.body).toBe(sampleCsv);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 3rd request after TTL expiry when upstream fails -> STALE
      nowMs += 2_000;
      const staleRes = await dispatchServerRequest(server, {
        url: '/api/macro/fred?id=ICSA',
      });
      expect(staleRes.statusCode).toBe(200);
      expect(staleRes.headers['x-marketview-cache']).toBe('STALE');
      expect(staleRes.body).toBe(sampleCsv);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      await fs.rm(tempDistDir, { recursive: true, force: true });
    }
  });
});
