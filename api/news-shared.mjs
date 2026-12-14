export const NEWS_FEED_TTL_MS = 600_000;
export const NEWS_TICKER_TTL_MS = 600_000;
export const NEWS_CURATE_TTL_MS = 900_000;
export const NEWS_EARNINGS_TTL_MS = 3_600_000;
export const SEC_COMPANY_TICKERS_TTL_MS = 86_400_000;
export const FEED_FETCH_TIMEOUT_MS = 6_000;
export const LLM_FETCH_TIMEOUT_MS = 12_000;
export const CURATE_MAX_BODY_BYTES = 128 * 1024;
export const ARTICLES_BATCH_MAX_BODY_BYTES = 64 * 1024;

export const ARTICLE_FETCH_TIMEOUT_MS = 2_800;
export const ARTICLE_MAX_HTML_BYTES = 262_144;
export const ARTICLE_EXTRACT_TTL_MS = 1_800_000;
export const STORY_SUMMARY_TTL_MS = 1_800_000;

/**
 * Refreshes an entry's recency in an insertion-ordered Map (LRU touch).
 *
 * @template K, V
 * @param {Map<K, V> | null | undefined} map
 * @param {K} key
 * @returns {V | undefined}
 */
export function touchBoundedCache(map, key) {
  if (!map || !map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

/**
 * Writes an entry into a capacity-bounded Map, purging expired entries first
 * and then evicting oldest-inserted/least-recently-touched entries if still at capacity.
 *
 * @template K, V
 * @param {Map<K, V> | null | undefined} map
 * @param {K} key
 * @param {V} value
 * @param {number} maxEntries
 * @param {(value: V) => boolean} [isExpiredFn]
 */
export function setBoundedCache(map, key, value, maxEntries, isExpiredFn) {
  if (!map || !Number.isFinite(maxEntries) || maxEntries <= 0) return;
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

export const ALLOWED_ARTICLE_HOST_SUFFIXES = Object.freeze([
  'federalreserve.gov',
  'sec.gov',
  'cnbc.com',
  'yahoo.com',
  'marketwatch.com',
  'wsj.com',
  'reuters.com',
  'bloomberg.com',
  'barrons.com',
  'ft.com',
  'apnews.com',
  'investors.com',
  'benzinga.com',
  'seekingalpha.com',
  'foxbusiness.com',
  'investing.com',
  'businesswire.com',
  'prnewswire.com',
  'globenewswire.com',
  'morningstar.com',
  'thestreet.com',
  'zacks.com',
  'tipranks.com',
]);

export const FEED_CACHE_CONTROL_HEADER =
  's-maxage=600, stale-while-revalidate=1800';
export const EARNINGS_CACHE_CONTROL_HEADER =
  's-maxage=3600, stale-while-revalidate=86400';

export const SEC_EDGAR_USER_AGENT =
  'MarketView/1.0 (https://marketview.local; opensource@marketview.local)';
export const SEC_EDGAR_SEARCH_URL =
  'https://www.sec.gov/edgar/searchedgar/companysearch';

export const BELLWETHER_CIK_BY_TICKER = Object.freeze({
  AAPL: '0000320193',
  NVDA: '0001045810',
  MSFT: '0000789019',
  GOOG: '0001652044',
  GOOGL: '0001652044',
  AMZN: '0001018724',
  META: '0001326801',
  TSLA: '0001318605',
  'BRK.B': '0001067983',
  JPM: '0000019617',
  GS: '0000886982',
  MS: '0000895421',
  BAC: '0000070858',
  C: '0000831001',
  WFC: '0000072971',
  BLK: '0001364742',
  V: '0001403161',
  MA: '0001141391',
  PYPL: '0001633917',
  COIN: '0001679788',
  LLY: '0000059478',
  UNH: '0000731766',
  PFE: '0000078003',
  JNJ: '0000200406',
  MRK: '0000310158',
  ABBV: '0001551152',
  AMGN: '0000318154',
  MRNA: '0001682852',
  XOM: '0000034088',
  CVX: '0000093410',
  COP: '0001163165',
  SLB: '0000087347',
  NEE: '0000753308',
  WMT: '0000104169',
  COST: '0000909832',
  TGT: '0000027419',
  HD: '0000354950',
  SBUX: '0000829224',
  MCD: '0000063908',
  NKE: '0000320187',
  DIS: '0001744489',
  BA: '0000012927',
  LMT: '0000936468',
  CAT: '0000018230',
  F: '0000037996',
  GM: '0001467858',
  FDX: '0001048911',
  UPS: '0001090727',
  AMD: '0000002488',
  AVGO: '0001730168',
  INTC: '0000050863',
  QCOM: '0000804328',
  MU: '0000723125',
  ARM: '0001973239',
  ORCL: '0001341439',
  CRM: '0001108524',
  ADBE: '0000796343',
  NFLX: '0001065280',
  PLTR: '0001321655',
  SNOW: '0001640147',
  CRWD: '0001535527',
  NOW: '0001373715',
  UBER: '0001543151',
  ABNB: '0001559720',
  TSM: '0001046179',
  ASML: '0000937966',
  NVO: '0000353278',
  SPOT: '0001639920',
});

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
    url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5EGSPC,%5EDJI,%5EIXIC&region=US&lang=en-US',
  }),
]);

export const ALLOWED_NEWS_FEED_IDS = new Set(ALLOWED_NEWS_FEEDS.map((f) => f.id));
export const ALLOWED_NEWS_FEED_URLS = new Set(ALLOWED_NEWS_FEEDS.map((f) => f.url));

export const VALID_TAB_IDS = new Set([
  'headline',
  'macro_policy',
  'tech_ai',
  'finance',
  'healthcare',
  'energy',
  'consumer_industrial',
]);

const VALID_SECTORS = new Set([
  'macro_policy',
  'tech_ai',
  'finance',
  'healthcare',
  'energy',
  'consumer_industrial',
]);

const VALID_IMPACT_TIERS = new Set([
  'critical',
  'high',
  'notable',
  'routine',
  'noise',
]);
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
    normalizedRoute !== 'curate' &&
    normalizedRoute !== 'earnings' &&
    normalizedRoute !== 'articles' &&
    normalizedRoute !== 'story-summary'
  ) {
    return { route: null, searchParams: parsed.searchParams };
  }

  return { route: normalizedRoute, searchParams: parsed.searchParams };
}

const IPV4_LITERAL_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const NUMERIC_HOST_REGEX = /^(?:\d+|0x[0-9a-f]+)$/i;

