import {
  ALLOWED_NEWS_FEEDS,
  buildCurateCacheKey,
  buildYahooTickerRssUrl,
  CURATE_MAX_BODY_BYTES,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  FEED_CACHE_CONTROL_HEADER,
  FEED_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  getRequestHeader,
  getServerLlmStatus,
  invokeLlmCuration,
  NEWS_BROWSER_USER_AGENT,
  NEWS_CURATE_TTL_MS,
  NEWS_FEED_TTL_MS,
  NEWS_TICKER_TTL_MS,
  parseNewsRssXml,
  resolveNewsRoute,
  validateLlmBaseUrl,
  validateTickerSymbol,
} from './news-shared.mjs';

export {
  ALLOWED_NEWS_FEEDS,
  ALLOWED_NEWS_FEED_IDS,
  ALLOWED_NEWS_FEED_URLS,
  FEED_CACHE_CONTROL_HEADER,
  TICKER_SYMBOL_REGEX,
  buildYahooTickerRssUrl,
  getServerLlmStatus,
  parseNewsRssXml,
  resolveNewsRoute,
  validateLlmBaseUrl,
  validateTickerSymbol,
} from './news-shared.mjs';

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  };

  if (res) {
    if (typeof res.status === 'function' && typeof res.send === 'function') {
      if (typeof res.setHeader === 'function') {
        for (const [k, v] of Object.entries(headers)) {
          res.setHeader(k, v);
        }
      }
      return res.status(status).send(body);
    }

    if (typeof res.writeHead === 'function') {
      res.writeHead(status, headers);
      return res.end(body);
    }

    if (typeof res.setHeader === 'function') {
      for (const [k, v] of Object.entries(headers)) {
        res.setHeader(k, v);
      }
    }
    res.statusCode = status;
    return res.end(body);
  }

  return new Response(body, { status, headers });
}

function isHtmlErrorBody(text) {
  const head = String(text || '').trimStart().slice(0, 200).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

async function readCurateJsonBody(req) {
  const rawContentLength = getRequestHeader(req, 'content-length');
  if (rawContentLength !== undefined) {
    const declaredBytes = Number(rawContentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > CURATE_MAX_BODY_BYTES) {
      return {
        errorStatus: 413,
        errorMessage: 'Request body exceeds 64 KB limit',
      };
    }
  }

  if (req && req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf-8') > CURATE_MAX_BODY_BYTES) {
        return {
          errorStatus: 413,
          errorMessage: 'Request body exceeds 64 KB limit',
        };
      }
      if (!req.body.trim()) {
        return { errorStatus: 400, errorMessage: 'Request body is required' };
      }
      try {
        return { data: JSON.parse(req.body) };
      } catch {
        return { errorStatus: 400, errorMessage: 'Invalid JSON body' };
      }
    }

    if (Buffer.isBuffer(req.body) || req.body instanceof Uint8Array) {
      if (req.body.byteLength > CURATE_MAX_BODY_BYTES) {
        return {
          errorStatus: 413,
          errorMessage: 'Request body exceeds 64 KB limit',
        };
      }
      const text = Buffer.from(req.body).toString('utf-8');
      if (!text.trim()) {
        return { errorStatus: 400, errorMessage: 'Request body is required' };
      }
      try {
        return { data: JSON.parse(text) };
      } catch {
        return { errorStatus: 400, errorMessage: 'Invalid JSON body' };
      }
    }

    if (typeof req.body === 'object' && req.body !== null) {
      const serialized = JSON.stringify(req.body);
      if (Buffer.byteLength(serialized, 'utf-8') > CURATE_MAX_BODY_BYTES) {
        return {
          errorStatus: 413,
          errorMessage: 'Request body exceeds 64 KB limit',
        };
      }
      return { data: req.body };
    }
  }

  if (req && typeof req.text === 'function') {
    const text = await req.text();
    if (Buffer.byteLength(text, 'utf-8') > CURATE_MAX_BODY_BYTES) {
      return {
        errorStatus: 413,
        errorMessage: 'Request body exceeds 64 KB limit',
      };
    }
    if (!text.trim()) {
      return { errorStatus: 400, errorMessage: 'Request body is required' };
    }
    try {
      return { data: JSON.parse(text) };
    } catch {
      return { errorStatus: 400, errorMessage: 'Invalid JSON body' };
    }
  }

  if (req && typeof req[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === 'string'
        ? Buffer.from(chunk, 'utf-8')
        : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > CURATE_MAX_BODY_BYTES) {
        return {
          errorStatus: 413,
          errorMessage: 'Request body exceeds 64 KB limit',
        };
      }
      chunks.push(buf);
    }

    const rawText = Buffer.concat(chunks).toString('utf-8');
    if (!rawText.trim()) {
      return { errorStatus: 400, errorMessage: 'Request body is required' };
    }
    try {
      return { data: JSON.parse(rawText) };
    } catch {
      return { errorStatus: 400, errorMessage: 'Invalid JSON body' };
    }
  }

  return { errorStatus: 400, errorMessage: 'Request body is required' };
}

