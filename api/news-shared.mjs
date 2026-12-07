export const NEWS_FEED_TTL_MS = 600_000;
export const NEWS_TICKER_TTL_MS = 600_000;
export const NEWS_CURATE_TTL_MS = 900_000;
export const FEED_FETCH_TIMEOUT_MS = 6_000;
export const LLM_FETCH_TIMEOUT_MS = 12_000;
export const CURATE_MAX_BODY_BYTES = 64 * 1024;

export const FEED_CACHE_CONTROL_HEADER =
  's-maxage=600, stale-while-revalidate=1800';

export const TICKER_SYMBOL_REGEX = /^[A-Z0-9.\-^]{1,12}$/;

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

export const NEWS_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/**
 * Strict allowlisted curated financial RSS feeds.
 * No arbitrary URL parameter is ever accepted (prevents open-proxy SSRF).
 */
export const ALLOWED_NEWS_FEEDS = Object.freeze([
  Object.freeze({
    id: 'fed_press',
    name: 'Federal Reserve',
    tier: 1,
    categoryHint: 'macro_policy',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml',
  }),
  Object.freeze({
    id: 'cnbc_top',
    name: 'CNBC',
    tier: 1,
    categoryHint: 'headline',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114',
  }),
  Object.freeze({
    id: 'cnbc_markets',
    name: 'CNBC Markets',
    tier: 1,
    categoryHint: 'macro_policy',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839135',
  }),
  Object.freeze({
    id: 'cnbc_economy',
    name: 'CNBC Economy',
    tier: 1,
    categoryHint: 'macro_policy',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258',
  }),
  Object.freeze({
    id: 'cnbc_tech',
    name: 'CNBC Tech',
    tier: 1,
    categoryHint: 'tech_ai',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=19854910',
  }),
  Object.freeze({
    id: 'cnbc_health',
    name: 'CNBC Health',
    tier: 1,
    categoryHint: 'healthcare',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000108',
  }),
  Object.freeze({
    id: 'cnbc_energy',
    name: 'CNBC Energy',
    tier: 1,
    categoryHint: 'energy',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=19836768',
  }),
  Object.freeze({
    id: 'cnbc_finance',
    name: 'CNBC Finance',
    tier: 1,
    categoryHint: 'finance',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
  }),
  Object.freeze({
    id: 'mw_top',
    name: 'MarketWatch',
    tier: 1,
    categoryHint: 'headline',
    url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories',
  }),
  Object.freeze({
    id: 'mw_pulse',
    name: 'MarketWatch Pulse',
    tier: 1,
    categoryHint: 'macro_policy',
    url: 'https://feeds.content.dowjones.io/public/rss/mw_marketpulse',
  }),
  Object.freeze({
    id: 'wsj_markets',
    name: 'WSJ Markets',
    tier: 1,
    categoryHint: 'headline',
    url: 'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain',
  }),
  Object.freeze({
    id: 'yahoo_top',
    name: 'Yahoo Finance',
    tier: 2,
    categoryHint: 'headline',
    url: 'https://finance.yahoo.com/news/rssindex',
  }),
]);

export const ALLOWED_NEWS_FEED_IDS = new Set(ALLOWED_NEWS_FEEDS.map((f) => f.id));
export const ALLOWED_NEWS_FEED_URLS = new Set(ALLOWED_NEWS_FEEDS.map((f) => f.url));

const VALID_SECTORS = new Set([
  'macro_policy',
  'tech_ai',
  'finance',
  'healthcare',
  'energy',
  'consumer_industrial',
]);

const VALID_IMPACT_TIERS = new Set(['high', 'medium', 'low']);
const VALID_TONES = new Set(['bullish', 'bearish', 'mixed', 'neutral']);
const VALID_OVERALL_TONES = new Set(['Risk-On', 'Cautious', 'Risk-Off', 'Mixed']);

const NAMED_HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  mdash: '—',
  ndash: '–',
  hellip: '...',
};