function hostnameMatchesSuffix(hostname, suffix) {
  return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

/**
 * SSRF-safe URL validator for publisher article fetching.
 * Requires HTTPS, no embedded credentials, no IP literals or localhost/private domains,
 * and an exact/subdomain match against ALLOWED_ARTICLE_HOST_SUFFIXES.
 */
export function validateArticleFetchUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const hostname = parsed.hostname.replace(/\.$/, '').toLowerCase();
    if (!hostname) {
      return null;
    }
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.localhost') ||
      IPV4_LITERAL_REGEX.test(hostname) ||
      NUMERIC_HOST_REGEX.test(hostname) ||
      hostname.startsWith('[') ||
      hostname.includes(':')
    ) {
      return null;
    }
    const isAllowed = ALLOWED_ARTICLE_HOST_SUFFIXES.some((suffix) =>
      hostnameMatchesSuffix(hostname, suffix)
    );
    if (!isAllowed) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const PRIORITY_1_SUFFIXES = ['federalreserve.gov', 'sec.gov', 'businesswire.com', 'prnewswire.com', 'globenewswire.com'];
const PRIORITY_2_SUFFIXES = ['cnbc.com', 'apnews.com', 'foxbusiness.com'];
const PRIORITY_3_SUFFIXES = ['yahoo.com', 'benzinga.com', 'morningstar.com', 'zacks.com', 'tipranks.com', 'thestreet.com'];
const PRIORITY_5_SUFFIXES = ['marketwatch.com', 'wsj.com', 'barrons.com', 'ft.com', 'bloomberg.com', 'seekingalpha.com'];

/**
 * Ranks publisher hosts so official/non-paywall outlets are fetched before paywalled outlets.
 * Lower number = tried first.
 */
export function getArticleSourcePriority(rawUrl) {
  try {
    const hostname = new URL(String(rawUrl || '')).hostname
      .replace(/\.$/, '')
      .toLowerCase();
    if (PRIORITY_1_SUFFIXES.some((s) => hostnameMatchesSuffix(hostname, s))) return 1;
    if (PRIORITY_2_SUFFIXES.some((s) => hostnameMatchesSuffix(hostname, s))) return 2;
    if (PRIORITY_3_SUFFIXES.some((s) => hostnameMatchesSuffix(hostname, s))) return 3;
    if (PRIORITY_5_SUFFIXES.some((s) => hostnameMatchesSuffix(hostname, s))) return 5;
    return 4;
  } catch {
    return 4;
  }
}

const BOT_OR_CHALLENGE_REGEX =
  /\b(?:datadome|cf-challenge|perimeterx|px-captcha|g-recaptcha|hcaptcha|enable javascript and cookies to continue|verify you are human|access to this page has been denied)\b/i;

const PAYWALL_PHRASE_REGEX =
  /\b(?:subscribe to read|already a subscriber|sign in to read the full article|create a free account to continue|continue reading your article with a|for full access, subscribe)\b/i;

const ARTICLE_BOILERPLATE_REGEX =
  /^(?:sign up|subscribe|read more|watch now|watch live|click here|follow us|get the latest|download the|more from|related:|advertisement|sponsored|cookie|privacy policy|terms of use|all rights reserved|copyright|photo:|image:|courtesy|correction:|editor'?s note)/i;

const ARTICLE_BOILERPLATE_INNER_REGEX =
  /\b(?:newsletter|sign up for|subscribe to|already a subscriber|unlock this article|terms and conditions|privacy notice|cookie preferences|watch the full|stream now)\b/i;

function splitArticleSentencesServer(rawText) {
  const collapsed = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return [];
  const protectedText = collapsed
    .replace(/\b(U\.S\.|U\.K\.|E\.U\.|Inc\.|Corp\.|Co\.|Ltd\.|Mr\.|Mrs\.|Ms\.|Dr\.|vs\.|No\.|Jan\.|Feb\.|Aug\.|Sept\.|Oct\.|Nov\.|Dec\.)/g, (m) =>
      m.replace(/\./g, '__DOT__')
    )
    .replace(/(\d)\.(\d)/g, '$1__DOT__$2');

  return protectedText
    .split(/(?<=[.!?])\s+(?=[A-Z0-9$"'(])/)
    .map((part) => part.replace(/__DOT__/g, '.').trim())
    .filter(
      (s) =>
        s.length >= 28 &&
        s.length <= 380 &&
        !ARTICLE_BOILERPLATE_REGEX.test(s) &&
        !ARTICLE_BOILERPLATE_INNER_REGEX.test(s)
    );
}

function findArticleBodyInJsonLd(node) {
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findArticleBodyInJsonLd(item);
      if (found.length >= 250) return found;
    }
    return '';
  }
  if (typeof node.articleBody === 'string') {
    const cleaned = cleanXmlText(node.articleBody);
    if (cleaned.length >= 250) {
      return cleaned;
    }
  }
  if (Array.isArray(node['@graph'])) {
    const found = findArticleBodyInJsonLd(node['@graph']);
    if (found.length >= 250) return found;
  }
  return '';
}

function extractMetaDescription(html) {
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const isDesc =
      /\bname\s*=\s*(?:"description"|'description')/i.test(tag) ||
      /\bproperty\s*=\s*(?:"og:description"|'og:description')/i.test(tag);
    if (!isDesc) continue;
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const rawContent = contentMatch?.[1] ?? contentMatch?.[2] ?? '';
    const cleaned = cleanXmlText(rawContent);
    if (cleaned.length >= 40) {
      return cleaned;
    }
  }
  return '';
}

/**
 * Pure zero-DOM HTML article body extractor with JSON-LD, semantic <article>/<main> <p>,
 * meta description fallback, and paywall/bot-block detection.
 */
export function extractArticleContentFromHtml(html, options = {}) {
  const status = Number(options.status ?? 200);
  if (status === 401 || status === 403 || status === 429) {
    return {
      extractedText: '',
      extractedSentences: [],
      accessStatus: 'paywalled_fallback',
    };
  }

  const rawHtml = typeof html === 'string' ? html.slice(0, ARTICLE_MAX_HTML_BYTES) : '';
  if (!rawHtml.trim()) {
    return {
      extractedText: '',
      extractedSentences: [],
      accessStatus: 'paywalled_fallback',
    };
  }

  const hasBotBlock = BOT_OR_CHALLENGE_REGEX.test(rawHtml);
  const hasPaywallPhrase = PAYWALL_PHRASE_REGEX.test(rawHtml);

  // Layer 1: JSON-LD articleBody
  let bodyText = '';
  const ldMatches = rawHtml.matchAll(
    /<script\b[^>]*type\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json')[^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const match of ldMatches) {
    const rawJson = (match[1] || '').trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const found = findArticleBodyInJsonLd(parsed);
      if (found.length >= 250) {
        bodyText = found;
        break;
      }
    } catch {
      // Ignore malformed JSON-LD block
    }
  }

  // Layer 2: Semantic <article> / <main> <p> extraction
  if (bodyText.length < 250) {
    const stripped = rawHtml
      .replace(/<(script|style|nav|header|footer|aside|form|figure|figcaption|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    const articleMatch = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(stripped);
    const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(stripped);
    const scopeHtml = articleMatch?.[1] ?? mainMatch?.[1] ?? stripped;

    const paragraphs = [];
    const pMatches = scopeHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi);
    for (const pMatch of pMatches) {
      const cleaned = cleanXmlText(pMatch[1] || '');
      if (
        cleaned.length > 40 &&
        !ARTICLE_BOILERPLATE_REGEX.test(cleaned) &&
        !ARTICLE_BOILERPLATE_INNER_REGEX.test(cleaned)
      ) {
        paragraphs.push(cleaned);
      }
    }
    const joined = paragraphs.join(' ').trim();
    if (joined.length > bodyText.length) {
      bodyText = joined;
    }
  }

  // Layer 3: meta description / og:description fallback
  if (bodyText.length < 200) {
    const metaDesc = extractMetaDescription(rawHtml);
    if (metaDesc.length > bodyText.length) {
      bodyText = metaDesc;
    }
  }

  const allSentences = splitArticleSentencesServer(bodyText);
  const extractedSentences = allSentences.slice(0, 14);
  const cappedText = (
    extractedSentences.length > 0 ? extractedSentences.join(' ') : bodyText
  ).slice(0, 2_400);

  if (
    hasBotBlock ||
    (hasPaywallPhrase && cappedText.length < 350) ||
    cappedText.length < 180
  ) {
    return {
      extractedText: cappedText,
      extractedSentences,
      accessStatus: 'paywalled_fallback',
    };
  }

  const accessStatus =
    cappedText.length >= 450 && extractedSentences.length >= 3
      ? 'full'
      : 'partial';

  return {
    extractedText: cappedText,
    extractedSentences,
    accessStatus,
  };
}

async function readBoundedResponseText(response, maxBytes = ARTICLE_MAX_HTML_BYTES) {
  if (response?.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let total = 0;
    let output = '';
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const remaining = maxBytes - total;
          const slice =
            value.byteLength > remaining ? value.subarray(0, remaining) : value;
          total += slice.byteLength;
          output += decoder.decode(slice, { stream: total < maxBytes });
        }
      }
      output += decoder.decode();
    } finally {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
    return output;
  }

  const fullText = await response.text();
  return fullText.slice(0, maxBytes);
}

