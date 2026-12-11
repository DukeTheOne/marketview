import {
  ALLOWED_ARTICLE_HOST_SUFFIXES,
  ALLOWED_NEWS_FEEDS,
  ARTICLE_EXTRACT_TTL_MS,
  ARTICLE_FETCH_TIMEOUT_MS,
  ARTICLES_BATCH_MAX_BODY_BYTES,
  BELLWETHER_CIK_BY_TICKER,
  buildCurateCacheKey,
  buildDeterministicStorySummaryServer,
  buildStorySummaryCacheKey,
  buildYahooTickerRssUrl,
  CURATE_MAX_BODY_BYTES,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  EARNINGS_CACHE_CONTROL_HEADER,
  extractArticleContentFromHtml,
  extractLatestSecEarningsFromSubmissions,
  FEED_CACHE_CONTROL_HEADER,
  FEED_FETCH_TIMEOUT_MS,
  fetchAndExtractClusterArticle,
  fetchWithTimeout,
  getArticleSourcePriority,
  getRequestHeader,
  getServerLlmStatus,
  invokeLlmCuration,
  invokeStorySummaryLlm,
  NEWS_BROWSER_USER_AGENT,
  NEWS_CURATE_TTL_MS,
  NEWS_EARNINGS_TTL_MS,
  NEWS_FEED_TTL_MS,
  NEWS_TICKER_TTL_MS,
  padSecCik10,
  parseNewsRssXml,
  resolveNewsRoute,
  SEC_COMPANY_TICKERS_TTL_MS,
  SEC_EDGAR_SEARCH_URL,
  SEC_EDGAR_USER_AGENT,
  setBoundedCache,
  STORY_SUMMARY_TTL_MS,
  touchBoundedCache,
  VALID_TAB_IDS,
  validateArticleFetchUrl,
  validateLlmBaseUrl,
  validateTickerSymbol,
  escapeRegExpLiteral,
  buildSafeTickerMentionRegex,
} from './news-shared.mjs';

