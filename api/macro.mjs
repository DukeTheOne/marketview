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

export const CACHE_CONTROL_HEADER =
  's-maxage=3600, stale-while-revalidate=86400';

/**
 * Resolves and strictly validates the requested FRED series ID from either:
 * - `/api/macro/fred?id=CPIAUCSL`
 * - `/api/macro.mjs?path=fred&id=CPIAUCSL`
 *
 * Returns null if the route or series ID is missing or not allowlisted.
 *
 * @param {{ url?: string; query?: Record<string, string | string[] | undefined> }} req
 * @returns {string | null}
 */
export function resolveFredSeriesId(req) {
  const rawUrl = req?.url || '/';
  const parsed = new URL(rawUrl, 'https://marketview.local');

  const pathParam = req?.query?.path ?? parsed.searchParams.get('path');
  let routeSubPath = '';
  if (pathParam) {
    routeSubPath = Array.isArray(pathParam)
      ? pathParam.join('/')
      : String(pathParam);
  } else if (parsed.pathname.startsWith('/api/macro')) {
    routeSubPath = parsed.pathname.slice('/api/macro'.length);
  } else {
    routeSubPath = parsed.pathname;
  }

  const normalizedRoute = routeSubPath.replace(/^\/+/, '');
  if (normalizedRoute !== 'fred') {
    return null;
  }

  const rawId = req?.query?.id ?? parsed.searchParams.get('id');
  const seriesId = Array.isArray(rawId) ? rawId[0] : rawId;
  if (!seriesId || typeof seriesId !== 'string') {
    return null;
  }

  const trimmed = seriesId.trim();
  if (!ALLOWED_FRED_SERIES_IDS.has(trimmed)) {
    return null;
  }

  return trimmed;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  if (res && typeof res.setHeader === 'function') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (typeof res.status === 'function') {
      return res.status(status).send(body);
    }
    res.statusCode = status;
    return res.end(body);
  }

  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/**
 * Serverless proxy handler for `/api/macro/fred?id=<SERIES_ID>`.
 */
export default async function handler(req, res, fetchImpl = globalThis.fetch) {
  if (req?.method && req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { error: 'Method Not Allowed' });
  }

  const seriesId = resolveFredSeriesId(req);
  if (!seriesId) {
    return sendJson(res, 400, { error: 'Unsupported FRED series id' });
  }

  const upstreamUrl = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(
    seriesId
  )}`;

  try {
    const upstreamRes = await fetchImpl(upstreamUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'curl/8.5.0',
        Accept: '*/*',
      },
    });

    if (!upstreamRes.ok) {
      return sendJson(res, 502, {
        error: 'FRED upstream unavailable',
        details: `FRED upstream returned HTTP ${upstreamRes.status}`,
      });
    }

    const contentType = (
      upstreamRes.headers.get('content-type') || ''
    ).toLowerCase();
    const body = await upstreamRes.text();
    if (contentType.includes('text/html') || body.trimStart().startsWith('<')) {
      return sendJson(res, 502, {
        error: 'FRED upstream returned unexpected HTML response',
      });
    }

    if (res && typeof res.setHeader === 'function') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Cache-Control', CACHE_CONTROL_HEADER);
      if (typeof res.status === 'function') {
        return res.status(200).send(body);
      }
      res.statusCode = 200;
      return res.end(body);
    }

    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Cache-Control': CACHE_CONTROL_HEADER,
      },
    });
  } catch (err) {
    return sendJson(res, 502, {
      error: 'FRED upstream unavailable',
      details: err instanceof Error ? err.message : String(err),
    });
  }
}