/**
 * Resolves the `/api/news/*` subroute from either:
 * - Direct `/api/news/feed`, `/api/news/ticker?symbol=NVDA`, `/api/news/status`, `/api/news/curate`
 * - Rewritten `/api/news.mjs?path=feed` or `/api/news.mjs?path=ticker&symbol=NVDA`
 *
 * Returns `{ route, searchParams }` or `{ route: null, searchParams }` for unknown routes.
 */
export function resolveNewsRoute(req) {
  const rawUrl = req?.url || '/';
  const parsed = new URL(rawUrl, 'https://marketview.local');

  const pathParam = req?.query?.path ?? parsed.searchParams.get('path');
  let routeSubPath = '';
  if (pathParam) {
    routeSubPath = Array.isArray(pathParam)
      ? pathParam.join('/')
      : String(pathParam);
  } else if (parsed.pathname.startsWith('/api/news')) {
    routeSubPath = parsed.pathname.slice('/api/news'.length);
  } else {
    routeSubPath = parsed.pathname;
  }

  const normalizedRoute = routeSubPath.replace(/^\/+|\/+$/g, '');
  if (
    normalizedRoute !== 'feed' &&
    normalizedRoute !== 'ticker' &&
    normalizedRoute !== 'status' &&
    normalizedRoute !== 'curate'
  ) {
    return { route: null, searchParams: parsed.searchParams };
  }

  return { route: normalizedRoute, searchParams: parsed.searchParams };
}

/**
 * Validates and normalizes a ticker symbol against `/^[A-Z0-9.\-^]{1,12}$/`.
 * Rejects path traversal (`..`), URL schemes, slashes, whitespace, and >12 chars.
 */
export function validateTickerSymbol(rawSymbol) {
  if (typeof rawSymbol !== 'string') {
    return null;
  }
  const normalized = rawSymbol.trim().toUpperCase();
  if (!normalized || normalized.includes('..')) {
    return null;
  }
  if (!TICKER_SYMBOL_REGEX.test(normalized)) {
    return null;
  }
  return normalized;
}

/**
 * Builds the fixed Yahoo Finance ticker RSS URL for a validated symbol.
 */
export function buildYahooTickerRssUrl(validatedSymbol) {
  return `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(
    validatedSymbol
  )}&region=US&lang=en-US`;
}

/**
 * Validates an external article URL (allows only `http:` and `https:`).
 */
export function isSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates a custom OpenAI-compatible LLM `baseUrl`:
 * - Requires `https://`, OR `http://localhost` / `http://127.0.0.1` / `http://[::1]` for local Ollama.
 * - Rejects embedded credentials (`user:pass@`), non-HTTP(S) schemes, and non-local `http://`.
 */
export function validateLlmBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return null;
    }
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]');
    if (!isHttps && !isLocalHttp) {
      return null;
    }
    return trimmed.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function decodeXmlEntities(input) {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)
      ? NAMED_HTML_ENTITIES[lower]
      : full;
  });
}

function cleanXmlText(raw, maxLen = 0) {
  if (!raw || typeof raw !== 'string') {
    return '';
  }
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const withoutScripts = withoutCdata
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  const decoded = decodeXmlEntities(withoutScripts);
  const withoutTags = decoded.replace(/<\/?[a-zA-Z!][^>]*>/g, ' ');
  const collapsed = withoutTags.replace(/\s+/g, ' ').trim();
  if (maxLen > 0 && collapsed.length > maxLen) {
    return `${collapsed.slice(0, maxLen - 1).trimEnd()}…`;
  }
  return collapsed;
}

function extractTagContent(block, tagNames) {
  for (const tag of tagNames) {
    const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(
      `<${escapedTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedTag}>`,
      'i'
    );
    const match = regex.exec(block);
    if (match && match[1] !== undefined) {
      return match[1];
    }
  }
  return '';
}