export {
  ALLOWED_ARTICLE_HOST_SUFFIXES,
  ALLOWED_NEWS_FEEDS,
  ALLOWED_NEWS_FEED_IDS,
  ALLOWED_NEWS_FEED_URLS,
  BELLWETHER_CIK_BY_TICKER,
  EARNINGS_CACHE_CONTROL_HEADER,
  FEED_CACHE_CONTROL_HEADER,
  TICKER_SYMBOL_REGEX,
  buildYahooTickerRssUrl,
  extractArticleContentFromHtml,
  extractLatestSecEarningsFromSubmissions,
  fetchAndExtractClusterArticle,
  getArticleSourcePriority,
  getServerLlmStatus,
  parseNewsRssXml,
  resolveNewsRoute,
  setBoundedCache,
  touchBoundedCache,
  validateArticleFetchUrl,
  validateLlmBaseUrl,
  validateTickerSymbol,
  escapeRegExpLiteral,
  buildSafeTickerMentionRegex,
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

async function readCurateJsonBody(req, maxBodyBytes = CURATE_MAX_BODY_BYTES) {
  const limitKb = Math.round(maxBodyBytes / 1024);
  const limitMsg = `Request body exceeds ${limitKb} KB limit`;
  const rawContentLength = getRequestHeader(req, 'content-length');
  if (rawContentLength !== undefined) {
    const declaredBytes = Number(rawContentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBodyBytes) {
      return {
        errorStatus: 413,
        errorMessage: limitMsg,
      };
    }
  }

  if (req && req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf-8') > maxBodyBytes) {
        return {
          errorStatus: 413,
          errorMessage: limitMsg,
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
      if (req.body.byteLength > maxBodyBytes) {
        return {
          errorStatus: 413,
          errorMessage: limitMsg,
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
      if (Buffer.byteLength(serialized, 'utf-8') > maxBodyBytes) {
        return {
          errorStatus: 413,
          errorMessage: limitMsg,
        };
      }
      return { data: req.body };
    }
  }

  if (req && typeof req.text === 'function') {
    const text = await req.text();
    if (Buffer.byteLength(text, 'utf-8') > maxBodyBytes) {
      return {
        errorStatus: 413,
        errorMessage: limitMsg,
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
      if (totalBytes > maxBodyBytes) {
        return {
          errorStatus: 413,
          errorMessage: limitMsg,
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
  const earningsTtlMs = Number(options.earningsTtlMs ?? NEWS_EARNINGS_TTL_MS);
  const articleExtractTtlMs = Number(
    options.articleExtractTtlMs ?? ARTICLE_EXTRACT_TTL_MS
  );
  const storySummaryTtlMs = Number(
    options.storySummaryTtlMs ?? STORY_SUMMARY_TTL_MS
  );
  const articleTimeoutMs = Number(
    options.articleTimeoutMs ?? ARTICLE_FETCH_TIMEOUT_MS
  );
  const feedTimeoutMs = Number(options.feedTimeoutMs ?? FEED_FETCH_TIMEOUT_MS);

  const maxCacheOverride =
    typeof options.maxCacheEntries === 'number' &&
    Number.isFinite(options.maxCacheEntries) &&
    options.maxCacheEntries > 0
      ? options.maxCacheEntries
      : null;
  const maxCacheConfig =
    options.maxCacheEntries && typeof options.maxCacheEntries === 'object'
      ? options.maxCacheEntries
      : {};
  const maxTickerCacheEntries = Number(
    options.maxTickerCacheEntries ?? maxCacheConfig.ticker ?? maxCacheOverride ?? 500
  );
  const maxEarningsCacheEntries = Number(
    options.maxEarningsCacheEntries ?? maxCacheConfig.earnings ?? maxCacheOverride ?? 500
  );
  const maxCurateCacheEntries = Number(
    options.maxCurateCacheEntries ?? maxCacheConfig.curate ?? maxCacheOverride ?? 200
  );
  const maxArticleExtractCacheEntries = Number(
    options.maxArticleExtractCacheEntries ??
      maxCacheConfig.articleExtract ??
      maxCacheOverride ??
      250
  );
  const maxStorySummaryCacheEntries = Number(
    options.maxStorySummaryCacheEntries ??
      maxCacheConfig.storySummary ??
      maxCacheOverride ??
      500
  );

  /** @type {{ payload: any; timestamp: number } | null} */
  let feedCache = null;
  /** @type {Promise<any> | null} */
  let feedInFlight = null;

  /** @type {Map<string, { payload: any; timestamp: number }>} */
  const tickerCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const tickerInFlight = new Map();

  /** @type {Map<string, { payload: any; timestamp: number }>} */
  const earningsCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const earningsInFlight = new Map();

  /** @type {{ map: Map<string, string>; timestamp: number } | null} */
  let companyTickersCache = null;
  /** @type {Promise<Map<string, string>> | null} */
  let companyTickersInFlight = null;

  /** @type {Map<string, { payload: any; timestamp: number }>} */
  const curateCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const curateInFlight = new Map();

  /** @type {Map<string, { result: any; timestamp: number }>} */
  const articleExtractCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const articleExtractInFlight = new Map();

  /** @type {Map<string, { payload: any; timestamp: number }>} */
  const storySummaryCache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const storySummaryInFlight = new Map();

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
      touchBoundedCache(tickerCache, symbol);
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
      const writeNow = Date.now();
      setBoundedCache(
        tickerCache,
        symbol,
        { payload, timestamp: writeNow },
        maxTickerCacheEntries,
        (entry) => writeNow - entry.timestamp >= tickerTtlMs
      );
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

  async function loadSecCompanyTickersMap(fetchImpl) {
    const now = Date.now();
    if (
      companyTickersCache &&
      now - companyTickersCache.timestamp < SEC_COMPANY_TICKERS_TTL_MS
    ) {
      return companyTickersCache.map;
    }

    if (!companyTickersInFlight) {
      companyTickersInFlight = (async () => {
        const response = await fetchWithTimeout(
          fetchImpl,
          'https://www.sec.gov/files/company_tickers.json',
          {
            method: 'GET',
            headers: {
              'User-Agent': SEC_EDGAR_USER_AGENT,
              Accept: 'application/json',
            },
          },
          feedTimeoutMs
        );
        if (!response.ok) {
          throw new Error(
            `SEC company_tickers.json returned HTTP ${response.status}`
          );
        }
        const rawJson = await response.json();
        const nextMap = new Map();
        if (rawJson && typeof rawJson === 'object') {
          for (const entry of Object.values(rawJson)) {
            if (!entry || typeof entry !== 'object') continue;
            const ticker = String(entry.ticker || '').trim().toUpperCase();
            const cik10 = padSecCik10(entry.cik_str);
            if (ticker && cik10 && !nextMap.has(ticker)) {
              nextMap.set(ticker, cik10);
            }
          }
        }
        companyTickersCache = { map: nextMap, timestamp: Date.now() };
        return nextMap;
      })().finally(() => {
        companyTickersInFlight = null;
      });
    }

    return companyTickersInFlight;
  }

  async function resolveSecCik10(symbol, fetchImpl) {
    const dashedSymbol = symbol.replace(/\./g, '-');
    const fastHit =
      BELLWETHER_CIK_BY_TICKER[symbol] ??
      BELLWETHER_CIK_BY_TICKER[dashedSymbol];
    if (fastHit) {
      return fastHit;
    }

    const secMap = await loadSecCompanyTickersMap(fetchImpl);
    return secMap.get(symbol) ?? secMap.get(dashedSymbol) ?? null;
  }

  async function fetchSecEarnings(symbol, fetchImpl) {
    const fetchedAt = Math.floor(Date.now() / 1000);
    const cik10 = await resolveSecCik10(symbol, fetchImpl);
    if (!cik10) {
      return {
        ticker: symbol,
        latestFiling: null,
        secSearchUrl: SEC_EDGAR_SEARCH_URL,
        nextEarningsDate: null,
        nextEarningsTiming: 'unknown',
        isNextEarningsEstimated: true,
        fetchedAt,
      };
    }

    const submissionsUrl = `https://data.sec.gov/submissions/CIK${cik10}.json`;
    const response = await fetchWithTimeout(
      fetchImpl,
      submissionsUrl,
      {
        method: 'GET',
        headers: {
          'User-Agent': SEC_EDGAR_USER_AGENT,
          Accept: 'application/json',
        },
      },
      feedTimeoutMs
    );

    if (!response.ok) {
      throw new Error(`SEC EDGAR submissions returned HTTP ${response.status}`);
    }

    const submissionsJson = await response.json();
    const extracted = extractLatestSecEarningsFromSubmissions(
      submissionsJson,
      cik10,
      fetchedAt
    );

    return {
      ticker: symbol,
      latestFiling: extracted.latestFiling,
      secSearchUrl: extracted.secSearchUrl,
      nextEarningsDate: extracted.nextEarningsDate,
      nextEarningsTiming: 'unknown',
      isNextEarningsEstimated: true,
      fetchedAt,
    };
  }

  async function handleEarnings(req, res, searchParams, fetchImpl) {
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
    const cached = earningsCache.get(symbol);
    if (cached && now - cached.timestamp < earningsTtlMs) {
      touchBoundedCache(earningsCache, symbol);
      return sendJson(res, 200, cached.payload, {
        'Cache-Control': EARNINGS_CACHE_CONTROL_HEADER,
        'X-MarketView-Cache': 'HIT',
      });
    }

    let requestPromise = earningsInFlight.get(symbol);
    if (!requestPromise) {
      requestPromise = fetchSecEarnings(symbol, fetchImpl).finally(() => {
        earningsInFlight.delete(symbol);
      });
      earningsInFlight.set(symbol, requestPromise);
    }

    try {
      const payload = await requestPromise;
      const writeNow = Date.now();
      setBoundedCache(
        earningsCache,
        symbol,
        { payload, timestamp: writeNow },
        maxEarningsCacheEntries,
        (entry) => writeNow - entry.timestamp >= earningsTtlMs
      );
      return sendJson(res, 200, payload, {
        'Cache-Control': EARNINGS_CACHE_CONTROL_HEADER,
        'X-MarketView-Cache': 'MISS',
      });
    } catch (err) {
      if (cached) {
        return sendJson(res, 200, cached.payload, {
          'Cache-Control': EARNINGS_CACHE_CONTROL_HEADER,
          'X-MarketView-Cache': 'STALE',
        });
      }
      return sendJson(res, 502, {
        error: 'SEC EDGAR earnings upstream unavailable',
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

  function resolveRequestLlmConfig(req, env) {
    const rawByokKey = getRequestHeader(req, 'x-marketview-llm-key');
    const byokKey = typeof rawByokKey === 'string' ? rawByokKey.trim() : '';

    if (byokKey) {
      const rawProvider = getRequestHeader(req, 'x-marketview-llm-provider');
      const provider =
        typeof rawProvider === 'string' && rawProvider.trim()
          ? rawProvider.trim().toLowerCase()
          : 'gemini';

      if (provider !== 'gemini' && provider !== 'openai_compatible') {
        return { errorStatus: 400, errorMessage: 'Unsupported LLM provider' };
      }

      const rawBaseUrl = getRequestHeader(req, 'x-marketview-llm-base-url');
      let validatedBaseUrl = DEFAULT_OPENAI_BASE_URL;
      if (typeof rawBaseUrl === 'string' && rawBaseUrl.trim()) {
        const checked = validateLlmBaseUrl(rawBaseUrl);
        if (!checked) {
          return {
            errorStatus: 400,
            errorMessage: 'Invalid LLM baseUrl: HTTPS or localhost required',
          };
        }
        validatedBaseUrl = checked;
      }

      const rawModel = getRequestHeader(req, 'x-marketview-llm-model');
      const model =
        (typeof rawModel === 'string' && rawModel.trim()) ||
        (provider === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL);

      return {
        isByok: true,
        llmConfig: {
          provider,
          apiKey: byokKey,
          model,
          baseUrl: provider === 'openai_compatible' ? validatedBaseUrl : undefined,
        },
      };
    }

    const geminiKey =
      typeof env?.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
    const openaiKey =
      typeof env?.OPENAI_API_KEY === 'string' ? env.OPENAI_API_KEY.trim() : '';

    if (!geminiKey && !openaiKey) {
      return { isByok: false, llmConfig: null };
    }

    if (geminiKey) {
      return {
        isByok: false,
        llmConfig: {
          provider: 'gemini',
          apiKey: geminiKey,
          model:
            (typeof env?.GEMINI_MODEL === 'string' && env.GEMINI_MODEL.trim()) ||
            DEFAULT_GEMINI_MODEL,
        },
      };
    }

    const rawServerBaseUrl =
      typeof env?.OPENAI_BASE_URL === 'string' ? env.OPENAI_BASE_URL.trim() : '';
    let baseUrl = DEFAULT_OPENAI_BASE_URL;
    if (rawServerBaseUrl) {
      const checked = validateLlmBaseUrl(rawServerBaseUrl);
      if (!checked) {
        return {
          errorStatus: 500,
          errorMessage: 'Invalid server OPENAI_BASE_URL configuration',
        };
      }
      baseUrl = checked;
    }

    return {
      isByok: false,
      llmConfig: {
        provider: 'openai_compatible',
        apiKey: openaiKey,
        baseUrl,
        model:
          (typeof env?.OPENAI_MODEL === 'string' && env.OPENAI_MODEL.trim()) ||
          DEFAULT_OPENAI_MODEL,
      },
    };
  }

  async function handleArticles(req, res, fetchImpl) {
    if (req?.method && req.method !== 'POST') {
      return sendJson(
        res,
        405,
        { error: 'Method Not Allowed' },
        { 'Cache-Control': 'no-store' }
      );
    }

    const parsedBody = await readCurateJsonBody(req, ARTICLES_BATCH_MAX_BODY_BYTES);
    if (parsedBody.errorStatus) {
      return sendJson(
        res,
        parsedBody.errorStatus,
        { error: parsedBody.errorMessage },
        { 'Cache-Control': 'no-store' }
      );
    }

    const body = parsedBody.data;
    if (!body || typeof body !== 'object' || !Array.isArray(body.clusters)) {
      return sendJson(
        res,
        400,
        { error: 'Invalid articles batch payload: clusters array required' },
        { 'Cache-Control': 'no-store' }
      );
    }

    if (body.clusters.length === 0 || body.clusters.length > 6) {
      return sendJson(
        res,
        400,
        { error: 'Clusters array must contain between 1 and 6 items' },
        { 'Cache-Control': 'no-store' }
      );
    }

    for (const cluster of body.clusters) {
      if (
        !cluster ||
        typeof cluster !== 'object' ||
        typeof cluster.clusterId !== 'string' ||
        !cluster.clusterId.trim() ||
        !Array.isArray(cluster.sources)
      ) {
        return sendJson(
          res,
          400,
          { error: 'Each cluster requires clusterId and sources array' },
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    const settled = await Promise.allSettled(
      body.clusters.map((cluster) =>
        fetchAndExtractClusterArticle(
          cluster,
          fetchImpl,
          articleExtractCache,
          articleExtractInFlight,
          {
            ttlMs: articleExtractTtlMs,
            timeoutMs: articleTimeoutMs,
            maxCacheEntries: maxArticleExtractCacheEntries,
          }
        )
      )
    );

    const results = body.clusters.map((cluster, idx) => {
      const outcome = settled[idx];
      if (outcome && outcome.status === 'fulfilled') {
        return outcome.value;
      }
      return {
        clusterId: String(cluster.clusterId).trim(),
        extractedText: '',
        extractedSentences: [],
        sourceUsed: null,
        accessStatus: 'paywalled_fallback',
      };
    });

    return sendJson(
      res,
      200,
      {
        results,
        fetchedAt: Math.floor(Date.now() / 1000),
      },
      { 'Cache-Control': 'no-store' }
    );
  }

  async function handleStorySummary(req, res, fetchImpl, env) {
    if (req?.method && req.method !== 'POST') {
      return sendJson(
        res,
        405,
        { error: 'Method Not Allowed' },
        { 'Cache-Control': 'no-store' }
      );
    }

    const parsedBody = await readCurateJsonBody(req, ARTICLES_BATCH_MAX_BODY_BYTES);
    if (parsedBody.errorStatus) {
      return sendJson(
        res,
        parsedBody.errorStatus,
        { error: parsedBody.errorMessage },
        { 'Cache-Control': 'no-store' }
      );
    }

    const body = parsedBody.data;
    if (
      !body ||
      typeof body !== 'object' ||
      typeof body.storyId !== 'string' ||
      !body.storyId.trim() ||
      typeof body.title !== 'string' ||
      !body.title.trim()
    ) {
      return sendJson(
        res,
        400,
        { error: 'Invalid story summary request: storyId and title required' },
        { 'Cache-Control': 'no-store' }
      );
    }

    const resolvedLlm = resolveRequestLlmConfig(req, env);
    if (resolvedLlm.errorStatus) {
      return sendJson(
        res,
        resolvedLlm.errorStatus,
        { error: resolvedLlm.errorMessage },
        { 'Cache-Control': 'no-store' }
      );
    }

    const storyId = body.storyId.trim();
    const title = body.title.trim();
    const primarySource =
      typeof body.primarySource === 'string' && body.primarySource.trim()
        ? body.primarySource.trim()
        : 'Source';
    const catalyst =
      typeof body.catalyst === 'string' ? body.catalyst : 'sector_trend';
    const sectors = Array.isArray(body.sectors) ? body.sectors : ['macro_policy'];
    const relatedTickers = Array.isArray(body.relatedTickers)
      ? Array.from(
          new Set(
            body.relatedTickers
              .map((t) => (typeof t === 'string' ? validateTickerSymbol(t) : null))
              .filter(Boolean)
          )
        ).slice(0, 12)
      : [];
    const sources = Array.isArray(body.sources) ? body.sources : [];
    const rssSummary = typeof body.rssSummary === 'string' ? body.rssSummary : '';
    const clusterTitles = sources
      .map((s) => (s && typeof s.title === 'string' ? s.title : ''))
      .filter(Boolean);

    const extracted = await fetchAndExtractClusterArticle(
      { clusterId: storyId, title, sources },
      fetchImpl,
      articleExtractCache,
      articleExtractInFlight,
      {
        ttlMs: articleExtractTtlMs,
        timeoutMs: articleTimeoutMs,
        maxCacheEntries: maxArticleExtractCacheEntries,
      }
    );

    const { isByok, llmConfig } = resolvedLlm;

    const buildSummaryPayload = async () => {
      if (llmConfig) {
        try {
          const llmResult = await invokeStorySummaryLlm(
            {
              title,
              primarySource: extracted.sourceUsed ?? primarySource,
              catalyst,
              sectors,
              relatedTickers,
              extractedText: extracted.extractedText,
              rssSummary,
              clusterTitles,
              accessStatus: extracted.accessStatus,
            },
            llmConfig,
            fetchImpl
          );
          return {
            storyId,
            articleSummary: llmResult.articleSummary,
            whyItMatters: llmResult.whyItMatters,
            accessStatus: extracted.accessStatus,
            sourceUsed: extracted.sourceUsed,
            curationMode:
              llmResult.provider === 'gemini'
                ? 'llm_gemini'
                : 'llm_openai_compatible',
            modelLabel: llmResult.model,
            fetchedAt: Math.floor(Date.now() / 1000),
          };
        } catch {
          // Graceful fallback to deterministic extractive summary on LLM failure/timeout
        }
      }

      const deterministic = buildDeterministicStorySummaryServer({
        title,
        catalyst,
        sectors,
        relatedTickers,
        extractedText: extracted.extractedText,
        extractedSentences: extracted.extractedSentences,
        rssSummary,
        clusterTitles,
      });

      return {
        storyId,
        articleSummary: deterministic.articleSummary,
        whyItMatters: deterministic.whyItMatters,
        accessStatus: extracted.accessStatus,
        sourceUsed: extracted.sourceUsed,
        curationMode: 'deterministic',
        modelLabel: null,
        fetchedAt: Math.floor(Date.now() / 1000),
      };
    };

    const sendSummaryFailure = (err) =>
      sendJson(
        res,
        500,
        {
          error: 'Failed to generate story summary',
          message: err instanceof Error ? err.message : String(err),
        },
        { 'Cache-Control': 'no-store' }
      );

    if (isByok) {
      try {
        const payload = await buildSummaryPayload();
        return sendJson(res, 200, payload, {
          'Cache-Control': 'no-store',
          'X-MarketView-Cache': 'BYPASS',
        });
      } catch (err) {
        return sendSummaryFailure(err);
      }
    }

    const cacheKey = buildStorySummaryCacheKey(
      storyId,
      extracted.sourceUsed,
      extracted.accessStatus,
      llmConfig
    );
    const now = Date.now();
    const cached = storySummaryCache.get(cacheKey);
    if (cached && now - cached.timestamp < storySummaryTtlMs) {
      touchBoundedCache(storySummaryCache, cacheKey);
      return sendJson(res, 200, cached.payload, {
        'Cache-Control': 'private, max-age=1800',
        'X-MarketView-Cache': 'HIT',
      });
    }

    let pending = storySummaryInFlight.get(cacheKey);
    if (!pending) {
      pending = buildSummaryPayload().finally(() => {
        storySummaryInFlight.delete(cacheKey);
      });
      storySummaryInFlight.set(cacheKey, pending);
    }

    try {
      const payload = await pending;
      const writeNow = Date.now();
      setBoundedCache(
        storySummaryCache,
        cacheKey,
        { payload, timestamp: writeNow },
        maxStorySummaryCacheEntries,
        (entry) => writeNow - entry.timestamp >= storySummaryTtlMs
      );
      return sendJson(res, 200, payload, {
        'Cache-Control': 'private, max-age=1800',
        'X-MarketView-Cache': 'MISS',
      });
    } catch (err) {
      return sendSummaryFailure(err);
    }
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

    const activeTabs24h =
      mode === 'market' && Array.isArray(body.activeTabs24h)
        ? Array.from(
            new Set(
              body.activeTabs24h.filter(
                (t) => typeof t === 'string' && VALID_TAB_IDS.has(t)
              )
            )
          )
        : undefined;

    const normalizedCandidates = body.candidates.slice(0, 40).map((item) => {
      if (!item || typeof item !== 'object') {
        return item;
      }
      return {
        ...item,
        ...(typeof item.isWithin24h === 'boolean'
          ? { isWithin24h: item.isWithin24h }
          : {}),
      };
    });

    const normalizedPayload = {
      mode,
      ...(validatedTicker ? { ticker: validatedTicker } : {}),
      ...(activeTabs24h ? { activeTabs24h } : {}),
      candidates: normalizedCandidates,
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
      touchBoundedCache(curateCache, cacheKey);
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
      const writeNow = Date.now();
      setBoundedCache(
        curateCache,
        cacheKey,
        { payload, timestamp: writeNow },
        maxCurateCacheEntries,
        (entry) => writeNow - entry.timestamp >= curateTtlMs
      );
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
    if (route === 'earnings') {
      return handleEarnings(req, res, searchParams, fetchImpl);
    }
    if (route === 'status') {
      return handleStatus(req, res, env);
    }
    if (route === 'curate') {
      return handleCurate(req, res, fetchImpl, env);
    }
    if (route === 'articles') {
      return handleArticles(req, res, fetchImpl);
    }
    if (route === 'story-summary') {
      return handleStorySummary(req, res, fetchImpl, env);
    }

    return sendJson(res, 400, { error: 'Unsupported news proxy route' });
  }

  handleRequest.clearCache = () => {
    feedCache = null;
    tickerCache.clear();
    earningsCache.clear();
    companyTickersCache = null;
    curateCache.clear();
    articleExtractCache.clear();
    storySummaryCache.clear();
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
