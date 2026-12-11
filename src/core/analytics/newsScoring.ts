import { TickerSymbolSchema, type TickerSymbol } from '../schemas/market';
import {
  CategoryNewsBriefSchema,
  MarketNewsBriefsByTabSchema,
  NEWS_TAB_CATALOG,
  NewsStorySchema,
  type BatchArticleExtractItem,
  type CategoryNewsBrief,
  type LlmMarketCurationResponse,
  type MarketNewsBriefsByTab,
  type NewsBriefTone,
  type NewsCatalystType,
  type NewsClusterSource,
  type NewsImpactTier,
  type NewsPlacementScope,
  type NewsSector,
  type NewsStory,
  type NewsTabId,
  type NewsTone,
  type RawNewsArticle,
} from '../schemas/news';

export const DEFAULT_CLUSTER_HORIZON_SEC = 6 * 3600; // 21,600s (6 hours)
export const DEFAULT_BRIEF_LOOKBACK_SEC = 24 * 3600; // 86,400s (strict 24h daily brief)
export const DEFAULT_FEED_MAX_AGE_SEC = 48 * 3600; // 172,800s (48h Market News feed cap)
export const MAX_LLM_CURATION_CANDIDATES = 36;
export const MAX_PREFETCH_ARTICLES = 6;
export const MAX_EXTRACTED_EXCERPT_CHARS = 1_100;

const NOISE_HEADLINE_PATTERNS: readonly RegExp[] = [
  /\b\d+\s+(?:stocks?|etfs?|dividend stocks?)\s+to\s+(?:buy|sell|avoid|own|watch)\b/i,
  /\bif you invested \$/i,
  /\bmillionaire[- ]maker\b/i,
  /\bbetter buy\b/i,
  /\bmotley fool\b/i,
  /\bprediction:\b/i,
  /\bshould you buy\b/i,
  /\bhere(?:'s| is) why .{0,40} (?:soared|plunged|dropped|jumped) today\b/i,
  /\bwhere will .{1,30} stock be in \d+ years\b/i,
];

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'over', 'says', 'say',
  'that', 'the', 'their', 'this', 'to', 'up', 'vs', 'with', 'after', 'amid',
  'new', 'more', 'amidst', 'via', 'report', 'reports', 'stock', 'stocks', 'shares',
]);

/**
 * Curated Bellwether Company Name / Alias -> Ticker mapping (~60 major market movers).
 */