function extractAtomOrRssLink(block) {
  let fallbackHref = '';

  const attrLinkMatches = block.matchAll(
    /<link\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi
  );
  for (const match of attrLinkMatches) {
    const tag = match[0];
    const href = decodeXmlEntities((match[1] ?? match[2] ?? '').trim());
    if (isSafeHttpUrl(href)) {
      const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      const rel = (relMatch?.[1] ?? relMatch?.[2] ?? '').toLowerCase();
      if (!rel || rel === 'alternate') {
        return href;
      }
      if (!fallbackHref) {
        fallbackHref = href;
      }
    }
  }

  const textLinkMatches = block.matchAll(
    /<link\b(?![^>]*\bhref\s*=)[^>]*>([\s\S]*?)<\/link>/gi
  );
  for (const match of textLinkMatches) {
    const candidate = cleanXmlText(match[1] ?? '');
    if (isSafeHttpUrl(candidate)) {
      return candidate;
    }
  }

  if (fallbackHref) {
    return fallbackHref;
  }

  const guidRaw = extractTagContent(block, ['guid']);
  const guidCandidate = cleanXmlText(guidRaw);
  if (isSafeHttpUrl(guidCandidate)) {
    return guidCandidate;
  }

  return '';
}

function parsePublishedUnixSec(rawDate, fallbackNowSec) {
  const cleaned = cleanXmlText(rawDate);
  if (!cleaned) {
    return fallbackNowSec;
  }
  const ms = Date.parse(cleaned);
  if (!Number.isFinite(ms) || ms <= 0) {
    return fallbackNowSec;
  }
  const sec = Math.floor(ms / 1000);
  return sec > 0 ? sec : fallbackNowSec;
}

