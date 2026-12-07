import {
  RawNewsArticleSchema,
  type NewsSourceTier,
  type RawNewsArticle,
} from '../schemas/news';

export interface FeedSourceMeta {
  sourceId: string;
  sourceName: string;
  sourceTier?: NewsSourceTier;
  feedCategoryHint?: string;
  explicitTickers?: string[];
  fallbackTimestampSec?: number;
}

const NAMED_ENTITIES: Record<string, string> = {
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
  mdash: '-',
  ndash: '-',
  hellip: '...',
};

/**
 * Decodes standard XML/HTML named and numeric character entities.
 */
export function decodeXmlEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (fullMatch, entity: string) => {
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        const codePoint = Number.parseInt(entity.slice(2), 16);
        if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return fullMatch;
          }
        }
        return fullMatch;
      }
      if (entity.startsWith('#')) {
        const codePoint = Number.parseInt(entity.slice(1), 10);
        if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return fullMatch;
          }
        }
        return fullMatch;
      }
      const mapped = NAMED_ENTITIES[entity.toLowerCase()];
      return mapped ?? fullMatch;
    }
  );
}

/**
 * Strips CDATA wrappers, HTML tags, and collapses whitespace into clean plain text.
 */
export function stripHtmlToPlainText(raw: string, maxLength?: number): string {
  if (!raw) {
    return '';
  }

  let text = raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ');

  // Decode entities first so escaped HTML like &lt;p&gt; is stripped cleanly
  text = decodeXmlEntities(text);
  text = text.replace(
    /<\/?(?:a|b|strong|em|i|u|s|span|code|small|sub|sup|mark)\b[^>]*>/gi,
    ''
  );
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeXmlEntities(text);
  text = text.replace(/\s+/g, ' ').trim();

  if (maxLength !== undefined && maxLength > 0 && text.length > maxLength) {
    return `${text.slice(0, Math.max(1, maxLength - 3)).trimEnd()}...`;
  }
  return text;
}

/**
 * Validates that a URL strictly uses http: or https: schemes (rejects javascript:, data:, etc.).
 */
export function sanitizeHttpUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  const cleaned = decodeXmlEntities(
    rawUrl.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  ).trim();
  if (!cleaned) {
    return null;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Parses RFC-2822 or ISO-8601 date strings into positive Unix seconds UTC.
 */
export function parseFeedTimestampSec(
  rawDate: string | undefined,
  fallbackSec?: number
): number {
  if (rawDate) {
    const cleaned = stripHtmlToPlainText(rawDate);
    if (cleaned) {
      const parsedMs = Date.parse(cleaned);
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        return Math.floor(parsedMs / 1000);
      }
    }
  }
  if (fallbackSec !== undefined && Number.isFinite(fallbackSec) && fallbackSec > 0) {
    return Math.floor(fallbackSec);
  }
  return Math.floor(Date.now() / 1000);
}

function extractTagContent(block: string, tagNames: readonly string[]): string | undefined {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = block.match(regex);
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return undefined;
}

function extractAtomLink(block: string): string | undefined {
  const linkTags = block.match(/<link\b[^>]*>/gi) ?? [];
  let fallbackHref: string | undefined;

  for (const tag of linkTags) {
    const hrefMatch = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const href = hrefMatch?.[1] ?? hrefMatch?.[2];
    if (!href) {
      continue;
    }
    const relMatch = tag.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? 'alternate').toLowerCase();
    if (rel === 'alternate') {
      return href;
    }
    if (!fallbackHref) {
      fallbackHref = href;
    }
  }

  if (fallbackHref) {
    return fallbackHref;
  }

  return extractTagContent(block, ['link', 'guid', 'id']);
}

function extractRssLink(block: string): string | undefined {
  const linkContent = extractTagContent(block, ['link']);
  if (linkContent) {
    const cleaned = stripHtmlToPlainText(linkContent);
    if (cleaned) {
      return cleaned;
    }
  }
  const guidContent = extractTagContent(block, ['guid']);
  if (guidContent) {
    return stripHtmlToPlainText(guidContent);
  }
  return extractAtomLink(block);
}

function computeStableHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Pure zero-DOM RSS 2.0 & Atom XML parser returning validated RawNewsArticle items.
 */
export function parseNewsFeedXml(
  xmlText: string,
  meta: FeedSourceMeta
): RawNewsArticle[] {
  if (!xmlText || !xmlText.trim()) {
    return [];
  }

  const articles: RawNewsArticle[] = [];
  const seenUrls = new Set<string>();
  const sourceTier = meta.sourceTier ?? 2;
  const feedCategoryHint = meta.feedCategoryHint ?? 'general';
  const explicitTickers = meta.explicitTickers ?? [];

  const rssItemBlocks = xmlText.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  const atomEntryBlocks =
    rssItemBlocks.length === 0
      ? xmlText.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? []
      : [];

  const isAtom = rssItemBlocks.length === 0 && atomEntryBlocks.length > 0;
  const blocks = isAtom ? atomEntryBlocks : rssItemBlocks;

  for (const block of blocks) {
    const rawTitle = extractTagContent(block, ['title']);
    const title = stripHtmlToPlainText(rawTitle ?? '', 240);
    if (!title) {
      continue;
    }

    const rawUrl = isAtom ? extractAtomLink(block) : extractRssLink(block);
    const url = sanitizeHttpUrl(rawUrl);
    if (!url || seenUrls.has(url)) {
      continue;
    }

    const rawSummary = extractTagContent(block, [
      'description',
      'summary',
      'content:encoded',
      'content',
    ]);
    const summary = stripHtmlToPlainText(rawSummary ?? '', 400);

    const rawDate = extractTagContent(block, [
      'pubDate',
      'published',
      'updated',
      'dc:date',
    ]);
    const publishedAt = parseFeedTimestampSec(
      rawDate,
      meta.fallbackTimestampSec
    );

    const rawId = extractTagContent(block, ['guid', 'id']);
    const idSeed = rawId ? stripHtmlToPlainText(rawId) : `${url}|${title}`;
    const id = `${meta.sourceId}_${computeStableHash(idSeed)}`;

    const parsed = RawNewsArticleSchema.safeParse({
      id,
      title,
      summary,
      url,
      sourceName: meta.sourceName,
      sourceId: meta.sourceId,
      sourceTier,
      publishedAt,
      explicitTickers,
      feedCategoryHint,
    });

    if (parsed.success) {
      seenUrls.add(url);
      articles.push(parsed.data);
    }
  }

  return articles;
}
