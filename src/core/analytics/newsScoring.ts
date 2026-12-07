import { TickerSymbolSchema, type TickerSymbol } from '../schemas/market';
import {
  MarketNewsBriefSchema,
  NewsStorySchema,
  type LlmMarketCurationResponse,
  type MarketNewsBrief,
  type NewsCatalystType,
  type NewsClusterSource,
  type NewsImpactTier,
  type NewsPlacementScope,
  type NewsSector,
  type NewsStory,
  type NewsTone,
  type RawNewsArticle,
} from '../schemas/news';

export const DEFAULT_CLUSTER_HORIZON_SEC = 6 * 3600; // 21,600s (6 hours)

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

function computeImportanceScore(params: {
  sourceTier: 1 | 2;
  sourceCount: number;
  catalyst: NewsCatalystType;
  relatedTickers: readonly TickerSymbol[];
  publishedAt: number;
  nowSec: number;
  isNoise: boolean;
}): number {
  let score = params.sourceTier === 1 ? 22 : 12;

  if (params.sourceCount >= 4) {
    score += 42;
  } else if (params.sourceCount === 3) {
    score += 34;
  } else if (params.sourceCount === 2) {
    score += 22;
  }

  switch (params.catalyst) {
    case 'central_bank':
    case 'macro_release':
    case 'geopolitics':
      score += 24;
      break;
    case 'deal_ma':
    case 'regulatory':
      score += 20;
      break;
    case 'earnings':
    case 'guidance':
      score += 16;
      break;
    case 'market_move':
    case 'sector_trend':
      score += 12;
      break;
    case 'product_launch':
    case 'analyst_action':
      score += 8;
      break;
  }

  const bellwetherCount = params.relatedTickers.filter((t) =>
    BELLWETHER_TICKERS.has(t)
  ).length;
  if (bellwetherCount >= 2) {
    score += 14;
  } else if (bellwetherCount === 1) {
    score += 6;
  }

  const ageSec = Math.max(0, params.nowSec - params.publishedAt);
  if (ageSec < 3 * 3600) {
    score += 10;
  } else if (ageSec < 12 * 3600) {
    score += 6;
  } else if (ageSec < 24 * 3600) {
    score += 2;
  } else if (ageSec > 48 * 3600) {
    score -= 12;
  }

  if (params.isNoise) {
    score -= 45;
  }

  return Math.max(0, Math.min(100, score));
}

function scoreToImpactTier(score: number): NewsImpactTier {
  if (score >= 68) {
    return 'high';
  }
  if (score >= 42) {
    return 'medium';
  }
  return 'low';
}

function buildDeterministicWhyItMatters(params: {
  catalyst: NewsCatalystType;
  sectors: readonly NewsSector[];
  relatedTickers: readonly TickerSymbol[];
  sourceCount: number;
  placementScope: NewsPlacementScope;
}): string {
  const sectorLabel = SECTOR_LABELS[params.sectors[0] ?? 'macro_policy'];
  const catalystLabel = CATALYST_LABELS[params.catalyst];
  const tickersText =
    params.relatedTickers.length > 0
      ? params.relatedTickers.slice(0, 3).join(' & ')
      : '';
  const outletText =
    params.sourceCount > 1
      ? `corroborated across ${params.sourceCount} outlets`
      : 'reported by a primary financial outlet';

  if (params.placementScope === 'both' && tickersText) {
    return `Systemic ${sectorLabel} ${catalystLabel.toLowerCase()} catalyst involving ${tickersText}, ${outletText} with potential sector-wide read-through.`;
  }
  if (tickersText) {
    return `Company-specific ${catalystLabel.toLowerCase()} catalyst for ${tickersText} (${sectorLabel}), ${outletText}.`;
  }
  return `${sectorLabel} ${catalystLabel.toLowerCase()} development ${outletText}; watch cross-asset rates and equity sensitivity.`;
}

