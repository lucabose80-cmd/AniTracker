import type { ExternalLinkItem } from "./types";

const INDEFINITE_PAUSE_UNTIL = "9999-12-31T23:59:59.999Z";

export interface ParsedFeedItem {
  title: string;
  link: string;
  description: string;
  pubDateMs: number | null;
  guid: string;
}

export interface BreakSignalResult {
  kind: "break" | "hiatus" | "delay";
  reasonDe: string;
  suggestedPausedUntil: string;
  confidence: "high" | "medium";
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripTagsAndClean(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTagContent(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const regex = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
    const match = regex.exec(block);
    if (match?.[1]) {
      return stripTagsAndClean(match[1]);
    }
  }
  return "";
}

function extractLink(block: string): string {
  const textLink = extractTagContent(block, ["link"]);
  if (textLink && /^https?:\/\//i.test(textLink)) {
    return textLink;
  }
  const atomHref =
    /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(
      block
    ) || /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (atomHref?.[1]) {
    return decodeXmlEntities(atomHref[1]).trim();
  }
  return "";
}

export function parseRssItems(xml: string): ParsedFeedItem[] {
  if (!xml || typeof xml !== "string") return [];
  const items: ParsedFeedItem[] = [];

  const rssItemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null = null;
  while ((match = rssItemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTagContent(block, ["title"]);
    const link = extractLink(block);
    const description = extractTagContent(block, [
      "description",
      "content:encoded",
      "summary",
    ]);
    const rawDate = extractTagContent(block, [
      "pubDate",
      "dc:date",
      "published",
      "updated",
    ]);
    const parsedMs = rawDate ? Date.parse(rawDate) : NaN;
    const guid =
      extractTagContent(block, ["guid", "id"]) || link || title;

    if (title) {
      items.push({
        title,
        link,
        description,
        pubDateMs: Number.isFinite(parsedMs) ? parsedMs : null,
        guid,
      });
    }
  }

  if (items.length > 0) {
    return items;
  }

  // Fallback: Atom <entry> feeds (e.g. Comic Natalie)
  const atomEntryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  while ((match = atomEntryRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTagContent(block, ["title"]);
    const link = extractLink(block);
    const description = extractTagContent(block, ["summary", "content"]);
    const rawDate = extractTagContent(block, ["published", "updated"]);
    const parsedMs = rawDate ? Date.parse(rawDate) : NaN;
    const guid = extractTagContent(block, ["id"]) || link || title;

    if (title) {
      items.push({
        title,
        link,
        description,
        pubDateMs: Number.isFinite(parsedMs) ? parsedMs : null,
        guid,
      });
    }
  }

  return items;
}

export function normalizeTitleForMatch(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function matchArticleToWork(
  articleText: string,
  work: {
    id: string;
    type: "ANIME" | "MANGA";
    titles: string[];
    nativeTitle?: string | null;
  }
): boolean {
  if (!articleText || !articleText.trim()) return false;

  const lowerRaw = articleText.toLowerCase();
  const hasEnAnime = /\banime\b/.test(lowerRaw);
  const hasEnManga = /\bmanga\b/.test(lowerRaw);
  const hasJaAnime = /アニメ|放送/.test(articleText);
  const hasJaManga = /マンガ|漫画|連載|コミック/.test(articleText);

  if (work.type === "MANGA" && (hasEnAnime || hasJaAnime) && !hasEnManga && !hasJaManga) {
    return false;
  }
  if (work.type === "ANIME" && (hasEnManga || hasJaManga) && !hasEnAnime && !hasJaAnime) {
    return false;
  }

  const normalizedArticle = normalizeTitleForMatch(articleText);

  for (const rawTitle of work.titles) {
    if (!rawTitle) continue;
    const normTitle = normalizeTitleForMatch(rawTitle);
    if (normTitle.length < 4) continue;
    const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(normTitle)}(?:$|\\s)`);
    if (pattern.test(normalizedArticle)) {
      return true;
    }
  }

  const nativeTrimmed = work.nativeTitle?.trim();
  if (nativeTrimmed && nativeTrimmed.length >= 3) {
    if (
      articleText.includes(`「${nativeTrimmed}」`) ||
      articleText.includes(nativeTrimmed)
    ) {
      return true;
    }
  }

  return false;
}

const MONTH_MAP: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sept: 8,
  sep: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

function buildPausedUntilDayBeforeUtc(
  monthZeroBased: number,
  dayOfMonth: number,
  refDateMs: number
): string | null {
  if (
    monthZeroBased < 0 ||
    monthZeroBased > 11 ||
    dayOfMonth < 1 ||
    dayOfMonth > 31
  ) {
    return null;
  }
  const ref = new Date(refDateMs);
  let year = ref.getUTCFullYear();
  const candidate = new Date(Date.UTC(year, monthZeroBased, dayOfMonth, 0, 0, 0));
  // If parsed calendar date is more than 60 days earlier than the article, assume next year
  if (candidate.getTime() < refDateMs - 60 * 86400 * 1000) {
    year += 1;
  }
  const returnUtc = new Date(
    Date.UTC(year, monthZeroBased, dayOfMonth, 0, 0, 0, 0)
  );
  returnUtc.setUTCDate(returnUtc.getUTCDate() - 1);
  returnUtc.setUTCHours(23, 59, 59, 999);
  return returnUtc.toISOString();
}

function formatDayMonthDe(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

function addDaysPausedUntilIso(baseMs: number, days: number): string {
  const target = new Date(baseMs + days * 86400 * 1000);
  target.setUTCHours(23, 59, 59, 999);
  return target.toISOString();
}

export function extractBreakSignalFromArticle(
  article: { title: string; description: string; pubDateMs: number | null },
  lang: "en" | "ja"
): BreakSignalResult | null {
  const title = (article.title || "").trim();
  const desc = (article.description || "").trim();
  const combined = `${title} ${desc}`.trim();
  const refMs = article.pubDateMs ?? Date.now();

  if (!title) return null;

  if (lang === "ja") {
    const isResumptionOnly =
      /(?:連載)?再開/.test(title) && !/休載|休止|延期/.test(title);
    if (isResumptionOnly) return null;

    const hasBreakKeyword =
      /休載|長期休載|延期|放送休止|配信延期|体調不良|療養/.test(title) ||
      (/休載|放送休止|配信延期/.test(desc) && !/再開/.test(title));
    if (!hasBreakKeyword) return null;

    const isHealth = /体調|病気|入院|療養|健康/.test(combined);
    const isDelay = /延期|放送休止|配信延期/.test(combined);
    const kind: "break" | "hiatus" | "delay" = isDelay
      ? "delay"
      : /長期|しばらく|当面/.test(combined)
      ? "hiatus"
      : "break";

    let suggestedPausedUntil = INDEFINITE_PAUSE_UNTIL;
    const jaDateMatch = /(\d{1,2})月(\d{1,2})日[^。]{0,18}(?:再開|発売|放送|配信)/.exec(
      combined
    );
    if (jaDateMatch) {
      const m = Number.parseInt(jaDateMatch[1], 10) - 1;
      const d = Number.parseInt(jaDateMatch[2], 10);
      const computed = buildPausedUntilDayBeforeUtc(m, d, refMs);
      if (computed) suggestedPausedUntil = computed;
    }

    const baseReason = isHealth
      ? "Pause gemeldet (Gesundheit / Autor)"
      : isDelay
      ? "Verschiebung gemeldet (Comic Natalie)"
      : "Pause / Hiatus gemeldet (Comic Natalie)";

    const dateSuffix =
      suggestedPausedUntil === INDEFINITE_PAUSE_UNTIL
        ? ""
        : ` (bis ${formatDayMonthDe(suggestedPausedUntil)})`;

    return {
      kind,
      reasonDe: `${baseReason}${dateSuffix}`,
      suggestedPausedUntil,
      confidence: jaDateMatch ? "high" : "medium",
    };
  }

  // English (ANN)
  const isResumptionOnly =
    /\b(resumes?|returns?\s+(?:from|after)|back\s+from\s+hiatus)\b/i.test(
      title
    ) && !/\b(goes\s+on\s+hiatus|enters?\s+hiatus|announces?\s+break)\b/i.test(title);
  if (isResumptionOnly) return null;

  const hasTitleBreak =
    /\b(hiatus|on\s+break|takes?\s+(?:a\s+)?break|announces?\s+(?:a\s+)?break|delayed?|delays|postponed?|postpones|suspended)\b/i.test(
      title
    );
  const hasCombinedBreak =
    hasTitleBreak ||
    (/\b(goes\s+on\s+hiatus|enters?\s+(?:extended\s+)?hiatus|takes?\s+hiatus|on\s+hiatus)\b/i.test(
      desc
    ) &&
      !/\bresumes?\b/i.test(title));

  if (!hasCombinedBreak) return null;

  const isHealth =
    /\b(health|illness|sick|hospital|hospitalized|recuperat|medical|surgery)\b/i.test(
      combined
    );
  const isDelay = /\b(delayed?|delays|postponed?|postpones|preempted)\b/i.test(
    title
  );

  let suggestedPausedUntil = INDEFINITE_PAUSE_UNTIL;
  let explicitDurationOrDate = false;

  const dateMatch =
    /\b(?:until|returns?\s+on|resumes?\s+on|back\s+on|returns?\s+in)\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\.?\s+(\d{1,2})\b/i.exec(
      combined
    );
  if (dateMatch) {
    const m = MONTH_MAP[dateMatch[1].toLowerCase()];
    const d = Number.parseInt(dateMatch[2], 10);
    const computed =
      m !== undefined ? buildPausedUntilDayBeforeUtc(m, d, refMs) : null;
    if (computed) {
      suggestedPausedUntil = computed;
      explicitDurationOrDate = true;
    }
  } else {
    const weekNumMatch =
      /\b(\d{1,2})[-\s]weeks?\s+(?:hiatus|break|delay|pause)\b/i.exec(
        combined
      );
    const twoWeekMatch = /\btwo[-\s]weeks?\s+(?:hiatus|break|delay)\b/i.test(
      combined
    );
    const oneWeekMatch = /\bone[-\s]week\s+(?:hiatus|break|delay)\b/i.test(
      combined
    );
    const monthMatch =
      /\b(\d{1,2})[-\s]months?\s+(?:hiatus|break|delay)\b/i.exec(combined);

    if (weekNumMatch) {
      const weeks = Math.max(1, Number.parseInt(weekNumMatch[1], 10));
      suggestedPausedUntil = addDaysPausedUntilIso(refMs, weeks * 7);
      explicitDurationOrDate = true;
    } else if (twoWeekMatch) {
      suggestedPausedUntil = addDaysPausedUntilIso(refMs, 14);
      explicitDurationOrDate = true;
    } else if (oneWeekMatch) {
      suggestedPausedUntil = addDaysPausedUntilIso(refMs, 7);
      explicitDurationOrDate = true;
    } else if (monthMatch) {
      const months = Math.max(1, Number.parseInt(monthMatch[1], 10));
      suggestedPausedUntil = addDaysPausedUntilIso(refMs, months * 30);
      explicitDurationOrDate = true;
    }
  }

  const kind: "break" | "hiatus" | "delay" = isDelay
    ? "delay"
    : /\bbreak\b/i.test(title) && !/\bhiatus\b/i.test(title)
    ? "break"
    : explicitDurationOrDate && !/\bindefinite|extended\b/i.test(combined)
    ? "break"
    : "hiatus";

  let reasonDe = isHealth
    ? "Pause gemeldet (Krankheit / Gesundheit)"
    : isDelay
    ? "Verschiebung gemeldet (ANN)"
    : "Pause / Hiatus gemeldet (ANN)";

  if (suggestedPausedUntil !== INDEFINITE_PAUSE_UNTIL) {
    reasonDe = `${reasonDe} · Rückkehr um ${formatDayMonthDe(
      suggestedPausedUntil
    )}`;
  }

  return {
    kind,
    reasonDe,
    suggestedPausedUntil,
    confidence: explicitDurationOrDate || hasTitleBreak ? "high" : "medium",
  };
}

export function extractMangaPlusTitleId(
  externalLinks?: ExternalLinkItem[] | null
): string | null {
  if (!Array.isArray(externalLinks)) return null;
  for (const link of externalLinks) {
    const url = link?.url || "";
    const match = /mangaplus\.shueisha\.co\.jp\/titles\/(\d+)/i.exec(url);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export interface AiringSlot {
  episode: number;
  airingAt: number;
}

const BREAK_GAP_DAYS = 10;
const MAX_ANIME_BREAK_DAYS = 60;

/**
 * Detects a skipped broadcast. The gap is measured from the previous episode, so a
 * two-week holiday break is still recognised when fewer than 10 days of it are left.
 */
export function detectAiringGapBreak(
  next: AiringSlot,
  past: AiringSlot[],
  nowSec: number
): { pausedUntilIso: string; eventKey: string; airDate: Date } | null {
  const daysUntilNext = (next.airingAt - nowSec) / 86400;
  // The pause ends 24h before the next episode
  if (daysUntilNext <= 1 || daysUntilNext > MAX_ANIME_BREAK_DAYS) return null;

  if (daysUntilNext <= BREAK_GAP_DAYS) {
    const aired = past
      .filter((slot) => slot.airingAt <= nowSec)
      .sort((a, b) => b.airingAt - a.airingAt);
    const previous = aired[0];
    if (!previous || previous.episode !== next.episode - 1) return null;

    const gapDays = (next.airingAt - previous.airingAt) / 86400;
    if (gapDays <= BREAK_GAP_DAYS || gapDays > MAX_ANIME_BREAK_DAYS) return null;

    // Without a weekly rhythm before the gap this is just the normal cadence
    const earlierGaps = aired
      .slice(1)
      .map((slot, i) => (aired[i].airingAt - slot.airingAt) / 86400)
      .sort((a, b) => a - b);
    if (earlierGaps.length === 0) return null;
    if (earlierGaps[Math.floor((earlierGaps.length - 1) / 2)] > 9.5) return null;
  }

  const airDate = new Date(next.airingAt * 1000);
  return {
    pausedUntilIso: new Date((next.airingAt - 86400) * 1000).toISOString(),
    eventKey: `anilist-ep-${next.episode}-${airDate.toISOString().slice(0, 10)}`,
    airDate,
  };
}

interface RawMangaPlusChapter {
  startTimeStamp?: number;
  start_time_stamp?: number;
}

interface RawMangaPlusChapterGroup {
  firstChapterList?: RawMangaPlusChapter[];
  first_chapter_list?: RawMangaPlusChapter[];
  lastChapterList?: RawMangaPlusChapter[];
  last_chapter_list?: RawMangaPlusChapter[];
}

interface RawMangaPlusDetail {
  success?: {
    titleDetailView?: {
      nextTimeStamp?: number;
      next_time_stamp?: number;
      nonAppearanceInfo?: string;
      non_appearance_info?: string;
      firstChapterList?: RawMangaPlusChapter[];
      first_chapter_list?: RawMangaPlusChapter[];
      lastChapterList?: RawMangaPlusChapter[];
      last_chapter_list?: RawMangaPlusChapter[];
      chapterListGroup?: RawMangaPlusChapterGroup[];
      chapter_list_group?: RawMangaPlusChapterGroup[];
    };
  };
}

export function detectMangaPlusBreak(
  detailJson: unknown,
  nowMs: number = Date.now()
): {
  nextReleaseSec: number;
  pausedUntilIso: string;
  reason: string;
  eventKey: string;
} | null {
  const view = (detailJson as RawMangaPlusDetail | null)?.success
    ?.titleDetailView;
  if (!view) return null;

  const nextSec = view.nextTimeStamp ?? view.next_time_stamp;
  if (typeof nextSec !== "number" || !Number.isFinite(nextSec) || nextSec <= 0) {
    return null;
  }

  const nowSec = Math.floor(nowMs / 1000);
  const diffDays = (nextSec - nowSec) / 86400;
  if (diffDays <= 1 || diffDays > 90) {
    return null;
  }

  const nonAppearance = (
    view.nonAppearanceInfo ??
    view.non_appearance_info ??
    ""
  ).trim();

  const chapterTimestamps: number[] = [];
  const collect = (list?: RawMangaPlusChapter[]) => {
    if (!Array.isArray(list)) return;
    for (const ch of list) {
      const ts = ch?.startTimeStamp ?? ch?.start_time_stamp;
      if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) {
        chapterTimestamps.push(ts);
      }
    }
  };
  collect(view.lastChapterList ?? view.last_chapter_list);
  collect(view.firstChapterList ?? view.first_chapter_list);
  const groups = view.chapterListGroup ?? view.chapter_list_group;
  if (Array.isArray(groups)) {
    for (const g of groups) {
      collect(g.lastChapterList ?? g.last_chapter_list);
      collect(g.firstChapterList ?? g.first_chapter_list);
    }
  }

  const uniqueSorted = [...new Set(chapterTimestamps)].sort((a, b) => b - a);
  // Measure from the latest chapter, so a break is also found while it is running
  const latestPastSec = uniqueSorted.find((ts) => ts <= nowSec);
  const gapDays =
    latestPastSec !== undefined ? (nextSec - latestPastSec) / 86400 : diffDays;
  if (Math.max(gapDays, diffDays) <= 10) {
    return null;
  }

  let looksWeekly = false;
  if (uniqueSorted.length >= 2) {
    const latestGapDays = (uniqueSorted[0] - uniqueSorted[1]) / 86400;
    looksWeekly = latestGapDays > 0 && latestGapDays <= 9.5;
  }

  const indicatesBreak =
    /break|hiatus|suspend|delay|holiday|休載|休み/i.test(nonAppearance) ||
    (nonAppearance.length > 0 &&
      !/biweekly|monthly|every\s+(two|2)\s+weeks/i.test(nonAppearance));

  if (!indicatesBreak && !looksWeekly) {
    return null;
  }

  // Pause ends 24h before next chapter so release day itself fires normally
  const pausedUntilDate = new Date((nextSec - 86400) * 1000);
  const nextDateObj = new Date(nextSec * 1000);
  const nextDayLabel = nextDateObj.toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
  const dateKey = nextDateObj.toISOString().slice(0, 10);

  return {
    nextReleaseSec: nextSec,
    pausedUntilIso: pausedUntilDate.toISOString(),
    reason: nonAppearance
      ? `MANGA Plus: Nächstes Kapitel am ${nextDayLabel} (${nonAppearance.slice(0, 60)})`
      : `MANGA Plus: Nächstes Kapitel am ${nextDayLabel}`,
    eventKey: `mangaplus-next-${dateKey}`,
  };
}