async function fetchSingleArticleUrlWithRedirects(
  initialUrl,
  fetchImpl,
  timeoutMs = ARTICLE_FETCH_TIMEOUT_MS
) {
  let currentUrl = validateArticleFetchUrl(initialUrl);
  if (!currentUrl) {
    return {
      extractedText: '',
      extractedSentences: [],
      accessStatus: 'paywalled_fallback',
    };
  }

  for (let hop = 0; hop <= 3; hop += 1) {
    const response = await fetchWithTimeout(
      fetchImpl,
      currentUrl,
      {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': NEWS_BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      },
      timeoutMs
    );

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers?.get?.('location');
      if (!location || hop === 3) {
        return {
          extractedText: '',
          extractedSentences: [],
          accessStatus: 'paywalled_fallback',
        };
      }
      let resolvedNext = '';
      try {
        resolvedNext = new URL(location, currentUrl).toString();
      } catch {
        return {
          extractedText: '',
          extractedSentences: [],
          accessStatus: 'paywalled_fallback',
        };
      }
      const validatedNext = validateArticleFetchUrl(resolvedNext);
      if (!validatedNext) {
        return {
          extractedText: '',
          extractedSentences: [],
          accessStatus: 'paywalled_fallback',
        };
      }
      currentUrl = validatedNext;
      continue;
    }

    if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      !response.ok
    ) {
      return {
        extractedText: '',
        extractedSentences: [],
        accessStatus: 'paywalled_fallback',
      };
    }

    const html = await readBoundedResponseText(response, ARTICLE_MAX_HTML_BYTES);
    return extractArticleContentFromHtml(html, { status: response.status });
  }

  return {
    extractedText: '',
    extractedSentences: [],
    accessStatus: 'paywalled_fallback',
  };
}

/**
 * Fetches and extracts clean main-body article text for a story cluster using
 * non-paywall source priority, SSRF allowlist validation, and 30-min caching.
 */