function buildDeterministicSignalTrace(params: {
  sourceCount: number;
  sourceTier: 1 | 2;
  catalyst: NewsCatalystType;
  relatedTickers: readonly TickerSymbol[];
  isNoise: boolean;
}): string {
  const parts: string[] = [];
  if (params.sourceCount >= 2) {
    parts.push(`${params.sourceCount}-source convergence`);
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
    const bestTier: 1 | 2 = cluster.sources.some((s) => s.sourceTier === 1)
      ? 1
      : 2;
    const publishedAt = Math.max(...cluster.articles.map((a) => a.publishedAt));
    const summary =
      cluster.articles.find((a) => a.summary.trim().length > 0)?.summary ??
      primary.summary;

    const importanceScore = computeImportanceScore({
      sourceTier: bestTier,
      sourceCount: cluster.sources.length,
      catalyst: cluster.catalyst,
      relatedTickers: cluster.relatedTickers,
      publishedAt,
      nowSec,
      isNoise,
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

    const whyItMatters = buildDeterministicWhyItMatters({
      catalyst: cluster.catalyst,
      sectors: cluster.sectors,
      relatedTickers: cluster.relatedTickers,
      sourceCount: cluster.sources.length,
      placementScope,
    });

    const signalTrace = buildDeterministicSignalTrace({
      sourceCount: cluster.sources.length,
      sourceTier: bestTier,
      catalyst: cluster.catalyst,
      relatedTickers: cluster.relatedTickers,
      isNoise,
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

function deriveOverallTone(
  stories: readonly NewsStory[]
): MarketNewsBrief['overallTone'] {
  const sample = stories.filter((s) => s.placementScope !== 'stock_only').slice(0, 8);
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

/**
 * Synthesizes a deterministic MarketNewsBrief when Stage-2 LLM curation is off.
 */
export function buildMarketNewsBrief(
  stories: readonly NewsStory[],
  options: { nowSec?: number; isEstimated?: boolean } = {}
): MarketNewsBrief {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const marketStories = stories.filter((s) => s.placementScope !== 'stock_only');
  const top = (marketStories.length > 0 ? marketStories : stories).slice(0, 3);

  const bullets =
    top.length > 0
      ? top.map((s) => `${s.title} (${s.primarySource})`)
      : ['No major market catalysts detected in the current feed cycle.'];

  return MarketNewsBriefSchema.parse({
    overallTone: deriveOverallTone(stories),
    bullets,
    curationMode: options.isEstimated ? 'demo' : 'deterministic',
    modelLabel: null,
    updatedAt: nowSec,
  });
}

/**
 * Pure Stage-2 patch merger applying validated LLM curation metadata onto Stage-1 stories.
 */
export function applyLlmCurationPatches(
  stories: readonly NewsStory[],
  curation: LlmMarketCurationResponse,
  updatedAtSec = Math.floor(Date.now() / 1000)
): { stories: NewsStory[]; brief: MarketNewsBrief } {
  const patchById = new Map(
    curation.stories.map((patch) => [patch.clusterId, patch])
  );

  const mergedStories = stories.map((story) => {
    const patch = patchById.get(story.id);
    if (!patch) {
      return story;
    }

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

    const candidate = NewsStorySchema.safeParse({
      ...story,
      impactTier: patch.impactTier,
      whyItMatters: patch.whyItMatters,
      tone: patch.tone,
      sectors: nextSectors,
      relatedTickers: nextTickers,
      placementScope: nextPlacementScope,
      isSystemicPromotion: nextSystemicPromotion,
      isLlmEnriched: true,
    });

    return candidate.success ? candidate.data : story;
  });

  const sortedStories = [...mergedStories].sort((a, b) => {
    if (b.importanceScore !== a.importanceScore) {
      return b.importanceScore - a.importanceScore;
    }
    return b.publishedAt - a.publishedAt;
  });

  const brief = MarketNewsBriefSchema.parse({
    overallTone: curation.brief.overallTone,
    bullets: curation.brief.bullets,
    curationMode:
      curation.provider === 'gemini'
        ? 'llm_gemini'
        : 'llm_openai_compatible',
    modelLabel: curation.model,
    updatedAt: updatedAtSec,
  });

  return { stories: sortedStories, brief };
}