const COMPANY_TO_TICKER_RULES: ReadonlyArray<{ pattern: RegExp; ticker: string }> = [
  { pattern: /\bnvidia\b/i, ticker: 'NVDA' },
  { pattern: /\b(?:alphabet|google(?:\s+cloud)?)\b/i, ticker: 'GOOG' },
  { pattern: /\bapple\b/i, ticker: 'AAPL' },
  { pattern: /\bmicrosoft\b/i, ticker: 'MSFT' },
  { pattern: /\bamazon(?:\s+web\s+services|\s+aws)?\b/i, ticker: 'AMZN' },
  { pattern: /\bmeta\s+platforms\b|\bfacebook\b|\binstagram\b/i, ticker: 'META' },
  { pattern: /\btesla\b/i, ticker: 'TSLA' },
  { pattern: /\b(?:tsmc|taiwan\s+semiconductor)\b/i, ticker: 'TSM' },
  { pattern: /\bbroadcom\b/i, ticker: 'AVGO' },
  { pattern: /\bamd\b|\badvanced\s+micro\s+devices\b/i, ticker: 'AMD' },
  { pattern: /\bintel\b/i, ticker: 'INTC' },
  { pattern: /\bqualcomm\b/i, ticker: 'QCOM' },
  { pattern: /\bmicron\b/i, ticker: 'MU' },
  { pattern: /\basml\b/i, ticker: 'ASML' },
  { pattern: /\barm\s+holdings\b/i, ticker: 'ARM' },
  { pattern: /\boracle\b/i, ticker: 'ORCL' },
  { pattern: /\bsalesforce\b/i, ticker: 'CRM' },
  { pattern: /\badobe\b/i, ticker: 'ADBE' },
  { pattern: /\bnetflix\b/i, ticker: 'NFLX' },
  { pattern: /\bpalantir\b/i, ticker: 'PLTR' },
  { pattern: /\bsnowflake\b/i, ticker: 'SNOW' },
  { pattern: /\bcrowdstrike\b/i, ticker: 'CRWD' },
  { pattern: /\bservicenow\b/i, ticker: 'NOW' },
  { pattern: /\buber\b/i, ticker: 'UBER' },
  { pattern: /\bairbnb\b/i, ticker: 'ABNB' },
  { pattern: /\bspotify\b/i, ticker: 'SPOT' },
  { pattern: /\bberkshire\s+hathaway\b/i, ticker: 'BRK.B' },
  { pattern: /\bjpmorgan\b|\bjp\s+morgan\b|\bchase\b/i, ticker: 'JPM' },
  { pattern: /\bgoldman\s+sachs\b/i, ticker: 'GS' },
  { pattern: /\bmorgan\s+stanley\b/i, ticker: 'MS' },
  { pattern: /\bbank\s+of\s+america\b/i, ticker: 'BAC' },
  { pattern: /\bcitigroup\b/i, ticker: 'C' },
  { pattern: /\bwells\s+fargo\b/i, ticker: 'WFC' },
  { pattern: /\bblackrock\b/i, ticker: 'BLK' },
  { pattern: /\bvisa\b/i, ticker: 'V' },
  { pattern: /\bmastercard\b/i, ticker: 'MA' },
  { pattern: /\bpaypal\b/i, ticker: 'PYPL' },
  { pattern: /\bcoinbase\b/i, ticker: 'COIN' },
  { pattern: /\beli\s+lilly\b/i, ticker: 'LLY' },
  { pattern: /\bnovo\s+nordisk\b/i, ticker: 'NVO' },
  { pattern: /\bunitedhealth\b/i, ticker: 'UNH' },
  { pattern: /\bpfizer\b/i, ticker: 'PFE' },
  { pattern: /\bjohnson\s*&\s*johnson\b/i, ticker: 'JNJ' },
  { pattern: /\bmerck\b/i, ticker: 'MRK' },
  { pattern: /\babbvie\b/i, ticker: 'ABBV' },
  { pattern: /\bamgen\b/i, ticker: 'AMGN' },
  { pattern: /\bmoderna\b/i, ticker: 'MRNA' },
  { pattern: /\bexxon\s*mobil\b|\bexxon\b/i, ticker: 'XOM' },
  { pattern: /\bchevron\b/i, ticker: 'CVX' },
  { pattern: /\bconocophillips\b/i, ticker: 'COP' },
  { pattern: /\bschlumberger\b|\bslb\b/i, ticker: 'SLB' },
  { pattern: /\bnextera\s+energy\b/i, ticker: 'NEE' },
  { pattern: /\bwalmart\b/i, ticker: 'WMT' },
  { pattern: /\bcostco\b/i, ticker: 'COST' },
  { pattern: /\btarget\b/i, ticker: 'TGT' },
  { pattern: /\bhome\s+depot\b/i, ticker: 'HD' },
  { pattern: /\bstarbucks\b/i, ticker: 'SBUX' },
  { pattern: /\bmcdonald'?s\b/i, ticker: 'MCD' },
  { pattern: /\bnike\b/i, ticker: 'NKE' },
  { pattern: /\bdisney\b/i, ticker: 'DIS' },
  { pattern: /\bboeing\b/i, ticker: 'BA' },
  { pattern: /\blockheed\s+martin\b/i, ticker: 'LMT' },
  { pattern: /\bcaterpillar\b/i, ticker: 'CAT' },
  { pattern: /\bford\b/i, ticker: 'F' },
  { pattern: /\bgeneral\s+motors\b/i, ticker: 'GM' },
  { pattern: /\bfedex\b/i, ticker: 'FDX' },
  { pattern: /\bups\b/i, ticker: 'UPS' },
];

export const BELLWETHER_TICKERS: ReadonlySet<string> = new Set(
  COMPANY_TO_TICKER_RULES.map((rule) => rule.ticker)
);

const TICKER_PRIMARY_SECTOR: Record<string, NewsSector> = {
  NVDA: 'tech_ai', GOOG: 'tech_ai', GOOGL: 'tech_ai', AAPL: 'tech_ai',
  MSFT: 'tech_ai', AMZN: 'tech_ai', META: 'tech_ai', TSM: 'tech_ai',
  AVGO: 'tech_ai', AMD: 'tech_ai', INTC: 'tech_ai', QCOM: 'tech_ai',
  MU: 'tech_ai', ASML: 'tech_ai', ARM: 'tech_ai', ORCL: 'tech_ai',
  CRM: 'tech_ai', ADBE: 'tech_ai', NFLX: 'tech_ai', PLTR: 'tech_ai',
  SNOW: 'tech_ai', CRWD: 'tech_ai', NOW: 'tech_ai', UBER: 'tech_ai',
  ABNB: 'consumer_industrial', SPOT: 'tech_ai', TSLA: 'consumer_industrial',
  'BRK.B': 'finance', JPM: 'finance', GS: 'finance', MS: 'finance',
  BAC: 'finance', C: 'finance', WFC: 'finance', BLK: 'finance',
  V: 'finance', MA: 'finance', PYPL: 'finance', COIN: 'finance',
  LLY: 'healthcare', NVO: 'healthcare', UNH: 'healthcare', PFE: 'healthcare',
  JNJ: 'healthcare', MRK: 'healthcare', ABBV: 'healthcare', AMGN: 'healthcare',
  MRNA: 'healthcare',
  XOM: 'energy', CVX: 'energy', COP: 'energy', SLB: 'energy', NEE: 'energy',
  WMT: 'consumer_industrial', COST: 'consumer_industrial', TGT: 'consumer_industrial',
  HD: 'consumer_industrial', SBUX: 'consumer_industrial', MCD: 'consumer_industrial',
  NKE: 'consumer_industrial', DIS: 'consumer_industrial', BA: 'consumer_industrial',
  LMT: 'consumer_industrial', CAT: 'consumer_industrial', F: 'consumer_industrial',
  GM: 'consumer_industrial', FDX: 'consumer_industrial', UPS: 'consumer_industrial',
};

const CATALYST_LABELS: Record<NewsCatalystType, string> = {
  central_bank: 'Central Bank',
  macro_release: 'Macro Data',
  geopolitics: 'Geopolitics',
  market_move: 'Market Move',
  earnings: 'Earnings',
  deal_ma: 'Deal/M&A',
  guidance: 'Guidance',
  regulatory: 'Regulatory',
  product_launch: 'Product',
  analyst_action: 'Analyst Call',
  sector_trend: 'Sector Trend',
};

const SECTOR_LABELS: Record<NewsSector, string> = {
  macro_policy: 'Macro & Policy',
  tech_ai: 'Tech & AI',
  finance: 'Finance',
  healthcare: 'Healthcare',
  energy: 'Energy',
  consumer_industrial: 'Consumer & Ind.',
};

const SYSTEMIC_CATALYSTS = new Set<NewsCatalystType>([
  'deal_ma',
  'earnings',
  'guidance',
  'regulatory',
]);

const STRATEGIC_CATALYSTS = new Set<NewsCatalystType>([
  'deal_ma',
  'sector_trend',
  'product_launch',
  'guidance',
  'regulatory',
  'earnings',
]);

const SECTOR_WIDE_KEYWORD_REGEX =
  /\b(industry|sector|supply chain|ai|artificial intelligence|chips?|semiconductors?|data centers?|cloud|antitrust|fda|tariffs?|opec|regulation|infrastructure|wall street|benchmark)\b/i;

export interface ScoreNewsOptions {
  nowSec?: number;
  horizonSec?: number;
  isEstimated?: boolean;
}

export interface RawNewsCluster {
  id: string;
  primary: RawNewsArticle;
  articles: RawNewsArticle[];
  sources: NewsClusterSource[];
  relatedTickers: TickerSymbol[];
  catalyst: NewsCatalystType;
  sectors: NewsSector[];
  tone: NewsTone;
  canonicalTokens: string[];
}

/**
 * Returns true if the headline matches retail listicle/clickbait noise patterns.
 */
export function isNoiseHeadline(title: string): boolean {
  return NOISE_HEADLINE_PATTERNS.some((pattern) => pattern.test(title));
}

function normalizeToken(token: string): string {
  let clean = token.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (clean.length > 4 && clean.endsWith('ies')) {
    clean = `${clean.slice(0, -3)}y`;
  } else if (clean.length > 4 && clean.endsWith('ing')) {
    clean = clean.slice(0, -3);
  } else if (clean.length > 3 && clean.endsWith('s') && !clean.endsWith('ss')) {
    clean = clean.slice(0, -1);
  }
  return clean;
}

export function tokenizeCanonicalTitle(title: string): string[] {
  const words = title.split(/[\s\-—–/:,;()'"[\]]+/);
  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const rawWord of words) {
    const normalized = normalizeToken(rawWord);
    if (normalized.length < 2 || STOPWORDS.has(normalized)) {
      continue;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      tokens.push(normalized);
    }
  }
  return tokens;
}

function computeTokenJaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) {
    return 0;
  }
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Extracts normalized ticker symbols from explicit upstream tags, $CASHTAGS,
 * exchange tags like (NASDAQ: NVDA), and ~60 bellwether company names.
 */
export function extractMentionedTickers(
  title: string,
  summary: string,
  explicitTickers: readonly string[] = []
): TickerSymbol[] {
  const collected: TickerSymbol[] = [];
  const seen = new Set<string>();

  const pushTicker = (raw: string): void => {
    const parsed = TickerSymbolSchema.safeParse(raw);
    if (!parsed.success) {
      return;
    }
    if (!seen.has(parsed.data)) {
      seen.add(parsed.data);
      collected.push(parsed.data);
    }
  };

  for (const t of explicitTickers) {
    pushTicker(t);
  }

  const combined = `${title} ${summary}`;

  // Cashtags like $NVDA, $BRK.B
  const cashtagRegex = /(?:^|[\s(])\$([A-Z]{1,5}(?:\.[A-Z])?)\b/g;
  let match: RegExpExecArray | null;
  while ((match = cashtagRegex.exec(combined)) !== null) {
    if (match[1]) {
      pushTicker(match[1]);
    }
  }

  // Exchange tags like (NASDAQ: NVDA) or (NYSE: JPM)
  const exchangeRegex =
    /\b(?:NASDAQ|NYSE|AMEX|NYSEARCA|CBOE)\s*:\s*([A-Z]{1,5}(?:\.[A-Z])?)\b/gi;
  while ((match = exchangeRegex.exec(combined)) !== null) {
    if (match[1]) {
      pushTicker(match[1].toUpperCase());
    }
  }

  // Curated bellwether company names
  for (const rule of COMPANY_TO_TICKER_RULES) {
    if (rule.pattern.test(combined)) {
      pushTicker(rule.ticker);
    }
  }

  return collected;
}

export function classifyNewsCatalyst(
  title: string,
  summary: string
): NewsCatalystType {
  const text = `${title} ${summary}`;

  if (
    /\b(federal reserve|fed|fomc|powell|rate cut|rate hike|interest rates?|ecb|boj|central bank|monetary policy)\b/i.test(
      text
    )
  ) {
    return 'central_bank';
  }
  if (
    /\b(cpi|pce|inflation|payrolls|jobs report|unemployment|gdp|retail sales|treasury yields?|10-year yield|ism|pmi)\b/i.test(
      text
    )
  ) {
    return 'macro_release';
  }
  if (
    /\b(tariffs?|sanctions?|geopolitic|trade war|export controls?|opec|middle east|china trade)\b/i.test(
      text
    )
  ) {
    return 'geopolitics';
  }
  if (
    /\b(acquire|acquisition|merger|buyout|deal|partnership|alliance|joint venture|stake|invests? \$\d+|billion deal)\b/i.test(
      text
    )
  ) {
    return 'deal_ma';
  }
  if (
    /\b(fda|approval|approved|phase [123]|clinical trial|antitrust|sec |doj |ftc |lawsuit|settlement|regulator|regulatory)\b/i.test(
      text
    )
  ) {
    return 'regulatory';
  }
  if (
    /\b(guidance|outlook|forecast|raises full-year|cuts outlook|lowers guidance|preannounces)\b/i.test(
      text
    )
  ) {
    return 'guidance';
  }
  if (
    /\b(earnings|quarterly results|q[1-4]\s+(?:results|profit|revenue|eps)|eps beat|revenue beat|earnings call)\b/i.test(
      text
    )
  ) {
    return 'earnings';
  }
  if (
    /\b(upgrade[sd]?|downgrade[sd]?|price target|initiates coverage|outperform|overweight|underweight)\b/i.test(
      text
    )
  ) {
    return 'analyst_action';
  }
  if (
    /\b(launch(?:es|ed)?|unveil(?:s|ed)?|announces new|next-gen|rollout|chip architecture|model release)\b/i.test(
      text
    )
  ) {
    return 'product_launch';
  }
  if (
    /\b(s&p 500|nasdaq|dow jones|russell 2000|rally|selloff|sell-off|market close|futures|wall street|vix)\b/i.test(
      text
    )
  ) {
    return 'market_move';
  }
  return 'sector_trend';
}

export function classifyNewsSectors(
  title: string,
  summary: string,
  relatedTickers: readonly TickerSymbol[],
  catalyst: NewsCatalystType,
  feedCategoryHint = 'general'
): NewsSector[] {
  const text = `${title} ${summary}`;
  const sectors: NewsSector[] = [];
  const addSector = (s: NewsSector): void => {
    if (!sectors.includes(s)) {
      sectors.push(s);
    }
  };

  if (
    catalyst === 'central_bank' ||
    catalyst === 'macro_release' ||
    catalyst === 'geopolitics' ||
    /\b(federal reserve|fed|fomc|cpi|pce|inflation|treasury|yield|gdp|payroll|tariff|sanction|white house|congress)\b/i.test(
      text
    )
  ) {
    addSector('macro_policy');
  }

  if (
    /\b(ai|artificial intelligence|semiconductors?|chips?|gpu|cloud|software|cybersecurity|data center|saas|tech)\b/i.test(
      text
    )
  ) {
    addSector('tech_ai');
  }

  if (
    /\b(bank|banking|credit|fintech|payments?|mortgage|private equity|hedge fund|lending|deposit|capital markets|crypto)\b/i.test(
      text
    )
  ) {
    addSector('finance');
  }

  if (
    /\b(pharma|biotech|fda|drug|obesity|glp-1|clinical|vaccine|health|medical|hospital|insurer|oncology)\b/i.test(
      text
    )
  ) {
    addSector('healthcare');
  }

  if (
    /\b(oil|crude|brent|wti|natural gas|opec|energy|solar|wind|renewable|nuclear|power grid|electricity|utility|utilities|lng)\b/i.test(
      text
    )
  ) {
    addSector('energy');
  }

  if (
    /\b(retail|consumer|auto|ev |electric vehicle|airline|aerospace|defense|manufacturing|industrial|logistics|freight|housing)\b/i.test(
      text
    )
  ) {
    addSector('consumer_industrial');
  }

  // Infer from bellwether tickers
  for (const ticker of relatedTickers) {
    const mapped = TICKER_PRIMARY_SECTOR[ticker];
    if (mapped) {
      addSector(mapped);
    }
  }

  // Soft fallback to upstream feed category hint
  if (sectors.length === 0) {
    if (
      feedCategoryHint === 'macro_policy' ||
      feedCategoryHint === 'tech_ai' ||
      feedCategoryHint === 'finance' ||
      feedCategoryHint === 'healthcare' ||
      feedCategoryHint === 'energy' ||
      feedCategoryHint === 'consumer_industrial'
    ) {
      addSector(feedCategoryHint);
    } else if (feedCategoryHint === 'markets' || catalyst === 'market_move') {
      addSector('macro_policy');
    } else {
      addSector('tech_ai');
    }
  }

  return sectors;
}

export function classifyNewsTone(title: string, summary: string): NewsTone {
  const text = `${title} ${summary}`;
  const positiveMatches =
    text.match(
      /\b(surge[sd]?|rally|rallies|rallied|beat[s]?|upgrade[sd]?|expand[s]?|approval|approved|growth|record high|raises?|strong|boost[s]?|accelerate[sd]?|partnership|breakthrough|cooling inflation|rate cut)\b/gi
    )?.length ?? 0;
  const negativeMatches =
    text.match(
      /\b(plunge[sd]?|drop[sd]?|slump[sd]?|miss(?:es|ed)?|downgrade[sd]?|cuts?|lawsuit|probe|antitrust|tariff|inflation rises|hotter inflation|hawkish|warning|delay[sd]?|recall|loss|deficit|selloff|sell-off|layoffs?)\b/gi
    )?.length ?? 0;

  if (positiveMatches > 0 && negativeMatches > 0) {
    return 'mixed';
  }
  if (positiveMatches > 0) {
    return 'bullish';
  }
  if (negativeMatches > 0) {
    return 'bearish';
  }
  return 'neutral';
}

function computeStableClusterId(
  canonicalTokens: readonly string[],
  publishedAt: number
): string {
  const dayBucket = Math.floor(publishedAt / 86_400);
  const keyTokens = [...canonicalTokens].sort().slice(0, 8).join('_');
  const seed = `${dayBucket}|${keyTokens}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `story_${dayBucket}_${(hash >>> 0).toString(36)}`;
}

/**
 * Clusters raw articles across outlets within a 6-hour horizon using token Jaccard
 * similarity and shared entity/ticker boost.
 */
export function clusterRawArticles(
  articles: readonly RawNewsArticle[],
  options: { horizonSec?: number } = {}
): RawNewsCluster[] {
  const horizonSec = options.horizonSec ?? DEFAULT_CLUSTER_HORIZON_SEC;

  // Sort Tier-1 first, then earliest timestamp so authoritative headline leads
  const ordered = [...articles].sort((a, b) => {
    if (a.sourceTier !== b.sourceTier) {
      return a.sourceTier - b.sourceTier;
    }
    return a.publishedAt - b.publishedAt;
  });

  interface MutableCluster {
    primary: RawNewsArticle;
    articles: RawNewsArticle[];
    tokens: string[];
    tickers: TickerSymbol[];
    catalyst: NewsCatalystType;
    minTs: number;
    maxTs: number;
  }

  const clusters: MutableCluster[] = [];

  for (const article of ordered) {
    const tokens = tokenizeCanonicalTitle(article.title);
    const tickers = extractMentionedTickers(
      article.title,
      article.summary,
      article.explicitTickers
    );
    const catalyst = classifyNewsCatalyst(article.title, article.summary);

    let bestCluster: MutableCluster | null = null;
    let bestScore = 0;

    for (const cluster of clusters) {
      const withinHorizon =
        Math.abs(article.publishedAt - cluster.minTs) <= horizonSec ||
        Math.abs(article.publishedAt - cluster.maxTs) <= horizonSec;
      if (!withinHorizon) {
        continue;
      }

      const jaccard = computeTokenJaccard(tokens, cluster.tokens);
      const sharedTickerCount = tickers.filter((t) =>
        cluster.tickers.includes(t)
      ).length;
      const sameCatalyst = catalyst === cluster.catalyst;

      const qualifies =
        jaccard >= 0.42 ||
        (jaccard >= 0.28 && sharedTickerCount >= 1 && sameCatalyst);

      if (qualifies) {
        const matchStrength = jaccard + sharedTickerCount * 0.1;
        if (matchStrength > bestScore) {
          bestScore = matchStrength;
          bestCluster = cluster;
        }
      }
    }

    if (bestCluster) {
      bestCluster.articles.push(article);
      bestCluster.minTs = Math.min(bestCluster.minTs, article.publishedAt);
      bestCluster.maxTs = Math.max(bestCluster.maxTs, article.publishedAt);
      for (const ticker of tickers) {
        if (!bestCluster.tickers.includes(ticker)) {
          bestCluster.tickers.push(ticker);
        }
      }
    } else {
      clusters.push({
        primary: article,
        articles: [article],
        tokens,
        tickers: [...tickers],
        catalyst,
        minTs: article.publishedAt,
        maxTs: article.publishedAt,
      });
    }
  }

  return clusters.map((cluster) => {
    const distinctBySource = new Map<string, NewsClusterSource>();
    for (const item of cluster.articles) {
      const key = item.sourceId.toLowerCase();
      if (!distinctBySource.has(key)) {
        distinctBySource.set(key, {
          sourceName: item.sourceName,
          sourceId: item.sourceId,
          sourceTier: item.sourceTier,
          title: item.title,
          url: item.url,
          publishedAt: item.publishedAt,
        });
      }
    }

    const sources = Array.from(distinctBySource.values());
    const primary = cluster.primary;
    const summary =
      cluster.articles.find((a) => a.summary.trim().length > 0)?.summary ??
      primary.summary;
    const sectors = classifyNewsSectors(
      primary.title,
      summary,
      cluster.tickers,
      cluster.catalyst,
      primary.feedCategoryHint
    );
    const tone = classifyNewsTone(primary.title, summary);

    return {
      id: computeStableClusterId(cluster.tokens, cluster.maxTs),
      primary,
      articles: cluster.articles,
      sources,
      relatedTickers: cluster.tickers,
      catalyst: cluster.catalyst,
      sectors,
      tone,
      canonicalTokens: cluster.tokens,
    };
  });
}

/**
 * Determines dual-placement scope across the News Window and Stock Info Split Panel.
 */
export function determinePlacementScope(params: {
  title: string;
  summary: string;
  relatedTickers: readonly TickerSymbol[];
  sourceCount: number;
  catalyst: NewsCatalystType;
  importanceScore: number;
}): { placementScope: NewsPlacementScope; isSystemicPromotion: boolean } {
  const {
    title,
    summary,
    relatedTickers,
    sourceCount,
    catalyst,
    importanceScore,
  } = params;

  if (relatedTickers.length === 0) {
    return {
      placementScope: 'market_only',
      isSystemicPromotion: false,
    };
  }

  const bellwetherCount = relatedTickers.filter((t) =>
    BELLWETHER_TICKERS.has(t)
  ).length;

  // Rule 1: Multi-outlet convergence + high-impact catalyst
  if (sourceCount >= 2 && SYSTEMIC_CATALYSTS.has(catalyst)) {
    return { placementScope: 'both', isSystemicPromotion: true };
  }

  // Rule 2: 2+ bellwether tickers with strategic/sector catalyst
  if (bellwetherCount >= 2 && STRATEGIC_CATALYSTS.has(catalyst)) {
    return { placementScope: 'both', isSystemicPromotion: true };
  }

  // Rule 3: High composite score + sector-wide keywords
  if (
    importanceScore >= 72 &&
    SECTOR_WIDE_KEYWORD_REGEX.test(`${title} ${summary}`)
  ) {
    return { placementScope: 'both', isSystemicPromotion: true };
  }

  return {
    placementScope: 'stock_only',
    isSystemicPromotion: false,
  };
}

export const IMPACT_TIER_SCORE_BANDS: Readonly<
  Record<NewsImpactTier, { min: number; max: number }>
> = {
  critical: { min: 82, max: 100 },
  high: { min: 64, max: 81 },
  notable: { min: 45, max: 63 },
  routine: { min: 25, max: 44 },
  noise: { min: 0, max: 24 },
};

export function isActionableImpactTier(tier: NewsImpactTier): boolean {
  return tier === 'critical' || tier === 'high' || tier === 'notable';
}

export function scoreToImpactTier(score: number): NewsImpactTier {
  if (score >= 82) return 'critical';
  if (score >= 64) return 'high';
  if (score >= 45) return 'notable';
  if (score >= 25) return 'routine';
  return 'noise';
}

/**
 * Clamps or linearly projects an existing 0..100 score into the target tier's
 * [min, max] band so sorting by importanceScore ALWAYS respects impactTier rank.
 */
export function syncScoreToImpactTier(
  currentScore: number,
  targetTier: NewsImpactTier
): number {
  const band = IMPACT_TIER_SCORE_BANDS[targetTier];
  if (currentScore >= band.min && currentScore <= band.max) {
    return currentScore;
  }
  const normalized = Math.max(0, Math.min(100, currentScore)) / 100;
  const projected = Math.round(band.min + normalized * (band.max - band.min));
  return Math.max(band.min, Math.min(band.max, projected));
}

const SHOCK_HEADLINE_REGEX =
  /(?:\b(?:fomc|rate cut|rate hike|emergency|cpi|pce|nonfarm payrolls|jobs report|tariffs?|sanctions?|antitrust|fda approval|fda clears|beats? estimates|eps beat|revenue beat|misses? estimates|raises? (?:full-year |annual )?(?:guidance|outlook|forecast)|cuts? (?:full-year |annual )?(?:guidance|outlook|forecast)|acquires?|acquisition|merger|buyout|sec charges|doj)\b|\$\d+(?:\.\d+)?\s*billion\b)/i;

const ROUTINE_UPDATE_REGEX =
  /\b(guidelines|icon|minor|routine|administrative|investor presentation|conference call schedule|rings? (?:opening|closing) bell)\b/i;

export function hasShockHeadlineSignal(title: string, summary = ''): boolean {
  return SHOCK_HEADLINE_REGEX.test(`${title} ${summary}`);
}

function computeImportanceScore(params: {
  isOfficialFeed: boolean;
  sourceTier: 1 | 2;
  sourceCount: number;
  catalyst: NewsCatalystType;
  relatedTickers: readonly TickerSymbol[];
  publishedAt: number;
  nowSec: number;
  isNoise: boolean;
  hasShock: boolean;
  isRoutine: boolean;
}): number {
  let score = params.isOfficialFeed ? 32 : params.sourceTier === 1 ? 24 : 18;

  if (params.sourceCount >= 4) {
    score += 34;
  } else if (params.sourceCount === 3) {
    score += 28;
  } else if (params.sourceCount === 2) {
    score += 16;
  }

  switch (params.catalyst) {
    case 'central_bank':
    case 'macro_release':
      score += 28;
      break;
    case 'geopolitics':
    case 'deal_ma':
    case 'regulatory':
    case 'earnings':
    case 'guidance':
      score += 22;
      break;
    case 'market_move':
    case 'sector_trend':
      score += 14;
      break;
    case 'product_launch':
    case 'analyst_action':
      score += 11;
      break;
  }

  if (params.hasShock) {
    score += 12;
  }

  const bellwetherCount = params.relatedTickers.filter((t) =>
    BELLWETHER_TICKERS.has(t)
  ).length;
  if (bellwetherCount >= 2) {
    score += 12;
  } else if (bellwetherCount === 1) {
    score += 6;
  }

  const ageSec = Math.max(0, params.nowSec - params.publishedAt);
  if (ageSec < 3 * 3600) {
    score += 10;
  } else if (ageSec < 12 * 3600) {
    score += 6;
  } else if (ageSec < 24 * 3600) {
    score += 3;
  } else if (ageSec > 48 * 3600) {
    score -= 12;
  }

  if (params.isNoise) {
    score = Math.min(24, score - 55);
  } else if (params.isRoutine) {
    score -= 12;
  }

  return Math.max(0, Math.min(100, score));
}

const META_FILLER_PATTERNS: readonly RegExp[] = [
  /coverage over the (?:last|past) 24 hours/i,
  /^(?:broad market|macro\s*&\s*policy|tech\s*&\s*ai|finance|healthcare|energy|consumer\s*&\s*ind\.?)\s+coverage\b/i,
  /^over the (?:last|past) 24 hours,?\s*(?:coverage|market coverage|news)\b/i,
  /^today'?s\s+(?:news|coverage|market coverage)\s+(?:leans|skews|reflects|centers)\b/i,
  /\breported by a primary financial outlet\b/i,
  /\bcorroborated across \d+ outlets?\b/i,
];

const BOILERPLATE_SENTENCE_PATTERNS: readonly RegExp[] = [
  /^(?:sign up|subscribe|read more|watch now|watch live|click here|follow us|get the latest|download the|more from|related:|advertisement|sponsored|cookie|privacy policy|terms of use|all rights reserved|copyright|photo:|image:|courtesy|correction:|editor'?s note)/i,
  /^by\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}(?:\s*[,|•].*)?$/,
  /\b(?:newsletter|sign up for|subscribe to|already a subscriber|unlock this article|terms and conditions|privacy notice|cookie preferences)\b/i,
];

const QUANT_DENSITY_REGEX =
  /\b\d+(?:\.\d+)?%|\$\d+(?:\.\d+)?(?:\s*(?:billion|million|trillion|bn|mn|b|m))?|\b\d+(?:\.\d+)?\s*(?:bps|basis points?)\b|\bQ[1-4]\b|\b20\d{2}\b/gi;

const ACTION_VERB_REGEX =
  /\b(?:announced|reported|cut|cuts|raised|raises|approved|forecast|forecasts|fell|surged|warned|beat|missed|agreed|acquired|launched|expanded|maintained|held|projected|expects|guidance|outlook|revenue|profit|margin|yields?)\b/gi;

const ANCHOR_PHRASE_PATTERNS: readonly RegExp[] = [
  /\$\d+(?:\.\d+)?(?:\s*(?:billion|million|trillion|bn|mn))?/i,
  /\b\d+(?:\.\d+)?\s*(?:bps|basis points?)\b/i,
  /\b\d+(?:\.\d+)?%/,
  /\bQ[1-4]\s+(?:revenue|eps|earnings|profit|guidance|outlook)\b/i,
  /\b(?:rate cuts?|rate hikes?|tariffs?|fda approval|buyback|acquisition|merger|guidance)\b/i,
];

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if a candidate sentence is effectively a duplicate or trivial echo of the headline
 * (normalized substring match OR canonical token Jaccard >= 0.72 OR >= 85% of sentence tokens inside headline).
 */
export function isNearDuplicateOfHeadline(
  sentence: string,
  title: string
): boolean {
  const normSentence = normalizeForComparison(sentence);
  const normTitle = normalizeForComparison(title);
  if (!normSentence || !normTitle) {
    return false;
  }

  if (normSentence === normTitle) {
    return true;
  }
  if (normSentence.length >= 12 && normTitle.includes(normSentence)) {
    return true;
  }
  if (
    normTitle.length >= 12 &&
    normSentence.includes(normTitle) &&
    normSentence.length <= normTitle.length + 24
  ) {
    return true;
  }

  const sentenceTokens = tokenizeCanonicalTitle(sentence);
  const titleTokens = tokenizeCanonicalTitle(title);
  if (sentenceTokens.length === 0 || titleTokens.length === 0) {
    return false;
  }

  if (computeTokenJaccard(sentenceTokens, titleTokens) >= 0.72) {
    return true;
  }

  const titleSet = new Set(titleTokens);
  let insideCount = 0;
  for (const tok of sentenceTokens) {
    if (titleSet.has(tok)) {
      insideCount += 1;
    }
  }
  return insideCount / sentenceTokens.length >= 0.85;
}

/**
 * Returns true if a sentence starts with or contains banned generic meta-commentary.
 */
export function isMetaFillerSentence(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (!trimmed) {
    return false;
  }
  return META_FILLER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function splitCleanSentences(rawText: string): string[] {
  const collapsed = rawText.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return [];
  }

  // Protect common abbreviations and decimals before splitting
  const protectedText = collapsed
    .replace(/\b(U\.S\.|U\.K\.|E\.U\.|Inc\.|Corp\.|Co\.|Ltd\.|Mr\.|Mrs\.|Ms\.|Dr\.|vs\.|No\.|Jan\.|Feb\.|Aug\.|Sept\.|Oct\.|Nov\.|Dec\.)/g, (m) =>
      m.replace(/\./g, '__DOT__')
    )
    .replace(/(\d)\.(\d)/g, '$1__DOT__$2');

  return protectedText
    .split(/(?<=[.!?])\s+(?=[A-Z0-9$"'(])/)
    .map((part) => part.replace(/__DOT__/g, '.').trim())
    .filter(Boolean);
}

function isBoilerplateSentence(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (trimmed.length < 28 || trimmed.length > 380) {
    return true;
  }
  return BOILERPLATE_SENTENCE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function ensureTerminalPunctuation(sentence: string): string {
  const trimmed = sentence.trim();
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function extractConcreteAnchorPhrase(text: string): string | null {
  for (const pattern of ANCHOR_PHRASE_PATTERNS) {
    const match = pattern.exec(text);
    if (match?.[0]) {
      return match[0].trim();
    }
  }
  return null;
}

/**
 * Escapes special regular-expression metacharacters in a literal string.
 */
export function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a case-insensitive boundary-aware RegExp for matching ticker symbols
 * including dotted (`BRK.B`) or caret-prefixed (`^VIX`) symbols without throwing.
 */
export function buildSafeTickerMentionRegex(rawTicker: string): RegExp | null {
  const cleaned = String(rawTicker ?? '').trim();
  if (!cleaned) return null;
  const escaped = escapeRegExpLiteral(cleaned);
  return new RegExp(`(?:^|[^A-Za-z0-9_])${escaped}(?=$|[^A-Za-z0-9_])`, 'i');
}

/**
 * Builds a clean 3-5 sentence prose paragraph from extracted article sentences (or multi-outlet RSS fallback).
 */
export function buildExtractiveArticleSummary(params: {
  title: string;
  extractedSentences?: readonly string[];
  extractedText?: string;
  rssSummary?: string;
  clusterSourceTitles?: readonly string[];
  relatedTickers?: readonly TickerSymbol[];
  targetMinSentences?: number;
  targetMaxSentences?: number;
}): string {
  const targetMin = Math.max(1, params.targetMinSentences ?? 3);
  const targetMax = Math.max(targetMin, params.targetMaxSentences ?? 5);
  const relatedTickers = params.relatedTickers ?? [];

  const rawExtracted =
    params.extractedSentences && params.extractedSentences.length > 0
      ? [...params.extractedSentences]
      : splitCleanSentences(params.extractedText ?? '');

  const cleanExtracted = rawExtracted
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(
      (s) =>
        !isBoilerplateSentence(s) &&
        !isNearDuplicateOfHeadline(s, params.title) &&
        !isMetaFillerSentence(s)
    );

  const rawRss = splitCleanSentences(params.rssSummary ?? '')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(
      (s) =>
        !isBoilerplateSentence(s) &&
        !isNearDuplicateOfHeadline(s, params.title) &&
        !isMetaFillerSentence(s)
    );

  const candidatePool = cleanExtracted.length > 0 ? cleanExtracted : rawRss;
  const tickerMentionRegexes = relatedTickers
    .map((ticker) => buildSafeTickerMentionRegex(ticker))
    .filter((rx): rx is RegExp => rx !== null);

  const scored = candidatePool.map((sentence, idx) => {
    let score = 0;
    if (idx === 0) score += 18;
    else if (idx === 1) score += 14;
    else if (idx === 2) score += 10;
    else if (idx === 3) score += 6;

    const quantMatches = sentence.match(QUANT_DENSITY_REGEX)?.length ?? 0;
    score += Math.min(18, quantMatches * 6);

    let entityMatches = 0;
    for (const rx of tickerMentionRegexes) {
      if (rx.test(sentence)) {
        entityMatches += 1;
      }
    }
    for (const rule of COMPANY_TO_TICKER_RULES) {
      if (rule.pattern.test(sentence)) {
        entityMatches += 1;
        if (entityMatches >= 3) break;
      }
    }
    score += Math.min(15, entityMatches * 5);

    const actionMatches = sentence.match(ACTION_VERB_REGEX)?.length ?? 0;
    score += Math.min(12, actionMatches * 4);

    if (sentence.length >= 50 && sentence.length <= 220) {
      score += 5;
    }

    return {
      sentence: ensureTerminalPunctuation(sentence),
      tokens: tokenizeCanonicalTitle(sentence),
      idx,
      score,
    };
  });

  const ranked = [...scored].sort((a, b) => b.score - a.score || a.idx - b.idx);
  const chosen: typeof scored = [];

  for (const cand of ranked) {
    if (chosen.length >= targetMax) {
      break;
    }
    const isRedundant = chosen.some(
      (prev) => computeTokenJaccard(cand.tokens, prev.tokens) > 0.6
    );
    if (!isRedundant) {
      chosen.push(cand);
    }
  }

  // Restore original article order for natural prose flow
  chosen.sort((a, b) => a.idx - b.idx);
  const sentences = chosen.map((c) => c.sentence);

  // Append non-duplicate RSS facts if extracted text only yielded 1-2 sentences
  if (sentences.length < targetMin && rawRss.length > 0 && cleanExtracted.length > 0) {
    for (const rssSent of rawRss) {
      if (sentences.length >= targetMin) break;
      const rssTokens = tokenizeCanonicalTitle(rssSent);
      const dup = sentences.some(
        (existing) => computeTokenJaccard(rssTokens, tokenizeCanonicalTitle(existing)) > 0.55
      );
      if (!dup) {
        sentences.push(ensureTerminalPunctuation(rssSent));
      }
    }
  }

  // Paywalled/sparse fallback digest from cluster angles & tickers (never echoing headline verbatim)
  if (sentences.length < targetMin) {
    const distinctAngles = (params.clusterSourceTitles ?? [])
      .map((t) => t.trim())
      .filter(
        (t) =>
          t.length > 15 &&
          t !== params.title &&
          !isNearDuplicateOfHeadline(t, params.title)
      );

    for (const angle of distinctAngles) {
      if (sentences.length >= targetMin) break;
      const angleSentence = ensureTerminalPunctuation(
        `Related reporting also highlights ${angle.charAt(0).toLowerCase()}${angle.slice(1)}`
      );
      const dup = sentences.some(
        (prev) =>
          computeTokenJaccard(
            tokenizeCanonicalTitle(angleSentence),
            tokenizeCanonicalTitle(prev)
          ) > 0.6
      );
      if (!dup) {
        sentences.push(angleSentence);
      }
    }
  }

  if (sentences.length < targetMin) {
    const tickersText =
      relatedTickers.length > 0 ? formatProseList(relatedTickers.slice(0, 4)) : '';
    const anchor = extractConcreteAnchorPhrase(
      `${params.extractedText ?? ''} ${params.rssSummary ?? ''} ${params.title}`
    );
    if (tickersText && anchor) {
      sentences.push(
        `Key developments center on ${tickersText} with market focus on ${anchor}.`
      );
    } else if (tickersText) {
      sentences.push(
        `Market participants are assessing near-term fundamentals and positioning implications for ${tickersText}.`
      );
    } else if (anchor) {
      sentences.push(
        `Investors are weighing the ${anchor} catalyst against broader rate and sector positioning.`
      );
    }
  }

  if (sentences.length < targetMin) {
    const catalyst = classifyNewsCatalyst(params.title, params.rssSummary ?? '');
    const sectors = classifyNewsSectors(
      params.title,
      params.rssSummary ?? '',
      relatedTickers,
      catalyst
    );
    const sectorLabel = SECTOR_LABELS[sectors[0] ?? 'macro_policy'];
    sentences.push(
      `Only a limited preview was accessible from the source outlet; ${sectorLabel.toLowerCase()} positioning and peer read-through remain the primary focus.`
    );
  }

  return sentences.slice(0, targetMax).join(' ');
}

export interface DeterministicMarketImpactParams {
  title: string;
  summary?: string;
  extractedText?: string;
  catalyst: NewsCatalystType;
  sectors: readonly NewsSector[];
  relatedTickers: readonly TickerSymbol[];
  tone: NewsTone;
  placementScope?: NewsPlacementScope;
}

/**
 * Generates concrete, catalyst-grounded Market Impact transmission text without meta-filler.
 */
export function buildDeterministicMarketImpact(
  params: DeterministicMarketImpactParams
): string {
  const sectorLabel = SECTOR_LABELS[params.sectors[0] ?? 'macro_policy'];
  const tickersText =
    params.relatedTickers.length > 0
      ? params.relatedTickers.slice(0, 3).join(', ')
      : '';
  const anchor = extractConcreteAnchorPhrase(
    `${params.extractedText ?? ''} ${params.summary ?? ''} ${params.title}`
  );
  const anchorClause = anchor ? ` around ${anchor}` : '';

  switch (params.catalyst) {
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
    case 'market_move':
    case 'sector_trend':
    default:
      return tickersText
        ? `${sectorLabel} positioning and peer valuation read-through${anchorClause} centered on ${tickersText}.`
        : `Cross-asset positioning and sector rotation${anchorClause} across ${sectorLabel} benchmarks.`;
  }
}

function buildDeterministicSignalTrace(params: {
  isOfficialFeed: boolean;
  sourceCount: number;
  sourceTier: 1 | 2;
  catalyst: NewsCatalystType;
  relatedTickers: readonly TickerSymbol[];
  isNoise: boolean;
  hasShock: boolean;
  isRoutine: boolean;
}): string {
  const parts: string[] = [];
  if (params.sourceCount >= 2) {
    parts.push(`${params.sourceCount}-source convergence`);
  } else if (params.isOfficialFeed) {
    parts.push('Official primary release');
  } else {
    parts.push(params.sourceTier === 1 ? 'Tier-1 outlet' : 'Tier-2 outlet');
  }
  parts.push(CATALYST_LABELS[params.catalyst]);

  const bellwethers = params.relatedTickers.filter((t) =>
    BELLWETHER_TICKERS.has(t)
  );
  if (bellwethers.length >= 2) {
    parts.push(`Bellwether pair (${bellwethers.slice(0, 3).join(', ')})`);
  } else if (bellwethers.length === 1) {
    parts.push(`Bellwether (${bellwethers[0]})`);
  }

  if (params.isNoise) {
    parts.push('Noise suppressed');
  } else if (params.hasShock) {
    parts.push('High-magnitude shock');
  } else if (params.isRoutine) {
    parts.push('Routine update');
  }

  return parts.join(' · ');
}

/**
 * Full Stage-1 deterministic pipeline transforming RawNewsArticle[] into ranked NewsStory[].
 */
export function buildScoredNewsStories(
  articles: readonly RawNewsArticle[],
  options: ScoreNewsOptions = {}
): NewsStory[] {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const isEstimated = options.isEstimated ?? false;
  const clusters = clusterRawArticles(articles, {
    horizonSec: options.horizonSec,
  });

  const stories: NewsStory[] = [];

  for (const cluster of clusters) {
    const primary = cluster.primary;
    const isNoise = isNoiseHeadline(primary.title);
    const isOfficialFeed = cluster.sources.some(
      (s) => s.sourceId.toLowerCase() === 'fed_press'
    );
    const bestTier: 1 | 2 = cluster.sources.some((s) => s.sourceTier === 1)
      ? 1
      : 2;
    const publishedAt = Math.max(...cluster.articles.map((a) => a.publishedAt));
    const summary =
      cluster.articles.find((a) => a.summary.trim().length > 0)?.summary ??
      primary.summary;
    const hasShock = !isNoise && hasShockHeadlineSignal(primary.title, summary);
    const isRoutine =
      !isNoise &&
      !hasShock &&
      cluster.sources.length === 1 &&
      ROUTINE_UPDATE_REGEX.test(`${primary.title} ${summary}`);

    const importanceScore = computeImportanceScore({
      isOfficialFeed,
      sourceTier: bestTier,
      sourceCount: cluster.sources.length,
      catalyst: cluster.catalyst,
      relatedTickers: cluster.relatedTickers,
      publishedAt,
      nowSec,
      isNoise,
      hasShock,
      isRoutine,
    });

    const impactTier = scoreToImpactTier(importanceScore);
    const { placementScope, isSystemicPromotion } = determinePlacementScope({
      title: primary.title,
      summary,
      relatedTickers: cluster.relatedTickers,
      sourceCount: cluster.sources.length,
      catalyst: cluster.catalyst,
      importanceScore,
    });

    const whyItMatters = buildDeterministicMarketImpact({
      title: primary.title,
      summary,
      catalyst: cluster.catalyst,
      sectors: cluster.sectors,
      relatedTickers: cluster.relatedTickers,
      tone: cluster.tone,
      placementScope,
    });

    const signalTrace = buildDeterministicSignalTrace({
      isOfficialFeed,
      sourceCount: cluster.sources.length,
      sourceTier: bestTier,
      catalyst: cluster.catalyst,
      relatedTickers: cluster.relatedTickers,
      isNoise,
      hasShock,
      isRoutine,
    });

    const parsed = NewsStorySchema.safeParse({
      id: cluster.id,
      title: primary.title,
      summary,
      primaryUrl: primary.url,
      primarySource: primary.sourceName,
      sources: cluster.sources,
      sourceCount: cluster.sources.length,
      publishedAt,
      importanceScore,
      impactTier,
      tone: cluster.tone,
      catalyst: cluster.catalyst,
      sectors: cluster.sectors,
      relatedTickers: cluster.relatedTickers,
      placementScope,
      isSystemicPromotion,
      whyItMatters,
      signalTrace,
      isLlmEnriched: false,
      isEstimated,
    });

    if (parsed.success) {
      stories.push(parsed.data);
    }
  }

  return stories.sort((a, b) => {
    if (b.importanceScore !== a.importanceScore) {
      return b.importanceScore - a.importanceScore;
    }
    return b.publishedAt - a.publishedAt;
  });
}

const TAB_LABELS: Record<NewsTabId, string> = {
  headline: 'Headline',
  macro_policy: 'Macro & Policy',
  tech_ai: 'Tech & AI',
  finance: 'Finance',
  healthcare: 'Healthcare',
  energy: 'Energy',
  consumer_industrial: 'Consumer & Ind.',
};

const ALL_NEWS_SECTORS: readonly NewsSector[] = [
  'macro_policy',
  'tech_ai',
  'finance',
  'healthcare',
  'energy',
  'consumer_industrial',
];

function sortStoriesByRank(stories: readonly NewsStory[]): NewsStory[] {
  return [...stories].sort((a, b) => {
    if (b.importanceScore !== a.importanceScore) {
      return b.importanceScore - a.importanceScore;
    }
    return b.publishedAt - a.publishedAt;
  });
}

/**
 * Selects market-eligible, actionable stories for a tab published within `lookbackSec`
 * relative to `nowSec`, sorted by importanceScore desc then publishedAt desc.
 */
export function filterMarketStoriesForTabWithinLookback(
  stories: readonly NewsStory[],
  tab: NewsTabId,
  nowSec: number,
  lookbackSec: number = DEFAULT_BRIEF_LOOKBACK_SEC
): NewsStory[] {
  const cutoffSec = nowSec - lookbackSec;
  const eligible = stories.filter(
    (story) =>
      story.placementScope !== 'stock_only' &&
      isActionableImpactTier(story.impactTier) &&
      story.publishedAt >= cutoffSec
  );

  if (tab === 'headline') {
    return sortStoriesByRank(eligible);
  }

  return sortStoriesByRank(
    eligible.filter((story) => story.sectors.includes(tab))
  );
}

export function formatQuietCategorySummary(tabId: NewsTabId): string {
  return `Quiet day in ${TAB_LABELS[tabId]} — no major catalysts in the last 24h.`;
}

function deriveOverallTone(
  stories: readonly NewsStory[]
): Exclude<NewsBriefTone, 'Quiet'> {
  const sample = stories.slice(0, 10);
  let bullish = 0;
  let bearish = 0;
  let mixed = 0;

  for (const s of sample) {
    if (s.tone === 'bullish') bullish += 1;
    else if (s.tone === 'bearish') bearish += 1;
    else if (s.tone === 'mixed') mixed += 1;
  }

  if (bullish > bearish + 1) return 'Risk-On';
  if (bearish > bullish + 1) return 'Risk-Off';
  if (mixed > 0 || (bullish > 0 && bearish > 0)) return 'Mixed';
  return 'Cautious';
}

function formatProseList(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

const CATALYST_PROSE_LABELS: Record<NewsCatalystType, string> = {
  central_bank: 'central bank',
  macro_release: 'macro data',
  geopolitics: 'geopolitical',
  market_move: 'market-wide move',
  earnings: 'earnings',
  deal_ma: 'deal/M&A',
  guidance: 'guidance',
  regulatory: 'regulatory',
  product_launch: 'product launch',
  analyst_action: 'analyst call',
  sector_trend: 'sector trend',
};

const SECTOR_TRANSMISSION_PHRASES: Record<NewsSector, string> = {
  macro_policy: 'Treasury yields, USD positioning, and rate-cut expectations',
  tech_ai: 'AI compute demand, hyperscaler capex, and semiconductor valuations',
  finance: 'capital markets dealmaking, credit spreads, and net interest margins',
  healthcare: 'GLP-1 capacity, FDA approval timelines, and biopharma multiples',
  energy: 'data-center power demand, crude balances, and utility capex',
  consumer_industrial: 'industrial backlogs, freight demand, and consumer margins',
};

function truncateCrisp(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function buildStoryConcreteBullet(story: NewsStory): string {
  const tickersText =
    story.relatedTickers.length > 0
      ? story.relatedTickers.slice(0, 3).join('/')
      : '';

  const candidateSentences = [
    ...splitCleanSentences(story.articleSummary ?? ''),
    ...splitCleanSentences(story.summary),
  ];

  const tickerMentionRegexes = story.relatedTickers
    .map((t) => buildSafeTickerMentionRegex(t))
    .filter((rx): rx is RegExp => rx !== null);

  for (const raw of candidateSentences) {
    const cleaned = ensureTerminalPunctuation(raw.replace(/\s+/g, ' ').trim());
    if (
      cleaned.length >= 28 &&
      !isBoilerplateSentence(cleaned) &&
      !isNearDuplicateOfHeadline(cleaned, story.title) &&
      !isMetaFillerSentence(cleaned) &&
      !cleaned.includes(story.title)
    ) {
      const mentionsTicker =
        !tickersText ||
        tickerMentionRegexes.some((rx) => rx.test(cleaned));
      const withEntity = mentionsTicker ? cleaned : `${tickersText}: ${cleaned}`;
      return truncateCrisp(withEntity, 220);
    }
  }

  // Synthesize concrete factual bullet without copying "Title" or "Title (Source)"
  const anchor = extractConcreteAnchorPhrase(`${story.summary} ${story.title}`);
  const topicTokens = tokenizeCanonicalTitle(story.title)
    .filter((tok) => !story.relatedTickers.some((t) => t.toLowerCase() === tok))
    .slice(0, 4);
  const topicClause =
    topicTokens.length > 0 ? topicTokens.join(' ') : CATALYST_PROSE_LABELS[story.catalyst];
  const catalystLabel = CATALYST_PROSE_LABELS[story.catalyst];
  const anchorPart = anchor ? ` (${anchor})` : '';

  let synthesized: string;
  if (tickersText) {
    synthesized = `${tickersText} ${catalystLabel} catalyst${anchorPart}: key drivers center on ${topicClause}.`;
  } else {
    const sectorLabel = SECTOR_LABELS[story.sectors[0] ?? 'macro_policy'];
    synthesized = `${sectorLabel} ${catalystLabel} development${anchorPart}: focus on ${topicClause}.`;
  }

  if (synthesized.includes(story.title)) {
    synthesized = tickersText
      ? `${tickersText} ${catalystLabel} catalyst${anchorPart} drives ${SECTOR_LABELS[story.sectors[0] ?? 'macro_policy']} focus.`
      : `${SECTOR_LABELS[story.sectors[0] ?? 'macro_policy']} ${catalystLabel} catalyst${anchorPart} shifts near-term positioning.`;
  }

  return truncateCrisp(synthesized, 220);
}

function selectDistinctBriefStories(
  tabStories24h: readonly NewsStory[],
  maxCount = 3
): NewsStory[] {
  const ordered = [...tabStories24h].sort((a, b) => {
    const aHasSummary = a.articleSummary ? 1 : 0;
    const bHasSummary = b.articleSummary ? 1 : 0;
    if (bHasSummary !== aHasSummary) return bHasSummary - aHasSummary;
    if (b.importanceScore !== a.importanceScore) {
      return b.importanceScore - a.importanceScore;
    }
    return b.publishedAt - a.publishedAt;
  });

  const picked: NewsStory[] = [];
  for (const candidate of ordered) {
    if (picked.length >= maxCount) break;
    const candTokens = tokenizeCanonicalTitle(candidate.title);
    const tooSimilar = picked.some(
      (prev) =>
        computeTokenJaccard(candTokens, tokenizeCanonicalTitle(prev.title)) >= 0.55
    );
    if (!tooSimilar) {
      picked.push(candidate);
    }
  }

  // Top up if diversity filter left slots empty while stories exist
  if (picked.length < Math.min(maxCount, tabStories24h.length)) {
    for (const candidate of ordered) {
      if (picked.length >= maxCount) break;
      if (!picked.some((p) => p.id === candidate.id)) {
        picked.push(candidate);
      }
    }
  }

  return picked;
}

function synthesizeHighSignalBriefContent(
  tabId: NewsTabId,
  tabStories24h: readonly NewsStory[],
  overallTone: Exclude<NewsBriefTone, 'Quiet'>
): { keyPoints: string[]; marketImpact: string; summary: string } {
  const maxBullets = tabStories24h.length >= 3 ? 3 : tabStories24h.length;
  const chosenStories = selectDistinctBriefStories(tabStories24h, maxBullets);
  const keyPoints = chosenStories
    .map((story) => buildStoryConcreteBullet(story))
    .filter((pt) => pt.length > 0 && !isMetaFillerSentence(pt));

  // If 1 story yielded a solid articleSummary with multiple factual sentences, add a 2nd distinct factual bullet
  if (
    tabStories24h.length === 1 &&
    keyPoints.length === 1 &&
    chosenStories[0]?.articleSummary
  ) {
    const extraSentences = splitCleanSentences(chosenStories[0].articleSummary)
      .map((s) => ensureTerminalPunctuation(s))
      .filter(
        (s) =>
          s.length >= 28 &&
          !isNearDuplicateOfHeadline(s, chosenStories[0]!.title) &&
          !isMetaFillerSentence(s) &&
          !s.includes(chosenStories[0]!.title) &&
          computeTokenJaccard(
            tokenizeCanonicalTitle(s),
            tokenizeCanonicalTitle(keyPoints[0]!)
          ) < 0.55
      );
    if (extraSentences[0]) {
      keyPoints.push(truncateCrisp(extraSentences[0], 220));
    }
  }

  const tickerCounts = new Map<string, number>();
  for (const story of tabStories24h.slice(0, 10)) {
    for (const ticker of story.relatedTickers) {
      tickerCounts.set(ticker, (tickerCounts.get(ticker) ?? 0) + 1);
    }
  }
  const topTickers = Array.from(tickerCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);

  const tonePhrase =
    overallTone === 'Risk-On'
      ? 'Constructive positioning'
      : overallTone === 'Risk-Off'
        ? 'Defensive repricing'
        : overallTone === 'Mixed'
          ? 'Two-way sector dispersion'
          : 'Cautious near-term positioning';

  let transmissionPhrase: string;
  if (tabId === 'headline') {
    const sectorCounts = new Map<NewsSector, number>();
    for (const story of tabStories24h.slice(0, 10)) {
      for (const sec of story.sectors) {
        sectorCounts.set(sec, (sectorCounts.get(sec) ?? 0) + 1);
      }
    }
    const topSectors = Array.from(sectorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([sec]) => SECTOR_TRANSMISSION_PHRASES[sec]);
    transmissionPhrase =
      topSectors.length > 0
        ? topSectors.join(' alongside ')
        : 'Treasury yields, sector leadership, and earnings multiples';
  } else {
    transmissionPhrase = SECTOR_TRANSMISSION_PHRASES[tabId];
  }

  const tickersClause =
    topTickers.length > 0
      ? ` with direct read-through for ${formatProseList(topTickers)}`
      : '';
  const marketImpact = truncateCrisp(
    `${tonePhrase} centers on ${transmissionPhrase}${tickersClause}.`,
    280
  );

  const summary = [...keyPoints, `Market Impact: ${marketImpact}`].join(' ');
  return { keyPoints, marketImpact, summary };
}

/**
 * Synthesizes a strict 24-hour deterministic CategoryNewsBrief for a single tab
 * using concrete cross-story factual bullets + Market Impact (zero meta-filler).
 */
export function buildCategoryNewsBrief(
  stories: readonly NewsStory[],
  tabId: NewsTabId,
  options: {
    nowSec?: number;
    lookbackSec?: number;
    isEstimated?: boolean;
  } = {}
): CategoryNewsBrief {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const lookbackSec = options.lookbackSec ?? DEFAULT_BRIEF_LOOKBACK_SEC;
  const curationMode = options.isEstimated ? 'demo' : 'deterministic';

  const tabStories24h = filterMarketStoriesForTabWithinLookback(
    stories,
    tabId,
    nowSec,
    lookbackSec
  );

  if (tabStories24h.length === 0) {
    return CategoryNewsBriefSchema.parse({
      tabId,
      overallTone: 'Quiet',
      keyPoints: [],
      marketImpact: null,
      summary: formatQuietCategorySummary(tabId),
      storyCount24h: 0,
      isQuiet: true,
      curationMode,
      modelLabel: null,
      updatedAt: nowSec,
    });
  }

  const overallTone = deriveOverallTone(tabStories24h);
  const { keyPoints, marketImpact, summary } = synthesizeHighSignalBriefContent(
    tabId,
    tabStories24h,
    overallTone
  );

  return CategoryNewsBriefSchema.parse({
    tabId,
    overallTone,
    keyPoints,
    marketImpact,
    summary,
    storyCount24h: tabStories24h.length,
    isQuiet: false,
    curationMode,
    modelLabel: null,
    updatedAt: nowSec,
  });
}

export interface PrefetchArticleClusterTarget {
  clusterId: string;
  title: string;
  sources: Array<{
    sourceName: string;
    sourceId: string;
    url: string;
    title: string;
  }>;
}

/**
 * Selects up to MAX_PREFETCH_ARTICLES (6) 24h market-eligible stories for full-article prefetch:
 * 1. All 24h 'critical' stories ranked by importanceScore desc, publishedAt desc.
 * 2. The #1 ranked 24h story of each populated sector tab not yet represented.
 * 3. Remaining slots (if any) filled by top 24h 'high' stories globally.
 */
export function selectPrefetchArticleClusters(
  stories: readonly NewsStory[],
  nowSec: number,
  options: { maxArticles?: number; lookbackSec?: number } = {}
): PrefetchArticleClusterTarget[] {
  const maxArticles = Math.max(
    1,
    options.maxArticles ?? MAX_PREFETCH_ARTICLES
  );
  const lookbackSec = options.lookbackSec ?? DEFAULT_BRIEF_LOOKBACK_SEC;
  const eligible24h = filterMarketStoriesForTabWithinLookback(
    stories,
    'headline',
    nowSec,
    lookbackSec
  );

  const selected: NewsStory[] = [];
  const selectedIds = new Set<string>();

  const tryAdd = (story: NewsStory | undefined): void => {
    if (!story || selected.length >= maxArticles || selectedIds.has(story.id)) {
      return;
    }
    selected.push(story);
    selectedIds.add(story.id);
  };

  // 1. All 24h 'critical' stories first
  for (const story of eligible24h) {
    if (story.impactTier === 'critical') {
      tryAdd(story);
    }
  }

  // 2. Top #1 24h story of each populated sector tab not yet covered
  for (const sector of ALL_NEWS_SECTORS) {
    if (selected.length >= maxArticles) break;
    const topSectorStory = eligible24h.find((story) =>
      story.sectors.includes(sector)
    );
    tryAdd(topSectorStory);
  }

  // 3. Remaining slots filled by top 24h 'high' stories globally
  for (const story of eligible24h) {
    if (selected.length >= maxArticles) break;
    if (story.impactTier === 'high') {
      tryAdd(story);
    }
  }

  return selected.map((story) => ({
    clusterId: story.id,
    title: story.title,
    sources: story.sources.map((src) => ({
      sourceName: src.sourceName,
      sourceId: src.sourceId,
      url: src.url,
      title: src.title,
    })),
  }));
}

/**
 * Attaches prefetched article extracts onto scored NewsStory items, generating
 * deterministic 3-5 sentence extractive summaries, concrete Market Impact text,
 * and bounded excerpts for Stage-2 LLM curation.
 */
export function attachPrefetchedExtracts(
  stories: readonly NewsStory[],
  extracts: readonly BatchArticleExtractItem[],
  options: { isEstimated?: boolean; maxExcerptChars?: number } = {}
): {
  stories: NewsStory[];
  extractedExcerptById: Map<string, string>;
} {
  const maxExcerptChars =
    options.maxExcerptChars ?? MAX_EXTRACTED_EXCERPT_CHARS;
  const curationMode = options.isEstimated ? 'demo' : 'deterministic';
  const extractById = new Map(extracts.map((item) => [item.clusterId, item]));
  const extractedExcerptById = new Map<string, string>();

  const updatedStories = stories.map((story) => {
    const extract = extractById.get(story.id);
    if (!extract) {
      return story;
    }

    const articleSummary = buildExtractiveArticleSummary({
      title: story.title,
      extractedSentences: extract.extractedSentences,
      extractedText: extract.extractedText,
      rssSummary: story.summary,
      clusterSourceTitles: story.sources.map((s) => s.title),
      relatedTickers: story.relatedTickers,
    });

    const whyItMatters = buildDeterministicMarketImpact({
      title: story.title,
      summary: story.summary,
      extractedText: extract.extractedText,
      catalyst: story.catalyst,
      sectors: story.sectors,
      relatedTickers: story.relatedTickers,
      tone: story.tone,
      placementScope: story.placementScope,
    });

    const trimmedExcerpt = extract.extractedText.trim();
    if (trimmedExcerpt.length > 0) {
      extractedExcerptById.set(
        story.id,
        trimmedExcerpt.slice(0, maxExcerptChars)
      );
    }

    const parsed = NewsStorySchema.safeParse({
      ...story,
      articleSummary,
      whyItMatters,
      summaryAccessStatus: extract.accessStatus,
      summarySource: extract.sourceUsed ?? story.primarySource,
      summaryCurationMode: curationMode,
      summaryModelLabel: null,
    });

    return parsed.success ? parsed.data : story;
  });

  return {
    stories: updatedStories,
    extractedExcerptById,
  };
}

/**
 * Synthesizes per-category 24h daily briefs for all 7 Market News tabs.
 */
export function buildMarketNewsBriefsByTab(
  stories: readonly NewsStory[],
  options: {
    nowSec?: number;
    lookbackSec?: number;
    isEstimated?: boolean;
  } = {}
): MarketNewsBriefsByTab {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const lookbackSec = options.lookbackSec ?? DEFAULT_BRIEF_LOOKBACK_SEC;
  const briefs = {} as Record<NewsTabId, CategoryNewsBrief>;

  for (const tab of NEWS_TAB_CATALOG) {
    briefs[tab.id] = buildCategoryNewsBrief(stories, tab.id, {
      nowSec,
      lookbackSec,
      isEstimated: options.isEstimated,
    });
  }

  return MarketNewsBriefsByTabSchema.parse(briefs);
}

export interface LlmCurationCandidateSelection {
  candidates: Array<{
    clusterId: string;
    title: string;
    summary: string;
    extractedExcerpt?: string;
    primarySource: string;
    sourceCount: number;
    catalyst: NewsCatalystType;
    sectors: NewsSector[];
    relatedTickers: TickerSymbol[];
    importanceScore: number;
    publishedAt: number;
    isWithin24h: boolean;
  }>;
  activeTabs24h: NewsTabId[];
}

/**
 * Selects up to 36 sector-balanced candidates within the 48h feed horizon
 * and computes which tabs have >=1 actionable market-eligible 24h story.
 */
export function selectLlmCurationCandidates(
  stories: readonly NewsStory[],
  nowSec: number,
  options: {
    maxCandidates?: number;
    briefLookbackSec?: number;
    feedMaxAgeSec?: number;
    extractedExcerptById?: ReadonlyMap<string, string>;
  } = {}
): LlmCurationCandidateSelection {
  const maxCandidates = Math.max(
    1,
    options.maxCandidates ?? MAX_LLM_CURATION_CANDIDATES
  );
  const briefLookbackSec = options.briefLookbackSec ?? DEFAULT_BRIEF_LOOKBACK_SEC;
  const feedMaxAgeSec = options.feedMaxAgeSec ?? DEFAULT_FEED_MAX_AGE_SEC;
  const briefCutoffSec = nowSec - briefLookbackSec;
  const feedCutoffSec = nowSec - feedMaxAgeSec;

  const pool = sortStoriesByRank(
    stories.filter((story) => story.publishedAt >= feedCutoffSec)
  );

  const selectedById = new Map<string, NewsStory>();

  // Pass 1: Guarantee up to top 3 stories per populated sector (preferring 24h stories first)
  for (const sector of ALL_NEWS_SECTORS) {
    const sectorStories = pool
      .filter((story) => story.sectors.includes(sector))
      .sort((a, b) => {
        const a24 = a.publishedAt >= briefCutoffSec ? 1 : 0;
        const b24 = b.publishedAt >= briefCutoffSec ? 1 : 0;
        if (b24 !== a24) return b24 - a24;
        if (b.importanceScore !== a.importanceScore) {
          return b.importanceScore - a.importanceScore;
        }
        return b.publishedAt - a.publishedAt;
      });

    for (const story of sectorStories.slice(0, 3)) {
      if (selectedById.size >= maxCandidates) {
        break;
      }
      if (!selectedById.has(story.id)) {
        selectedById.set(story.id, story);
      }
    }
  }

  // Pass 2: Fill remaining slots by global importanceScore desc, publishedAt desc
  for (const story of pool) {
    if (selectedById.size >= maxCandidates) {
      break;
    }
    if (!selectedById.has(story.id)) {
      selectedById.set(story.id, story);
    }
  }

  const orderedSelected = sortStoriesByRank(Array.from(selectedById.values()));
  const candidates = orderedSelected.map((s) => {
    const excerpt = options.extractedExcerptById?.get(s.id)?.trim();
    return {
      clusterId: s.id,
      title: s.title,
      summary: s.summary.slice(0, 240),
      ...(excerpt
        ? { extractedExcerpt: excerpt.slice(0, MAX_EXTRACTED_EXCERPT_CHARS) }
        : {}),
      primarySource: s.primarySource,
      sourceCount: s.sourceCount,
      catalyst: s.catalyst,
      sectors: s.sectors,
      relatedTickers: s.relatedTickers,
      importanceScore: s.importanceScore,
      publishedAt: s.publishedAt,
      isWithin24h: s.publishedAt >= briefCutoffSec,
    };
  });

  const activeTabs24h: NewsTabId[] = [];
  for (const tab of NEWS_TAB_CATALOG) {
    if (
      filterMarketStoriesForTabWithinLookback(
        stories,
        tab.id,
        nowSec,
        briefLookbackSec
      ).length > 0
    ) {
      activeTabs24h.push(tab.id);
    }
  }

  return { candidates, activeTabs24h };
}

/**
 * Pure Stage-2 patch merger applying validated LLM curation metadata onto Stage-1 stories
 * with anti-inflation quota caps, score-to-tier band synchronization, and per-category 24h briefs.
 */
export function applyLlmCurationPatches(
  stories: readonly NewsStory[],
  curation: LlmMarketCurationResponse,
  updatedAtSec = Math.floor(Date.now() / 1000)
): { stories: NewsStory[]; briefsByTab: MarketNewsBriefsByTab } {
  const patchById = new Map(
    curation.stories.map((patch) => [patch.clusterId, patch])
  );

  const maxCritical = Math.max(2, Math.ceil(stories.length * 0.15));
  const maxHigh = Math.max(4, Math.ceil(stories.length * 0.3));
  let criticalUsed = 0;
  let highUsed = 0;

  // Order candidate stories by Stage-1 importanceScore descending before enforcing quota caps.
  const orderedIndices = stories
    .map((story, index) => ({ story, index }))
    .sort((a, b) => {
      if (b.story.importanceScore !== a.story.importanceScore) {
        return b.story.importanceScore - a.story.importanceScore;
      }
      return b.story.publishedAt - a.story.publishedAt;
    });

  const llmCurationMode =
    curation.provider === 'gemini' ? 'llm_gemini' : 'llm_openai_compatible';
  const mergedStories: NewsStory[] = new Array(stories.length);

  for (const { story, index } of orderedIndices) {
    const patch = patchById.get(story.id);
    if (!patch) {
      mergedStories[index] = story;
      continue;
    }

    let effectiveTier: NewsImpactTier = patch.impactTier;
    if (
      isNoiseHeadline(story.title) &&
      (effectiveTier === 'critical' ||
        effectiveTier === 'high' ||
        effectiveTier === 'notable')
    ) {
      effectiveTier = 'routine';
    }

    if (effectiveTier === 'critical') {
      if (criticalUsed < maxCritical) {
        criticalUsed += 1;
      } else {
        effectiveTier = 'high';
      }
    }

    if (effectiveTier === 'high') {
      if (highUsed < maxHigh) {
        highUsed += 1;
      } else {
        effectiveTier = 'notable';
      }
    }

    const syncedScore = syncScoreToImpactTier(
      story.importanceScore,
      effectiveTier
    );

    const nextTickers = patch.relatedTickers
      ? Array.from(new Set([...story.relatedTickers, ...patch.relatedTickers]))
      : story.relatedTickers;
    const nextSectors =
      patch.sectors && patch.sectors.length > 0 ? patch.sectors : story.sectors;

    const shouldPromote =
      patch.promoteToMarketWindow && nextTickers.length > 0;
    const nextPlacementScope: NewsPlacementScope = shouldPromote
      ? 'both'
      : story.placementScope;
    const nextSystemicPromotion = shouldPromote
      ? true
      : story.isSystemicPromotion;
    const tierTag = `AI Rubric (${effectiveTier.toUpperCase()})`;
    const nextSignalTrace = story.signalTrace.startsWith('AI Rubric (')
      ? story.signalTrace
      : `${tierTag} · ${story.signalTrace}`;

    const cleanWhyItMatters =
      patch.whyItMatters.trim() && !isMetaFillerSentence(patch.whyItMatters)
        ? patch.whyItMatters.trim()
        : story.whyItMatters;

    const rawPatchSummary = patch.articleSummary?.trim() ?? '';
    const acceptArticleSummary =
      rawPatchSummary.length > 0 &&
      !isNearDuplicateOfHeadline(rawPatchSummary, story.title) &&
      !isMetaFillerSentence(rawPatchSummary);

    const candidate = NewsStorySchema.safeParse({
      ...story,
      importanceScore: syncedScore,
      impactTier: effectiveTier,
      whyItMatters: cleanWhyItMatters,
      tone: patch.tone,
      sectors: nextSectors,
      relatedTickers: nextTickers,
      placementScope: nextPlacementScope,
      isSystemicPromotion: nextSystemicPromotion,
      signalTrace: nextSignalTrace,
      isLlmEnriched: true,
      ...(acceptArticleSummary
        ? {
            articleSummary: rawPatchSummary,
            summaryCurationMode: llmCurationMode,
            summaryModelLabel: curation.model,
          }
        : {}),
    });

    mergedStories[index] = candidate.success ? candidate.data : story;
  }

  const sortedStories = sortStoriesByRank(mergedStories);
  const briefsRecord = {} as Record<NewsTabId, CategoryNewsBrief>;

  for (const tab of NEWS_TAB_CATALOG) {
    const tabStories24h = filterMarketStoriesForTabWithinLookback(
      sortedStories,
      tab.id,
      updatedAtSec,
      DEFAULT_BRIEF_LOOKBACK_SEC
    );

    if (tabStories24h.length === 0) {
      briefsRecord[tab.id] = buildCategoryNewsBrief(sortedStories, tab.id, {
        nowSec: updatedAtSec,
        lookbackSec: DEFAULT_BRIEF_LOOKBACK_SEC,
        isEstimated: false,
      });
      continue;
    }

    const llmPatch = curation.briefs[tab.id];
    const validKeyPoints = llmPatch
      ? llmPatch.keyPoints
          .map((pt) => pt.trim())
          .filter((pt) => pt.length > 0 && !isMetaFillerSentence(pt))
          .slice(0, 4)
      : [];
    const validMarketImpact =
      llmPatch &&
      llmPatch.marketImpact.trim().length > 0 &&
      !isMetaFillerSentence(llmPatch.marketImpact)
        ? llmPatch.marketImpact.trim()
        : '';

    if (llmPatch && validKeyPoints.length >= 1 && validMarketImpact.length > 0) {
      briefsRecord[tab.id] = CategoryNewsBriefSchema.parse({
        tabId: tab.id,
        overallTone: llmPatch.overallTone,
        keyPoints: validKeyPoints,
        marketImpact: validMarketImpact,
        summary: [...validKeyPoints, `Market Impact: ${validMarketImpact}`].join(
          ' '
        ),
        storyCount24h: tabStories24h.length,
        isQuiet: false,
        curationMode: llmCurationMode,
        modelLabel: curation.model,
        updatedAt: updatedAtSec,
      });
    } else {
      briefsRecord[tab.id] = buildCategoryNewsBrief(sortedStories, tab.id, {
        nowSec: updatedAtSec,
        lookbackSec: DEFAULT_BRIEF_LOOKBACK_SEC,
        isEstimated: false,
      });
    }
  }

  return {
    stories: sortedStories,
    briefsByTab: MarketNewsBriefsByTabSchema.parse(briefsRecord),
  };
}

const SHORT_MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const YMD_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_UTC_DAY = 86_400_000;

function parseYmdUtcMs(ymd: string): number | null {
  const match = YMD_DATE_REGEX.exec(ymd.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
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

function formatUtcMsToYmd(utcMs: number): string {
  const date = new Date(utcMs);
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getTodayUtcMidnightMs(nowSec?: number): number {
  const effectiveNowSec = nowSec ?? Math.floor(Date.now() / 1000);
  const nowDate = new Date(effectiveNowSec * 1000);
  return Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate()
  );
}

/**
 * Formats 'YYYY-MM-DD' into 'Feb 24, 2027' deterministically in UTC across Node & Browser.
 */
export function formatEarningsDateLabel(ymd: string): string {
  const utcMs = parseYmdUtcMs(ymd);
  if (utcMs === null) {
    return ymd;
  }
  const date = new Date(utcMs);
  const monthLabel = SHORT_MONTH_LABELS[date.getUTCMonth()] ?? 'Jan';
  return `${monthLabel} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/**
 * Returns integer UTC day delta from nowSec's UTC calendar date to targetYmd ('YYYY-MM-DD').
 * E.g. 0 => today, 1 => tomorrow, 45 => in 45 days, < 0 => past.
 */
export function computeDaysUntilEarningsUtc(
  targetYmd: string,
  nowSec?: number
): number | null {
  const targetMs = parseYmdUtcMs(targetYmd);
  if (targetMs === null) {
    return null;
  }
  const todayMs = getTodayUtcMidnightMs(nowSec);
  return Math.round((targetMs - todayMs) / MS_PER_UTC_DAY);
}

/**
 * Formats countdown pill text: 'Today' | 'Tomorrow' | 'in Xd' (or null if delta < 0).
 */
export function formatEarningsCountdown(
  targetYmd: string,
  nowSec?: number
): string | null {
  const deltaDays = computeDaysUntilEarningsUtc(targetYmd, nowSec);
  if (deltaDays === null || deltaDays < 0) {
    return null;
  }
  if (deltaDays === 0) {
    return 'Today';
  }
  if (deltaDays === 1) {
    return 'Tomorrow';
  }
  return `in ${deltaDays}d`;
}

/**
 * Projects the next quarterly earnings date from a prior filing/release YYYY-MM-DD
 * by stepping forward in 91-day increments until >= todayUtc (up to 5 quarters),
 * snapping Saturday -> Tuesday (+3d) and Sunday -> Tuesday (+2d).
 */
export function projectNextQuarterlyEarningsDate(
  anchorYmd: string,
  nowSec?: number
): string | null {
  const anchorMs = parseYmdUtcMs(anchorYmd);
  if (anchorMs === null) {
    return null;
  }
  const todayMs = getTodayUtcMidnightMs(nowSec);

  for (let quarter = 1; quarter <= 5; quarter += 1) {
    let candidateMs = anchorMs + quarter * 91 * MS_PER_UTC_DAY;
    const utcDay = new Date(candidateMs).getUTCDay();
    if (utcDay === 6) {
      candidateMs += 3 * MS_PER_UTC_DAY;
    } else if (utcDay === 0) {
      candidateMs += 2 * MS_PER_UTC_DAY;
    }
    if (candidateMs >= todayMs) {
      return formatUtcMsToYmd(candidateMs);
    }
  }

  return null;
}