function hashFnv1a(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Pure zero-DOM RSS 2.0 & Atom XML parser returning `RawNewsArticle[]`.
 */
export function parseNewsRssXml(xmlText, options) {
  if (typeof xmlText !== 'string' || !xmlText.trim()) {
    return [];
  }

  const {
    sourceId,
    sourceName,
    sourceTier = 2,
    feedCategoryHint = 'general',
    explicitTickers = [],
    fallbackNowSec = Math.floor(Date.now() / 1000),
  } = options;

  const blocks = [
    ...(xmlText.match(/<item\b[\s\S]*?<\/item>/gi) || []),
    ...(xmlText.match(/<entry\b[\s\S]*?<\/entry>/gi) || []),
  ];

  const articles = [];
  const seenUrls = new Set();

  for (const block of blocks) {
    const title = cleanXmlText(extractTagContent(block, ['title']), 280);
    const url = extractAtomOrRssLink(block);
    if (!title || !url || seenUrls.has(url)) {
      continue;
    }
    seenUrls.add(url);

    const summary = cleanXmlText(
      extractTagContent(block, ['description', 'summary', 'content:encoded', 'content']),
      400
    );
    const rawDate = extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const publishedAt = parsePublishedUnixSec(rawDate, fallbackNowSec);

    articles.push({
      id: `${sourceId}-${hashFnv1a(`${sourceId}|${url}|${title}`)}`,
      title,
      summary,
      url,
      sourceName,
      sourceId,
      sourceTier: sourceTier === 1 ? 1 : 2,
      publishedAt,
      explicitTickers: [...explicitTickers],
      feedCategoryHint,
    });
  }

  return articles;
}

/**
 * Reads a header case-insensitively from either a Web `Headers` object or Node plain header map.
 */
export function getRequestHeader(req, headerName) {
  const headers = req?.headers;
  if (!headers) {
    return undefined;
  }
  if (typeof headers.get === 'function') {
    const val = headers.get(headerName);
    return val === null ? undefined : val;
  }
  const target = headerName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

/**
 * Inspects environment variables for LLM availability without ever leaking keys.
 */
export function getServerLlmStatus(env = process.env) {
  const geminiKey = typeof env?.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  if (geminiKey) {
    const model =
      (typeof env?.GEMINI_MODEL === 'string' && env.GEMINI_MODEL.trim()) ||
      DEFAULT_GEMINI_MODEL;
    return {
      serverLlmConfigured: true,
      provider: 'gemini',
      model,
    };
  }

  const openaiKey = typeof env?.OPENAI_API_KEY === 'string' ? env.OPENAI_API_KEY.trim() : '';
  if (openaiKey) {
    const model =
      (typeof env?.OPENAI_MODEL === 'string' && env.OPENAI_MODEL.trim()) ||
      DEFAULT_OPENAI_MODEL;
    return {
      serverLlmConfigured: true,
      provider: 'openai_compatible',
      model,
    };
  }

  return {
    serverLlmConfigured: false,
    provider: 'none',
    model: null,
  };
}

export async function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = FEED_FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function scrubSecretFromText(text, secret) {
  if (!text || !secret) {
    return text;
  }
  return String(text).split(secret).join('[REDACTED]');
}

function stripMarkdownCodeFences(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenceMatch && fenceMatch[1] ? fenceMatch[1].trim() : trimmed;
}

function buildCurationPrompt(payload) {
  const candidates = (payload.candidates || []).slice(0, 30).map((item) => ({
    clusterId: String(item.clusterId || item.id || ''),
    title: String(item.title || '').slice(0, 180),
    summary: String(item.summary || '').slice(0, 180),
    primarySource: String(item.primarySource || ''),
    sourceCount: Number(item.sourceCount || 1),
    catalyst: String(item.catalyst || 'sector_trend'),
    sectors: Array.isArray(item.sectors) ? item.sectors : [],
    relatedTickers: Array.isArray(item.relatedTickers) ? item.relatedTickers : [],
  }));

  if (payload.mode === 'ticker') {
    return {
      systemPrompt:
        'You are an institutional equity research analyst. Respond ONLY with valid JSON.',
      userPrompt: [
        `Summarize the latest catalysts for ticker ${payload.ticker} in concise JSON.`,
        'Return exact JSON shape:',
        '{"tone":"bullish|bearish|mixed|neutral","bullets":["...","..."]}',
        'Rules: bullets must be 1 to 3 concise sentences (<=200 chars each), grounded strictly in the provided headlines.',
        `Candidates: ${JSON.stringify(candidates)}`,
      ].join('\n'),
    };
  }

  return {
    systemPrompt:
      'You are an institutional macro & equity news editor. Respond ONLY with valid JSON.',
    userPrompt: [
      'Curate the following market news story clusters and synthesize a concise 3-bullet Market Brief.',
      'Return exact JSON shape:',
      '{"brief":{"overallTone":"Risk-On|Cautious|Risk-Off|Mixed","bullets":["...","...","..."]},"stories":[{"clusterId":"...","impactTier":"high|medium|low","whyItMatters":"...","tone":"bullish|bearish|mixed|neutral","promoteToMarketWindow":false,"sectors":["macro_policy|tech_ai|finance|healthcare|energy|consumer_industrial"],"relatedTickers":["NVDA"]}]}',
      'Rules: brief.bullets 1-4 items (<=200 chars each); whyItMatters <=220 chars; only set promoteToMarketWindow=true for systemic industry/market movers; stay faithful to candidate clusterIds.',
      `Candidates: ${JSON.stringify(candidates)}`,
    ].join('\n'),
  };
}

function normalizeLlmJsonOutput(rawParsed, payload, provider, model) {
  if (!rawParsed || typeof rawParsed !== 'object') {
    throw new Error('LLM returned non-object JSON payload');
  }

  if (payload.mode === 'ticker') {
    const tone = VALID_TONES.has(rawParsed.tone) ? rawParsed.tone : 'neutral';
    const rawBullets = Array.isArray(rawParsed.bullets) ? rawParsed.bullets : [];
    const bullets = rawBullets
      .map((b) => (typeof b === 'string' ? b.trim().slice(0, 220) : ''))
      .filter(Boolean)
      .slice(0, 3);

    if (bullets.length === 0) {
      bullets.push(`Recent catalyst coverage tracked for ${payload.ticker}.`);
    }

    return {
      provider,
      model,
      tone,
      bullets,
    };
  }

  const candidateIds = new Set(
    (payload.candidates || [])
      .map((c) => String(c.clusterId || c.id || '').trim())
      .filter(Boolean)
  );

  const rawBrief = rawParsed.brief && typeof rawParsed.brief === 'object' ? rawParsed.brief : {};
  const overallTone = VALID_OVERALL_TONES.has(rawBrief.overallTone)
    ? rawBrief.overallTone
    : 'Mixed';
  const rawBriefBullets = Array.isArray(rawBrief.bullets) ? rawBrief.bullets : [];
  const bullets = rawBriefBullets
    .map((b) => (typeof b === 'string' ? b.trim().slice(0, 220) : ''))
    .filter(Boolean)
    .slice(0, 4);
  if (bullets.length === 0) {
    bullets.push('Market news brief updated across key macro and equity catalysts.');
  }

  const rawStories = Array.isArray(rawParsed.stories) ? rawParsed.stories : [];
  const stories = [];
  for (const item of rawStories) {
    if (!item || typeof item !== 'object') continue;
    const clusterId = typeof item.clusterId === 'string' ? item.clusterId.trim() : '';
    if (!clusterId || (candidateIds.size > 0 && !candidateIds.has(clusterId))) {
      continue;
    }
    const whyItMatters =
      typeof item.whyItMatters === 'string' ? item.whyItMatters.trim().slice(0, 240) : '';
    if (!whyItMatters) continue;

    const impactTier = VALID_IMPACT_TIERS.has(item.impactTier)
      ? item.impactTier
      : 'medium';
    const tone = VALID_TONES.has(item.tone) ? item.tone : 'neutral';

    const entry = {
      clusterId,
      impactTier,
      whyItMatters,
      tone,
      promoteToMarketWindow: Boolean(item.promoteToMarketWindow),
    };

    if (Array.isArray(item.sectors)) {
      const sectors = item.sectors.filter((s) => VALID_SECTORS.has(s));
      if (sectors.length > 0) {
        entry.sectors = sectors;
      }
    }

    if (Array.isArray(item.relatedTickers)) {
      const tickers = item.relatedTickers
        .map((t) => validateTickerSymbol(t))
        .filter(Boolean);
      if (tickers.length > 0) {
        entry.relatedTickers = tickers;
      }
    }

    stories.push(entry);
  }

  return {
    provider,
    model,
    brief: {
      overallTone,
      bullets,
    },
    stories,
  };
}

/**
 * Invokes Gemini or an OpenAI-compatible chat/completions endpoint and normalizes the JSON output.
 */
export async function invokeLlmCuration(
  payload,
  llmConfig,
  fetchImpl = globalThis.fetch
) {
  const { provider, apiKey, model, baseUrl } = llmConfig;
  const { systemPrompt, userPrompt } = buildCurationPrompt(payload);

  try {
    if (provider === 'gemini') {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;
      const response = await fetchWithTimeout(
        fetchImpl,
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json',
            },
          }),
        },
        LLM_FETCH_TIMEOUT_MS
      );

      if (!response.ok) {
        throw new Error(`Gemini upstream returned HTTP ${response.status}`);
      }

      const data = await response.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof rawText !== 'string' || !rawText.trim()) {
        throw new Error('Gemini returned empty response');
      }
      const parsed = JSON.parse(stripMarkdownCodeFences(rawText));
      return normalizeLlmJsonOutput(parsed, payload, 'gemini', model);
    }

    const resolvedBaseUrl = baseUrl || DEFAULT_OPENAI_BASE_URL;
    const endpoint = `${resolvedBaseUrl.replace(/\/+$/, '')}/chat/completions`;
    const response = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      },
      LLM_FETCH_TIMEOUT_MS
    );

    if (!response.ok) {
      throw new Error(`OpenAI-compatible upstream returned HTTP ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.choices?.[0]?.message?.content;
    if (typeof rawText !== 'string' || !rawText.trim()) {
      throw new Error('OpenAI-compatible upstream returned empty response');
    }
    const parsed = JSON.parse(stripMarkdownCodeFences(rawText));
    return normalizeLlmJsonOutput(parsed, payload, 'openai_compatible', model);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(scrubSecretFromText(rawMsg, apiKey));
  }
}

/**
 * Builds the deterministic cache key for server-managed LLM curation responses.
 * Never used for BYOK requests.
 */
export function buildCurateCacheKey(payload, provider, model) {
  const clusterIds = (payload.candidates || [])
    .map((c) => String(c.clusterId || c.id || '').trim())
    .filter(Boolean)
    .sort()
    .join(',');
  const scope = payload.mode === 'ticker' ? `ticker:${payload.ticker}` : 'market';
  return `${scope}|${provider}|${model}|${clusterIds}`;
}