/**
 * Creates a self-contained `/api/news/*` handler with isolated TTL caches
 * and in-flight deduplication across Vercel, Vite dev/preview, and Node prod server.
 */
export function createNewsProxyHandler(options = {}) {
  const defaultFetchImpl = options.fetchImpl ?? globalThis.fetch;
  const feedTtlMs = Number(options.feedTtlMs ?? NEWS_FEED_TTL_MS);
  const tickerTtlMs = Number(options.tickerTtlMs ?? NEWS_TICKER_TTL_MS);
  const curateTtlMs = Number(options.curateTtlMs ?? NEWS_CURATE_TTL_MS);
  const feedTimeoutMs = Number(options.feedTimeoutMs ?? FEED_FETCH_TIMEOUT_MS);

  /** @type {{ payload: any; timestamp: number } | null} */
  let feedCache = null;
  /** @type {Promise<any> | null} */
  let feedInFlight = null;

  /** @type {Map<string, { payload: any; timestamp: number }>} */
  const tickerCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const tickerInFlight = new Map();

  /** @type {Map<string, { payload: any; timestamp: number }>} */
  const curateCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const curateInFlight = new Map();

  async function fetchMarketFeeds(fetchImpl) {
    const fetchedAt = Math.floor(Date.now() / 1000);
    const results = await Promise.allSettled(
      ALLOWED_NEWS_FEEDS.map(async (feed) => {
        const response = await fetchWithTimeout(
          fetchImpl,
          feed.url,
          {
            method: 'GET',
            headers: {
              'User-Agent': NEWS_BROWSER_USER_AGENT,
              Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
            },
          },
          feedTimeoutMs
        );
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const xmlText = await response.text();
        if (isHtmlErrorBody(xmlText)) {
          throw new Error('Unexpected HTML response');
        }
        const articles = parseNewsRssXml(xmlText, {
          sourceId: feed.id,
          sourceName: feed.name,
          sourceTier: feed.tier,
          feedCategoryHint: feed.categoryHint,
          fallbackNowSec: fetchedAt,
        });
        return { feedId: feed.id, articles };
      })
    );

    const succeededFeeds = [];
    const failedFeeds = [];
    const dedupedByUrl = new Map();

    for (let i = 0; i < ALLOWED_NEWS_FEEDS.length; i += 1) {
      const feed = ALLOWED_NEWS_FEEDS[i];
      const outcome = results[i];
      if (!feed || !outcome) continue;

      if (outcome.status === 'fulfilled') {
        succeededFeeds.push(feed.id);
        for (const article of outcome.value.articles) {
          if (!dedupedByUrl.has(article.url)) {
            dedupedByUrl.set(article.url, article);
          }
        }
      } else {
        failedFeeds.push(feed.id);
      }
    }

    if (succeededFeeds.length === 0) {
      throw new Error('All allowlisted news RSS feeds failed');
    }

    const articles = Array.from(dedupedByUrl.values()).sort(
      (a, b) => b.publishedAt - a.publishedAt
    );

    return {
      articles,
      fetchedAt,
      succeededFeeds,
      failedFeeds,
    };
  }

  async function fetchTickerFeed(symbol, fetchImpl) {
    const fetchedAt = Math.floor(Date.now() / 1000);
    const targetUrl = buildYahooTickerRssUrl(symbol);
    const response = await fetchWithTimeout(
      fetchImpl,
      targetUrl,
      {
        method: 'GET',
        headers: {
          'User-Agent': NEWS_BROWSER_USER_AGENT,
          Accept: 'application/rss+xml, application/xml, text/xml, */*',
        },
      },
      feedTimeoutMs
    );

    if (!response.ok) {
      throw new Error(`Yahoo ticker RSS returned HTTP ${response.status}`);
    }

    const xmlText = await response.text();
    if (isHtmlErrorBody(xmlText)) {
      throw new Error('Yahoo ticker RSS returned unexpected HTML response');
    }

    const articles = parseNewsRssXml(xmlText, {
      sourceId: 'yahoo_ticker',
      sourceName: 'Yahoo Finance',
      sourceTier: 2,
      feedCategoryHint: 'ticker',
      explicitTickers: [symbol],
      fallbackNowSec: fetchedAt,
    }).sort((a, b) => b.publishedAt - a.publishedAt);

    return {
      ticker: symbol,
      articles,
      fetchedAt,
    };
  }

  async function handleFeed(req, res, fetchImpl) {
    if (req?.method && req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    }

    const now = Date.now();
    if (feedCache && now - feedCache.timestamp < feedTtlMs) {
      return sendJson(res, 200, feedCache.payload, {
        'Cache-Control': FEED_CACHE_CONTROL_HEADER,
        'X-MarketView-Cache': 'HIT',
      });
    }

    if (!feedInFlight) {
      feedInFlight = fetchMarketFeeds(fetchImpl).finally(() => {
        feedInFlight = null;
      });
    }

    try {
      const payload = await feedInFlight;
      feedCache = { payload, timestamp: Date.now() };
      return sendJson(res, 200, payload, {
        'Cache-Control': FEED_CACHE_CONTROL_HEADER,
        'X-MarketView-Cache': 'MISS',
      });
    } catch (err) {
      if (feedCache) {
        return sendJson(res, 200, feedCache.payload, {
          'Cache-Control': FEED_CACHE_CONTROL_HEADER,
          'X-MarketView-Cache': 'STALE',
        });
      }
      return sendJson(res, 502, {
        error: 'Market news feeds unavailable',
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function handleTicker(req, res, searchParams, fetchImpl) {
    if (req?.method && req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    }

    const rawSymbol = req?.query?.symbol ?? searchParams.get('symbol');
    const symbolValue = Array.isArray(rawSymbol) ? rawSymbol[0] : rawSymbol;
    const symbol = validateTickerSymbol(symbolValue);
    if (!symbol) {
      return sendJson(res, 400, { error: 'Invalid ticker symbol' });
    }

    const now = Date.now();
    const cached = tickerCache.get(symbol);
    if (cached && now - cached.timestamp < tickerTtlMs) {
      return sendJson(res, 200, cached.payload, {
        'Cache-Control': FEED_CACHE_CONTROL_HEADER,
        'X-MarketView-Cache': 'HIT',
      });
    }

    let requestPromise = tickerInFlight.get(symbol);
    if (!requestPromise) {
      requestPromise = fetchTickerFeed(symbol, fetchImpl).finally(() => {
        tickerInFlight.delete(symbol);
      });
      tickerInFlight.set(symbol, requestPromise);
    }

    try {
      const payload = await requestPromise;
      tickerCache.set(symbol, { payload, timestamp: Date.now() });
      return sendJson(res, 200, payload, {
        'Cache-Control': FEED_CACHE_CONTROL_HEADER,
        'X-MarketView-Cache': 'MISS',
      });
    } catch (err) {
      if (cached) {
        return sendJson(res, 200, cached.payload, {
          'Cache-Control': FEED_CACHE_CONTROL_HEADER,
          'X-MarketView-Cache': 'STALE',
        });
      }
      return sendJson(res, 502, {
        error: 'Ticker news upstream unavailable',
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function handleStatus(req, res, env) {
    if (req?.method && req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    }

    const status = getServerLlmStatus(env);
    return sendJson(res, 200, status, {
      'Cache-Control': 'no-store',
    });
  }

  async function handleCurate(req, res, fetchImpl, env) {
    if (req?.method && req.method !== 'POST') {
      return sendJson(
        res,
        405,
        { error: 'Method Not Allowed' },
        { 'Cache-Control': 'no-store' }
      );
    }

    const parsedBody = await readCurateJsonBody(req);
    if (parsedBody.errorStatus) {
      return sendJson(
        res,
        parsedBody.errorStatus,
        { error: parsedBody.errorMessage },
        { 'Cache-Control': 'no-store' }
      );
    }

    const body = parsedBody.data;
    if (!body || typeof body !== 'object') {
      return sendJson(
        res,
        400,
        { error: 'Invalid curation request payload' },
        { 'Cache-Control': 'no-store' }
      );
    }

    const mode = body.mode;
    if (mode !== 'market' && mode !== 'ticker') {
      return sendJson(
        res,
        400,
        { error: 'Invalid curation mode' },
        { 'Cache-Control': 'no-store' }
      );
    }

    let validatedTicker = null;
    if (mode === 'ticker') {
      validatedTicker = validateTickerSymbol(body.ticker);
      if (!validatedTicker) {
        return sendJson(
          res,
          400,
          { error: 'Invalid ticker symbol' },
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    if (!Array.isArray(body.candidates) || body.candidates.length === 0) {
      return sendJson(
        res,
        400,
        { error: 'Candidates array must not be empty' },
        { 'Cache-Control': 'no-store' }
      );
    }

    const normalizedPayload = {
      mode,
      ...(validatedTicker ? { ticker: validatedTicker } : {}),
      candidates: body.candidates.slice(0, 40),
    };

    const rawByokKey = getRequestHeader(req, 'x-marketview-llm-key');
    const byokKey = typeof rawByokKey === 'string' ? rawByokKey.trim() : '';

    if (byokKey) {
      const rawProvider = getRequestHeader(req, 'x-marketview-llm-provider');
      const provider =
        typeof rawProvider === 'string' && rawProvider.trim()
          ? rawProvider.trim().toLowerCase()
          : 'gemini';

      if (provider !== 'gemini' && provider !== 'openai_compatible') {
        return sendJson(
          res,
          400,
          { error: 'Unsupported LLM provider' },
          { 'Cache-Control': 'no-store' }
        );
      }

      const rawBaseUrl = getRequestHeader(req, 'x-marketview-llm-base-url');
      let validatedBaseUrl = DEFAULT_OPENAI_BASE_URL;
      if (typeof rawBaseUrl === 'string' && rawBaseUrl.trim()) {
        const checked = validateLlmBaseUrl(rawBaseUrl);
        if (!checked) {
          return sendJson(
            res,
            400,
            { error: 'Invalid LLM baseUrl: HTTPS or localhost required' },
            { 'Cache-Control': 'no-store' }
          );
        }
        validatedBaseUrl = checked;
      }

      const rawModel = getRequestHeader(req, 'x-marketview-llm-model');
      const model =
        (typeof rawModel === 'string' && rawModel.trim()) ||
        (provider === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL);

      try {
        const result = await invokeLlmCuration(
          normalizedPayload,
          {
            provider,
            apiKey: byokKey,
            model,
            baseUrl: provider === 'openai_compatible' ? validatedBaseUrl : undefined,
          },
          fetchImpl
        );
        return sendJson(res, 200, result, {
          'Cache-Control': 'no-store',
          'X-MarketView-Cache': 'BYPASS',
        });
      } catch (err) {
        return sendJson(
          res,
          502,
          {
            error: 'LLM curation upstream unavailable',
            details: err instanceof Error ? err.message : String(err),
          },
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    const geminiKey =
      typeof env?.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
    const openaiKey =
      typeof env?.OPENAI_API_KEY === 'string' ? env.OPENAI_API_KEY.trim() : '';

    if (!geminiKey && !openaiKey) {
      return sendJson(
        res,
        200,
        { configured: false },
        { 'Cache-Control': 'no-store' }
      );
    }

    let llmConfig;
    if (geminiKey) {
      llmConfig = {
        provider: 'gemini',
        apiKey: geminiKey,
        model:
          (typeof env?.GEMINI_MODEL === 'string' && env.GEMINI_MODEL.trim()) ||
          DEFAULT_GEMINI_MODEL,
      };
    } else {
      const rawServerBaseUrl =
        typeof env?.OPENAI_BASE_URL === 'string' ? env.OPENAI_BASE_URL.trim() : '';
      let baseUrl = DEFAULT_OPENAI_BASE_URL;
      if (rawServerBaseUrl) {
        const checked = validateLlmBaseUrl(rawServerBaseUrl);
        if (!checked) {
          return sendJson(
            res,
            500,
            { error: 'Invalid server OPENAI_BASE_URL configuration' },
            { 'Cache-Control': 'no-store' }
          );
        }
        baseUrl = checked;
      }
      llmConfig = {
        provider: 'openai_compatible',
        apiKey: openaiKey,
        baseUrl,
        model:
          (typeof env?.OPENAI_MODEL === 'string' && env.OPENAI_MODEL.trim()) ||
          DEFAULT_OPENAI_MODEL,
      };
    }

    const cacheKey = buildCurateCacheKey(
      normalizedPayload,
      llmConfig.provider,
      llmConfig.model
    );
    const now = Date.now();
    const cached = curateCache.get(cacheKey);
    if (cached && now - cached.timestamp < curateTtlMs) {
      return sendJson(res, 200, cached.payload, {
        'Cache-Control': 'private, max-age=900',
        'X-MarketView-Cache': 'HIT',
      });
    }

    let requestPromise = curateInFlight.get(cacheKey);
    if (!requestPromise) {
      requestPromise = invokeLlmCuration(
        normalizedPayload,
        llmConfig,
        fetchImpl
      ).finally(() => {
        curateInFlight.delete(cacheKey);
      });
      curateInFlight.set(cacheKey, requestPromise);
    }

    try {
      const payload = await requestPromise;
      curateCache.set(cacheKey, { payload, timestamp: Date.now() });
      return sendJson(res, 200, payload, {
        'Cache-Control': 'private, max-age=900',
        'X-MarketView-Cache': 'MISS',
      });
    } catch (err) {
      return sendJson(
        res,
        502,
        {
          error: 'LLM curation upstream unavailable',
          details: err instanceof Error ? err.message : String(err),
        },
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  async function handleRequest(
    req,
    res,
    fetchImpl = defaultFetchImpl,
    callOptions = {}
  ) {
    const env = callOptions.env ?? options.env ?? process.env;
    const { route, searchParams } = resolveNewsRoute(req);

    if (route === 'feed') {
      return handleFeed(req, res, fetchImpl);
    }
    if (route === 'ticker') {
      return handleTicker(req, res, searchParams, fetchImpl);
    }
    if (route === 'status') {
      return handleStatus(req, res, env);
    }
    if (route === 'curate') {
      return handleCurate(req, res, fetchImpl, env);
    }

    return sendJson(res, 400, { error: 'Unsupported news proxy route' });
  }

  handleRequest.clearCache = () => {
    feedCache = null;
    tickerCache.clear();
    curateCache.clear();
  };

  return handleRequest;
}

const defaultHandler = createNewsProxyHandler();

export function clearNewsCache() {
  defaultHandler.clearCache();
}

/**
 * Serverless proxy handler for `/api/news/*` across Vercel, Vite, and Node.
 */
export default async function handler(
  req,
  res,
  fetchImpl = globalThis.fetch,
  options = {}
) {
  return defaultHandler(req, res, fetchImpl, options);
}