export async function fetchAndExtractClusterArticle(
  cluster,
  fetchImpl,
  articleExtractCache,
  articleExtractInFlight,
  options = {}
) {
  const ttlMs = Number(options.ttlMs ?? ARTICLE_EXTRACT_TTL_MS);
  const timeoutMs = Number(options.timeoutMs ?? ARTICLE_FETCH_TIMEOUT_MS);
  const maxCacheEntries = Number(options.maxCacheEntries ?? 250);
  const clusterId = String(cluster?.clusterId || cluster?.id || cluster?.storyId || '').trim();
  const sources = Array.isArray(cluster?.sources) ? cluster.sources : [];

  const validSources = sources
    .map((src) => {
      const validatedUrl = validateArticleFetchUrl(src?.url);
      if (!validatedUrl) return null;
      return {
        sourceName: String(src?.sourceName || 'Source'),
        url: validatedUrl,
        priority: getArticleSourcePriority(validatedUrl),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.priority - b.priority);

  let bestPartial = null;

  for (const src of validSources.slice(0, 2)) {
    const now = Date.now();
    const cached = articleExtractCache?.get(src.url);
    let outcome;

    if (cached && now - cached.timestamp < ttlMs) {
      touchBoundedCache(articleExtractCache, src.url);
      outcome = cached.result;
    } else {
      let pending = articleExtractInFlight?.get(src.url);
      if (!pending) {
        pending = fetchSingleArticleUrlWithRedirects(src.url, fetchImpl, timeoutMs)
          .catch(() => ({
            extractedText: '',
            extractedSentences: [],
            accessStatus: 'paywalled_fallback',
          }))
          .finally(() => {
            articleExtractInFlight?.delete(src.url);
          });
        articleExtractInFlight?.set(src.url, pending);
      }
      outcome = await pending;
      if (articleExtractCache) {
        const writeNow = Date.now();
        setBoundedCache(
          articleExtractCache,
          src.url,
          { result: outcome, timestamp: writeNow },
          maxCacheEntries,
          (entry) => writeNow - entry.timestamp >= ttlMs
        );
      }
    }

    if (outcome.accessStatus === 'full') {
      return {
        clusterId,
        extractedText: outcome.extractedText,
        extractedSentences: outcome.extractedSentences,
        sourceUsed: src.sourceName,
        accessStatus: 'full',
      };
    }

    if (
      outcome.accessStatus === 'partial' &&
      (!bestPartial ||
        outcome.extractedText.length > bestPartial.extractedText.length)
    ) {
      bestPartial = {
        clusterId,
        extractedText: outcome.extractedText,
        extractedSentences: outcome.extractedSentences,
        sourceUsed: src.sourceName,
        accessStatus: 'partial',
      };
    }
  }

  if (bestPartial) {
    return bestPartial;
  }

  return {
    clusterId,
    extractedText: '',
    extractedSentences: [],
    sourceUsed: null,
    accessStatus: 'paywalled_fallback',
  };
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
 * Escapes special regular-expression metacharacters in a literal string.
 */
export function escapeRegExpLiteral(value) {
  return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a case-insensitive boundary-aware RegExp for matching ticker symbols
 * including dotted (`BRK.B`) or caret-prefixed (`^VIX`) symbols without throwing.
 */
export function buildSafeTickerMentionRegex(rawTicker) {
  const cleaned = String(rawTicker ?? '').trim();
  if (!cleaned) return null;
  const escaped = escapeRegExpLiteral(cleaned);
  return new RegExp(`(?:^|[^A-Za-z0-9_])${escaped}(?=$|[^A-Za-z0-9_])`, 'i');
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
      return Number.isInteger(code) && code >= 1 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isInteger(code) && code >= 1 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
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

const SERVER_META_FILLER_REGEX =
  /(?:coverage over the (?:last|past) 24 hours|^(?:broad market|macro\s*&\s*policy|tech\s*&\s*ai|finance|healthcare|energy|consumer\s*&\s*ind\.?)\s+coverage\b|^over the (?:last|past) 24 hours,?\s*(?:coverage|market coverage|news)\b|^today'?s\s+(?:news|coverage|market coverage)\s+(?:leans|skews|reflects|centers)\b)/i;

const SERVER_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'over', 'says', 'say',
  'that', 'the', 'their', 'this', 'to', 'up', 'vs', 'with', 'after', 'amid',
  'new', 'more', 'via', 'report', 'reports', 'stock', 'stocks', 'shares',
]);

function tokenizeCanonicalServer(text) {
  const words = String(text || '').split(/[\s\-—–/:,;()'"[\]]+/);
  const tokens = [];
  const seen = new Set();
  for (const w of words) {
    let clean = w.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (clean.length > 4 && clean.endsWith('ies')) clean = `${clean.slice(0, -3)}y`;
    else if (clean.length > 4 && clean.endsWith('ing')) clean = clean.slice(0, -3);
    else if (clean.length > 3 && clean.endsWith('s') && !clean.endsWith('ss')) clean = clean.slice(0, -1);
    if (clean.length < 2 || SERVER_STOPWORDS.has(clean) || seen.has(clean)) continue;
    seen.add(clean);
    tokens.push(clean);
  }
  return tokens;
}

function jaccardServer(a, b) {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

function isNearDuplicateHeadlineServer(sentence, title) {
  const normS = String(sentence || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const normT = String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normS || !normT) return false;
  if (normS === normT) return true;
  if (normS.length >= 12 && normT.includes(normS)) return true;
  if (normT.length >= 12 && normS.includes(normT) && normS.length <= normT.length + 24) return true;

  const sToks = tokenizeCanonicalServer(sentence);
  const tToks = tokenizeCanonicalServer(title);
  if (sToks.length === 0 || tToks.length === 0) return false;
  if (jaccardServer(sToks, tToks) >= 0.72) return true;
  const tSet = new Set(tToks);
  let inside = 0;
  for (const t of sToks) {
    if (tSet.has(t)) inside += 1;
  }
  return inside / sToks.length >= 0.85;
}

function ensureSentencePeriodServer(sentence) {
  const t = String(sentence || '').trim();
  if (!t) return '';
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

const SERVER_SECTOR_LABELS = {
  macro_policy: 'Macro & Policy',
  tech_ai: 'Tech & AI',
  finance: 'Finance',
  healthcare: 'Healthcare',
  energy: 'Energy',
  consumer_industrial: 'Consumer & Ind.',
};

const SERVER_ANCHOR_PATTERNS = [
  /\$\d+(?:\.\d+)?(?:\s*(?:billion|million|trillion|bn|mn))?/i,
  /\b\d+(?:\.\d+)?\s*(?:bps|basis points?)\b/i,
  /\b\d+(?:\.\d+)?%/,
  /\bQ[1-4]\s+(?:revenue|eps|earnings|profit|guidance|outlook)\b/i,
  /\b(?:rate cuts?|rate hikes?|tariffs?|fda approval|buyback|acquisition|merger|guidance)\b/i,
];

function extractAnchorPhraseServer(text) {
  for (const pat of SERVER_ANCHOR_PATTERNS) {
    const m = pat.exec(String(text || ''));
    if (m?.[0]) return m[0].trim();
  }
  return null;
}

function buildDeterministicMarketImpactServer({
  title,
  rssSummary,
  extractedText,
  catalyst,
  sectors,
  relatedTickers,
}) {
  const sectorLabel = SERVER_SECTOR_LABELS[sectors?.[0]] || 'Macro & Policy';
  const tickersText =
    Array.isArray(relatedTickers) && relatedTickers.length > 0
      ? relatedTickers.slice(0, 3).join(', ')
      : '';
  const anchor = extractAnchorPhraseServer(
    `${extractedText || ''} ${rssSummary || ''} ${title || ''}`
  );
  const anchorClause = anchor ? ` around ${anchor}` : '';

  switch (catalyst) {
    case 'central_bank':
      return `Policy-rate expectations${anchorClause} drive 2Y/10Y Treasury yield repricing, USD direction, and valuation sensitivity across duration-heavy equities.`;
    case 'macro_release':
      return `Macro data${anchorClause} resets Fed easing odds, shifting Treasury yields, cyclical breadth, and index-level risk appetite.`;
    case 'geopolitics':
      return `Cross-border policy developments${anchorClause} alter tariff cost pass-through, global supply-chain margins, and commodity risk premia.`;
    case 'earnings':
    case 'guidance':
      return tickersText
        ? `Direct earnings revision and margin read-through${anchorClause} for ${tickersText} and ${sectorLabel} peers.`
        : `Quarterly results and guidance${anchorClause} reset forward margin and valuation expectations across ${sectorLabel}.`;
    case 'deal_ma':
    case 'product_launch':
      return tickersText
        ? `Capex deployment and competitive positioning shift${anchorClause} for ${tickersText}, with supply-chain read-through across ${sectorLabel}.`
        : `Strategic investment and capacity expansion${anchorClause} reshape competitive share across ${sectorLabel}.`;
    case 'regulatory':
      return tickersText
        ? `Regulatory decision${anchorClause} alters revenue visibility and compliance risk premia for ${tickersText} and ${sectorLabel} peers.`
        : `Regulatory policy shift${anchorClause} alters compliance costs and growth visibility across ${sectorLabel}.`;
    case 'analyst_action':
      return tickersText
        ? `Consensus estimate and multiple sensitivity${anchorClause} for ${tickersText} within ${sectorLabel}.`
        : `Street rating revisions influence near-term positioning across ${sectorLabel}.`;
    default:
      return tickersText
        ? `${sectorLabel} positioning and peer valuation read-through${anchorClause} centered on ${tickersText}.`
        : `Cross-asset positioning and sector rotation${anchorClause} across ${sectorLabel} benchmarks.`;
  }
}

/**
 * Deterministic server-side 3-5 sentence extractive story summary + concrete Market Impact
 * used when no LLM is configured or when LLM falls back.
 */
export function buildDeterministicStorySummaryServer({
  title,
  catalyst = 'sector_trend',
  sectors = ['macro_policy'],
  relatedTickers = [],
  extractedText = '',
  extractedSentences = [],
  rssSummary = '',
  clusterTitles = [],
}) {
  const pool =
    Array.isArray(extractedSentences) && extractedSentences.length > 0
      ? extractedSentences
      : splitArticleSentencesServer(extractedText);

  const cleanPool = pool
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(
      (s) =>
        s.length >= 28 &&
        !isNearDuplicateHeadlineServer(s, title) &&
        !SERVER_META_FILLER_REGEX.test(s)
    );

  const cleanRss = splitArticleSentencesServer(rssSummary)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(
      (s) =>
        s.length >= 28 &&
        !isNearDuplicateHeadlineServer(s, title) &&
        !SERVER_META_FILLER_REGEX.test(s)
    );

  const candidates = cleanPool.length > 0 ? cleanPool : cleanRss;

  const tickerMentionRegexes = Array.isArray(relatedTickers)
    ? relatedTickers.map((t) => buildSafeTickerMentionRegex(t)).filter(Boolean)
    : [];

  const scored = candidates.map((sentence, idx) => {
    let score = idx === 0 ? 18 : idx === 1 ? 14 : idx === 2 ? 10 : idx === 3 ? 6 : 0;
    const quants =
      sentence.match(/\b\d+(?:\.\d+)?%|\$\d+(?:\.\d+)?(?:\s*(?:billion|million|trillion|bn|mn))?|\b\d+(?:\.\d+)?\s*(?:bps|basis points?)\b/gi)
        ?.length ?? 0;
    score += Math.min(18, quants * 6);
    const verbs =
      sentence.match(/\b(?:announced|reported|cut|raised|approved|forecast|fell|surged|warned|beat|missed|agreed|acquired|launched|expanded|maintained|held|expects|guidance|revenue|profit|margin|yields?)\b/gi)
        ?.length ?? 0;
    score += Math.min(12, verbs * 4);
    for (const rx of tickerMentionRegexes) {
      if (rx.test(sentence)) {
        score += 5;
      }
    }
    return { sentence: ensureSentencePeriodServer(sentence), tokens: tokenizeCanonicalServer(sentence), idx, score };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const chosen = [];
  for (const c of scored) {
    if (chosen.length >= 5) break;
    if (!chosen.some((prev) => jaccardServer(c.tokens, prev.tokens) > 0.6)) {
      chosen.push(c);
    }
  }
  chosen.sort((a, b) => a.idx - b.idx);
  const sentences = chosen.map((c) => c.sentence);

  if (sentences.length < 3 && cleanRss.length > 0 && cleanPool.length > 0) {
    for (const s of cleanRss) {
      if (sentences.length >= 3) break;
      const toks = tokenizeCanonicalServer(s);
      if (!sentences.some((p) => jaccardServer(toks, tokenizeCanonicalServer(p)) > 0.55)) {
        sentences.push(ensureSentencePeriodServer(s));
      }
    }
  }

  if (sentences.length < 3 && Array.isArray(clusterTitles)) {
    for (const ct of clusterTitles) {
      if (sentences.length >= 3) break;
      const trimmed = String(ct || '').trim();
      if (
        trimmed.length > 15 &&
        trimmed !== title &&
        !isNearDuplicateHeadlineServer(trimmed, title)
      ) {
        const line = ensureSentencePeriodServer(
          `Related coverage also highlights ${trimmed.charAt(0).toLowerCase()}${trimmed.slice(1)}`
        );
        if (!sentences.some((p) => jaccardServer(tokenizeCanonicalServer(line), tokenizeCanonicalServer(p)) > 0.6)) {
          sentences.push(line);
        }
      }
    }
  }

  if (sentences.length < 3) {
    const tickersText =
      Array.isArray(relatedTickers) && relatedTickers.length > 0
        ? relatedTickers.slice(0, 4).join(', ')
        : '';
    const anchor = extractAnchorPhraseServer(`${extractedText} ${rssSummary} ${title}`);
    if (tickersText && anchor) {
      sentences.push(`Key developments center on ${tickersText} with market focus on ${anchor}.`);
    } else if (tickersText) {
      sentences.push(`Market participants are assessing near-term fundamentals and positioning implications for ${tickersText}.`);
    } else if (anchor) {
      sentences.push(`Investors are weighing the ${anchor} catalyst against broader rate and sector positioning.`);
    }
  }

  if (sentences.length < 3) {
    const sectorLabel = SERVER_SECTOR_LABELS[sectors?.[0]] || 'Macro & Policy';
    sentences.push(
      `Only a limited preview was accessible from the source outlet; ${sectorLabel.toLowerCase()} positioning and peer read-through remain the primary focus.`
    );
  }

  const articleSummary = sentences.slice(0, 5).join(' ');
  const whyItMatters = buildDeterministicMarketImpactServer({
    title,
    rssSummary,
    extractedText,
    catalyst,
    sectors,
    relatedTickers,
  });

  return { articleSummary, whyItMatters };
}

function buildCurationPrompt(payload) {
  if (payload.mode === 'story') {
    const storyInput = {
      title: String(payload.title || '').slice(0, 220),
      primarySource: String(payload.primarySource || ''),
      catalyst: String(payload.catalyst || 'sector_trend'),
      sectors: Array.isArray(payload.sectors) ? payload.sectors : [],
      relatedTickers: Array.isArray(payload.relatedTickers) ? payload.relatedTickers : [],
      accessStatus: String(payload.accessStatus || 'paywalled_fallback'),
      extractedText: String(payload.extractedText || '').slice(0, 2_400),
      rssSummary: String(payload.rssSummary || '').slice(0, 400),
      clusterTitles: Array.isArray(payload.clusterTitles)
        ? payload.clusterTitles.slice(0, 5)
        : [],
    };
    return {
      systemPrompt:
        'You are a senior financial news editor summarizing an article so an investor gets every key fact without clicking out. Respond ONLY with valid JSON.',
      userPrompt: [
        'Summarize the following story into a cohesive 3-5 sentence Article Summary and a concrete 1-2 sentence Market Impact takeaway.',
        'Return exact JSON shape:',
        '{"articleSummary":"3-5 concrete prose sentences...","whyItMatters":"1-2 sentence concrete Market Impact..."}',
        'Strict Rules:',
        '- articleSummary: 3 to 5 crisp prose sentences (300-850 chars) covering what the full article actually reports (key facts, figures, rationale, decisions, outlook). NEVER repeat the headline verbatim as sentence 1.',
        '- Do NOT invent facts not supported by extractedText, rssSummary, or clusterTitles. If accessStatus is "paywalled_fallback", synthesize concisely from available multi-outlet headlines/descriptions without hallucinating details.',
        '- whyItMatters: concrete transmission channel (rates, margins, valuation, sector/peer read-through). NEVER use generic outlet-count filler like "reported by a primary financial outlet" or "corroborated across N outlets".',
        `Story Input: ${JSON.stringify(storyInput)}`,
      ].join('\n'),
    };
  }

  const maxCandidates = payload.mode === 'ticker' ? 12 : 36;
  const candidates = (payload.candidates || [])
    .slice(0, maxCandidates)
    .map((item) => ({
      clusterId: String(item.clusterId || item.id || ''),
      title: String(item.title || '').slice(0, 180),
      summary: String(item.summary || '').slice(0, 180),
      ...(typeof item.extractedExcerpt === 'string' && item.extractedExcerpt.trim()
        ? { extractedExcerpt: item.extractedExcerpt.trim().slice(0, 1_100) }
        : {}),
      primarySource: String(item.primarySource || ''),
      sourceCount: Number(item.sourceCount || 1),
      catalyst: String(item.catalyst || 'sector_trend'),
      sectors: Array.isArray(item.sectors) ? item.sectors : [],
      relatedTickers: Array.isArray(item.relatedTickers) ? item.relatedTickers : [],
      ...(payload.mode === 'market'
        ? {
            isWithin24h:
              typeof item.isWithin24h === 'boolean' ? item.isWithin24h : true,
          }
        : {}),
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

  const activeTabs24h =
    Array.isArray(payload.activeTabs24h) && payload.activeTabs24h.length > 0
      ? payload.activeTabs24h.filter((t) => VALID_TAB_IDS.has(t))
      : Array.from(
          new Set([
            ...(candidates.some((c) => c.isWithin24h) ? ['headline'] : []),
            ...candidates
              .filter((c) => c.isWithin24h)
              .flatMap((c) => c.sectors.filter((s) => VALID_SECTORS.has(s))),
          ])
        );

  return {
    systemPrompt:
      'You are an institutional macro & equity news editor. Respond ONLY with valid JSON.',
    userPrompt: [
      'Curate the following market news story clusters and synthesize high-signal per-category daily briefs strictly for activeTabs24h.',
      'Return exact JSON shape:',
      '{"briefs":{"headline":{"overallTone":"Risk-On|Cautious|Risk-Off|Mixed","keyPoints":["Concrete cross-story fact #1 with actors/numbers...","Concrete cross-story fact #2..."],"marketImpact":"1-2 sentence net impact on rates, sectors, or key tickers."},"tech_ai":{"overallTone":"Risk-On|Cautious|Risk-Off|Mixed","keyPoints":["...","..."],"marketImpact":"..."}},"stories":[{"clusterId":"...","impactTier":"critical|high|notable|routine|noise","whyItMatters":"1-2 sentence concrete Market Impact...","articleSummary":"3-5 sentence full-article prose summary (REQUIRED when extractedExcerpt is present)","tone":"bullish|bearish|mixed|neutral","promoteToMarketWindow":false,"sectors":["macro_policy|tech_ai|finance|healthcare|energy|consumer_industrial"],"relatedTickers":["NVDA"]}]}',
      'Brief Synthesis Rules (High-Signal, Zero Meta-Filler):',
      `- Generate a briefs[tabId] entry ONLY for tabs listed in activeTabs24h: ${JSON.stringify(activeTabs24h)}. Omit tabs not in activeTabs24h.`,
      '- Ground each category brief STRICTLY in candidates with isWithin24h=true matching that category ("headline" synthesizes across all 24h market stories; each sector tab synthesizes only 24h stories tagged with that sector).',
      '- keyPoints: 2-3 (max 4) crisp factual bullets (<=240 chars each) citing specific developments, decisions, actors, and numbers. Synthesize across stories; NEVER copy headlines verbatim.',
      '- marketImpact: 1-2 crisp sentences (<=300 chars) explaining net impact on rates, yields, sectors, or bellwether stocks.',
      '- NEVER start any keyPoints item or marketImpact with meta-filler such as "Macro & Policy coverage over the last 24 hours skews bullish across 4 catalysts...", "Broad market coverage over the last 24 hours...", or "Today\'s news leans...". Lead immediately with concrete facts.',
      'Story Rules:',
      '- For EVERY candidate that includes extractedExcerpt, generate articleSummary: 3-5 crisp prose sentences (320-850 chars) covering what the full article reports (facts, numbers, decisions, context) so the reader does not need to open the link; NEVER repeat the headline verbatim as sentence 1.',
      '- For whyItMatters (displayed as Market Impact, <=300 chars): state the concrete market/sector/ticker transmission channel (rates, margins, valuation, peers), NEVER outlet-count boilerplate.',
      'Impact Tier Rubric (anti-inflation strictness):',
      '- critical (0-3 items max; use 0 on quiet news days): Only systemic regime shocks (Fed/central bank policy shifts, major CPI/PCE/Jobs/GDP surprises, mega-cap earnings/guidance shocks, $5B+ M&A, major tariffs/antitrust/FDA breakthroughs).',
      '- high (max ~30% of batch): Major company or sector catalysts (confirmed earnings/guidance, M&A/partnerships, regulatory rulings, multi-outlet corroborated moves).',
      '- notable: Valid secondary catalysts, single-outlet sector trends, notable analyst upgrades/downgrades.',
      '- routine: Minor corporate updates, recaps, routine operational PR.',
      '- noise: Clickbait listicles ("X Stocks to Buy"), speculative opinion fluff.',
      'Rules: only set promoteToMarketWindow=true for systemic industry/market movers; stay faithful to candidate clusterIds.',
      `Candidates: ${JSON.stringify(candidates)}`,
    ].join('\n'),
  };
}

function convertLegacySummaryToBriefFields(rawSummary) {
  const sentences = splitArticleSentencesServer(rawSummary)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !SERVER_META_FILLER_REGEX.test(s));

  if (sentences.length === 0) {
    const clean = String(rawSummary || '').trim();
    if (!clean || SERVER_META_FILLER_REGEX.test(clean)) {
      return null;
    }
    return {
      keyPoints: [clean.slice(0, 260)],
      marketImpact: clean.slice(0, 320),
    };
  }

  if (sentences.length === 1) {
    return {
      keyPoints: [sentences[0].slice(0, 260)],
      marketImpact: sentences[0].slice(0, 320),
    };
  }

  return {
    keyPoints: sentences.slice(0, -1).slice(0, 3).map((s) => s.slice(0, 260)),
    marketImpact: sentences[sentences.length - 1].slice(0, 320),
  };
}

function normalizeLlmJsonOutput(rawParsed, payload, provider, model) {
  if (!rawParsed || typeof rawParsed !== 'object') {
    throw new Error('LLM returned non-object JSON payload');
  }

  if (payload.mode === 'story') {
    const articleSummary =
      typeof rawParsed.articleSummary === 'string'
        ? rawParsed.articleSummary.trim().slice(0, 950)
        : '';
    const whyItMatters =
      typeof rawParsed.whyItMatters === 'string'
        ? rawParsed.whyItMatters.trim().slice(0, 320)
        : '';
    if (!articleSummary) {
      throw new Error('LLM story summary missing articleSummary');
    }
    return {
      provider,
      model,
      articleSummary,
      whyItMatters:
        whyItMatters ||
        buildDeterministicMarketImpactServer({
          title: payload.title,
          rssSummary: payload.rssSummary,
          extractedText: payload.extractedText,
          catalyst: payload.catalyst,
          sectors: payload.sectors,
          relatedTickers: payload.relatedTickers,
        }),
    };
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

  const briefs = {};
  if (rawParsed.briefs && typeof rawParsed.briefs === 'object') {
    for (const [tabId, rawBrief] of Object.entries(rawParsed.briefs)) {
      if (!VALID_TAB_IDS.has(tabId) || !rawBrief || typeof rawBrief !== 'object') {
        continue;
      }
      const overallTone = VALID_OVERALL_TONES.has(rawBrief.overallTone)
        ? rawBrief.overallTone
        : 'Mixed';

      const rawKeyPoints = Array.isArray(rawBrief.keyPoints)
        ? rawBrief.keyPoints
            .map((p) => (typeof p === 'string' ? p.trim().slice(0, 260) : ''))
            .filter((p) => p.length > 0 && !SERVER_META_FILLER_REGEX.test(p))
            .slice(0, 4)
        : [];
      const rawMarketImpact =
        typeof rawBrief.marketImpact === 'string' &&
        !SERVER_META_FILLER_REGEX.test(rawBrief.marketImpact)
          ? rawBrief.marketImpact.trim().slice(0, 320)
          : '';

      if (rawKeyPoints.length > 0 && rawMarketImpact) {
        briefs[tabId] = {
          overallTone,
          keyPoints: rawKeyPoints,
          marketImpact: rawMarketImpact,
        };
        continue;
      }

      // Graceful legacy compatibility when model returns { overallTone, summary }
      if (typeof rawBrief.summary === 'string' && rawBrief.summary.trim()) {
        const converted = convertLegacySummaryToBriefFields(rawBrief.summary);
        if (converted) {
          briefs[tabId] = {
            overallTone,
            keyPoints: converted.keyPoints,
            marketImpact: converted.marketImpact,
          };
        }
      }
    }
  }

  // Graceful legacy compatibility when a model returns { brief: { overallTone, bullets } }
  if (
    Object.keys(briefs).length === 0 &&
    rawParsed.brief &&
    typeof rawParsed.brief === 'object'
  ) {
    const legacyTone = VALID_OVERALL_TONES.has(rawParsed.brief.overallTone)
      ? rawParsed.brief.overallTone
      : 'Mixed';
    const legacyBullets = Array.isArray(rawParsed.brief.bullets)
      ? rawParsed.brief.bullets
          .map((b) => (typeof b === 'string' ? b.trim().slice(0, 260) : ''))
          .filter((b) => b.length > 0 && !SERVER_META_FILLER_REGEX.test(b))
          .slice(0, 4)
      : [];
    if (legacyBullets.length > 0) {
      briefs.headline = {
        overallTone: legacyTone,
        keyPoints: legacyBullets,
        marketImpact: legacyBullets[legacyBullets.length - 1].slice(0, 320),
      };
    }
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
      typeof item.whyItMatters === 'string' ? item.whyItMatters.trim().slice(0, 320) : '';
    if (!whyItMatters) continue;

    const rawTier = String(item.impactTier || '').trim().toLowerCase();
    const impactTier = VALID_IMPACT_TIERS.has(rawTier)
      ? rawTier
      : rawTier === 'medium'
      ? 'notable'
      : rawTier === 'low'
      ? 'routine'
      : 'notable';
    const tone = VALID_TONES.has(item.tone) ? item.tone : 'neutral';

    const entry = {
      clusterId,
      impactTier,
      whyItMatters,
      tone,
      promoteToMarketWindow: Boolean(item.promoteToMarketWindow),
    };

    if (typeof item.articleSummary === 'string' && item.articleSummary.trim()) {
      entry.articleSummary = item.articleSummary.trim().slice(0, 950);
    }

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
    briefs,
    stories,
  };
}

/**
 * Invokes Gemini or an OpenAI-compatible endpoint for single-story summarization.
 */
export async function invokeStorySummaryLlm(
  payload,
  llmConfig,
  fetchImpl = globalThis.fetch
) {
  return invokeLlmCuration({ ...payload, mode: 'story' }, llmConfig, fetchImpl);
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
      .map((c) => {
        const id = String(c.clusterId || c.id || '').trim();
        const hasExcerpt =
          typeof c.extractedExcerpt === 'string' && c.extractedExcerpt.trim()
            ? ':ex'
            : '';
        return id ? `${id}${hasExcerpt}` : '';
      })
      .filter(Boolean)
      .sort()
      .join(',');
    const scope = payload.mode === 'ticker' ? `ticker:${payload.ticker}` : 'market';
    const activeTabsPart =
      payload.mode === 'market' && Array.isArray(payload.activeTabs24h)
        ? [...payload.activeTabs24h].sort().join(',')
        : '';
    return `${scope}|${provider}|${model}|${activeTabsPart}|${clusterIds}`;
  }

  export function buildStorySummaryCacheKey(storyId, sourceUsed, accessStatus, llmConfig) {
    const modePart = llmConfig
      ? `${llmConfig.provider}:${llmConfig.model}`
      : 'deterministic';
    return `${storyId}|${sourceUsed || 'none'}|${accessStatus}|${modePart}`;
  }

const SEC_YMD_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const SEC_SAFE_DOC_REGEX = /^[A-Za-z0-9._-]+$/;
const SEC_PRIMARY_FORMS = new Set(['10-Q', '10-K']);
const SEC_ADR_FORMS = new Set(['20-F', '40-F', '6-K']);
const SEC_MS_PER_DAY = 86_400_000;

function parseSecYmdMs(ymd) {
  if (typeof ymd !== 'string') return null;
  const match = SEC_YMD_REGEX.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

function formatSecUtcMsToYmd(utcMs) {
  const d = new Date(utcMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function projectNextQuarterlyEarningsDateYmd(
  anchorYmd,
  nowSec = Math.floor(Date.now() / 1000)
) {
  const anchorMs = parseSecYmdMs(anchorYmd);
  if (anchorMs === null) {
    return null;
  }
  const nowDate = new Date(nowSec * 1000);
  const todayMs = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate()
  );

  for (let quarter = 1; quarter <= 5; quarter += 1) {
    let candidateMs = anchorMs + quarter * 91 * SEC_MS_PER_DAY;
    const utcDay = new Date(candidateMs).getUTCDay();
    if (utcDay === 6) {
      candidateMs += 3 * SEC_MS_PER_DAY;
    } else if (utcDay === 0) {
      candidateMs += 2 * SEC_MS_PER_DAY;
    }
    if (candidateMs >= todayMs) {
      return formatSecUtcMsToYmd(candidateMs);
    }
  }
  return null;
}

export function padSecCik10(rawCik) {
  const digits = String(rawCik ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return digits.padStart(10, '0');
}

function buildSecArchivesDocumentUrl(cik10, accessionNumber, primaryDocument) {
  const cikNum = Number(cik10);
  if (!Number.isFinite(cikNum) || cikNum <= 0) {
    return null;
  }
  const rawAccession = String(accessionNumber || '').trim();
  const accessionNoHyphens = rawAccession.replace(/-/g, '');
  if (!/^\d+$/.test(accessionNoHyphens)) {
    return null;
  }
  const trimmedDoc = String(primaryDocument || '').trim();
  const safeDoc =
    trimmedDoc &&
    !trimmedDoc.includes('..') &&
    SEC_SAFE_DOC_REGEX.test(trimmedDoc)
      ? trimmedDoc
      : `${rawAccession}-index.htm`;
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accessionNoHyphens}/${safeDoc}`;
}

/**
 * Extracts the latest 10-Q / 10-K (with 20-F / 40-F / 6-K ADR fallback) and projects
 * the next quarterly earnings date from 8-K Item 2.02 or latest periodic filing cadence.
 */
export function extractLatestSecEarningsFromSubmissions(
  submissionsJson,
  cik10,
  nowSec = Math.floor(Date.now() / 1000)
) {
  const secSearchUrl = cik10
    ? `https://www.sec.gov/edgar/browse/?CIK=${cik10}`
    : SEC_EDGAR_SEARCH_URL;

  const recent = submissionsJson?.filings?.recent;
  if (!recent || typeof recent !== 'object') {
    return {
      latestFiling: null,
      secSearchUrl,
      nextEarningsDate: null,
    };
  }

  const forms = Array.isArray(recent.form) ? recent.form : [];
  const filingDates = Array.isArray(recent.filingDate) ? recent.filingDate : [];
  const reportDates = Array.isArray(recent.reportDate) ? recent.reportDate : [];
  const accessionNumbers = Array.isArray(recent.accessionNumber)
    ? recent.accessionNumber
    : [];
  const primaryDocuments = Array.isArray(recent.primaryDocument)
    ? recent.primaryDocument
    : [];
  const itemsList = Array.isArray(recent.items) ? recent.items : [];

  let latestPrimaryFiling = null;
  let latestAdrFiling = null;
  let latest8k202Date = null;

  for (let i = 0; i < forms.length; i += 1) {
    const form = String(forms[i] || '').trim().toUpperCase();
    const filingDate = String(filingDates[i] || '').trim();
    if (!SEC_YMD_REGEX.test(filingDate)) {
      continue;
    }

    if (form === '8-K') {
      const itemVal = itemsList[i];
      const hasItem202 = Array.isArray(itemVal)
        ? itemVal.some((entry) => String(entry).trim() === '2.02')
        : typeof itemVal === 'string' &&
          /(?:^|[\s,])2\.02(?:$|[\s,])/.test(itemVal);
      if (hasItem202 && (!latest8k202Date || filingDate > latest8k202Date)) {
        latest8k202Date = filingDate;
      }
      continue;
    }

    const isPrimary = SEC_PRIMARY_FORMS.has(form);
    const isAdr = !isPrimary && SEC_ADR_FORMS.has(form);
    if (!isPrimary && !isAdr) {
      continue;
    }

    const url = buildSecArchivesDocumentUrl(
      cik10,
      accessionNumbers[i],
      primaryDocuments[i]
    );
    if (!url) {
      continue;
    }

    const rawReportDate = String(reportDates[i] || '').trim();
    const reportDate = SEC_YMD_REGEX.test(rawReportDate) ? rawReportDate : null;
    const candidate = {
      form,
      filingDate,
      reportDate,
      url,
    };

    if (isPrimary) {
      if (
        !latestPrimaryFiling ||
        candidate.filingDate > latestPrimaryFiling.filingDate
      ) {
        latestPrimaryFiling = candidate;
      }
    } else if (
      !latestAdrFiling ||
      candidate.filingDate > latestAdrFiling.filingDate
    ) {
      latestAdrFiling = candidate;
    }
  }

  const latestFiling = latestPrimaryFiling ?? latestAdrFiling;
  const cadenceAnchorYmd =
    latest8k202Date &&
    (!latestFiling || latest8k202Date > latestFiling.filingDate)
      ? latest8k202Date
      : latestFiling?.filingDate ?? null;

  const nextEarningsDate = cadenceAnchorYmd
    ? projectNextQuarterlyEarningsDateYmd(cadenceAnchorYmd, nowSec)
    : null;

  return {
    latestFiling,
    secSearchUrl,
    nextEarningsDate,
  };
}
