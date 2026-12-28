export interface MagazineInfo {
  id: string;
  displayName: string;
  publisher: string;
  releaseWeekday: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  /**
   * Skipped weeks around New Year. "jump": the last week of December and the second
   * week of January. "double": the week around New Year and the one two weeks earlier,
   * as double issues 2/3 and 4/5 cover them (checked for 2025/26 and 2026/27).
   */
  winterPattern: "jump" | "double";
  sourceUrl: string;
  aliases: string[];
}

export interface ActiveMagazineBreak {
  eventKey: string;
  label: string;
  reason: string;
  pausedUntilIso: string;
  sourceLabel: string;
  sourceUrl: string;
}

export const WEEKLY_MAGAZINES: MagazineInfo[] = [
  {
    id: "weekly_shonen_jump",
    displayName: "Weekly Shonen Jump",
    publisher: "Shueisha",
    releaseWeekday: 1,
    winterPattern: "jump",
    sourceUrl: "https://www.shonenjump.com/j/weeklyshonenjump/",
    aliases: [
      "weekly shonen jump",
      "shonen jump (weekly)",
      "weekly shounen jump",
      "shounen jump (weekly)",
      "wsj",
      "週刊少年ジャンプ",
    ],
  },
  {
    id: "weekly_young_jump",
    displayName: "Weekly Young Jump",
    publisher: "Shueisha",
    releaseWeekday: 4,
    winterPattern: "jump",
    sourceUrl: "https://youngjump.jp/",
    aliases: [
      "weekly young jump",
      "young jump",
      "young jump (weekly)",
      "週刊ヤングジャンプ",
    ],
  },
  {
    id: "weekly_shonen_magazine",
    displayName: "Weekly Shonen Magazine",
    publisher: "Kodansha",
    releaseWeekday: 3,
    winterPattern: "double",
    sourceUrl: "https://shonenmagazine.com/smaga/",
    aliases: [
      "weekly shonen magazine",
      "shonen magazine (weekly)",
      "weekly shounen magazine",
      "shounen magazine (weekly)",
      "週刊少年マガジン",
    ],
  },
  {
    id: "weekly_young_magazine",
    displayName: "Weekly Young Magazine",
    publisher: "Kodansha",
    releaseWeekday: 1,
    winterPattern: "double",
    sourceUrl: "https://magazine.yanmaga.jp/",
    aliases: [
      "weekly young magazine",
      "young magazine",
      "young magazine (weekly)",
      "週刊ヤングマガジン",
    ],
  },
  {
    id: "morning",
    displayName: "Weekly Morning",
    publisher: "Kodansha",
    releaseWeekday: 4,
    winterPattern: "double",
    sourceUrl: "https://morning.kodansha.co.jp/",
    aliases: [
      "weekly morning",
      "morning",
      "morning (kodansha)",
      "morning (weekly)",
      "モーニング",
      "週刊モーニング",
    ],
  },
  {
    id: "weekly_shonen_sunday",
    displayName: "Weekly Shonen Sunday",
    publisher: "Shogakukan",
    releaseWeekday: 3,
    winterPattern: "double",
    sourceUrl: "https://websunday.net/",
    aliases: [
      "weekly shonen sunday",
      "shonen sunday (weekly)",
      "weekly shounen sunday",
      "shounen sunday (weekly)",
      "週刊少年サンデー",
    ],
  },
  {
    id: "big_comic_spirits",
    displayName: "Big Comic Spirits",
    publisher: "Shogakukan",
    releaseWeekday: 1,
    winterPattern: "jump",
    sourceUrl: "https://bigcomicbros.net/magazines/spirits/",
    aliases: [
      "big comic spirits",
      "weekly big comic spirits",
      "big comic spirits (weekly)",
      "ビッグコミックスピリッツ",
      "週刊ビッグコミックスピリッツ",
    ],
  },
  {
    id: "weekly_shonen_champion",
    displayName: "Weekly Shonen Champion",
    publisher: "Akita Shoten",
    releaseWeekday: 4,
    winterPattern: "double",
    sourceUrl: "https://www.akitashoten.co.jp/w-champion",
    aliases: [
      "weekly shonen champion",
      "shonen champion (weekly)",
      "weekly shounen champion",
      "shounen champion (weekly)",
      "週刊少年チャンピオン",
    ],
  },
];

const EXCLUDED_MAGAZINE_TERMS = [
  "monthly",
  "bessatsu",
  "giga",
  "jump sq",
  "jumpsq",
  "jump+",
  "shonen jump+",
  "shounen jump+",
  "magazine pocket",
  "magapoke",
  "magazine r",
  "magazine edge",
  "sunday webry",
  "sunday gx",
  "young sunday",
  "ultra jump",
  "v jump",
  "v-jump",
  "morning two",
  "morning 2",
  "afternoon",
  "evening",
  "comic days",
  "big comic superior",
  "big comic original",
  "別冊",
  "月刊",
  "増刊",
  "ジャンプsq",
  "ジャンプ+",
  "マガジンポケット",
  "サンデーうぇぶり",
  "ウルトラジャンプ",
  "vジャンプ",
  "モーニング・ツー",
  "モーニングtwo",
  "アフタヌーン",
];

function normalizeMagazineString(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/shounen/g, "shonen")
    // MangaUpdates liefert romanisierte Namen wie "Shuukan Shounen Jump"
    .replace(/\bshuu?kan\b/g, "weekly")
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveMagazineFromPublicationName(
  rawName?: string | null
): MagazineInfo | null {
  if (!rawName || typeof rawName !== "string") return null;
  const norm = normalizeMagazineString(rawName);
  if (!norm) return null;

  for (const excluded of EXCLUDED_MAGAZINE_TERMS) {
    if (norm.includes(excluded)) {
      return null;
    }
  }

  for (const mag of WEEKLY_MAGAZINES) {
    for (const alias of mag.aliases) {
      const normAlias = normalizeMagazineString(alias);
      if (norm === normAlias || norm.startsWith(`${normAlias} (`)) {
        return mag;
      }
    }
  }

  return null;
}

function findWeekdayInUtcRange(
  startUtcMs: number,
  endUtcMs: number,
  targetWeekday: number
): Date | null {
  const cursor = new Date(startUtcMs);
  while (cursor.getTime() <= endUtcMs) {
    if (cursor.getUTCDay() === targetWeekday) {
      return new Date(cursor.getTime());
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return null;
}

export function getActiveMagazineBreak(
  magazineId: string,
  now: Date = new Date()
): ActiveMagazineBreak | null {
  const mag = WEEKLY_MAGAZINES.find((m) => m.id === magazineId);
  if (!mag) return null;

  const nowMs = now.getTime();
  const baseYear = now.getUTCFullYear();
  const isJump = mag.winterPattern === "jump";

  for (const year of [baseYear - 1, baseYear, baseYear + 1]) {
    const definitions: Array<{
      slug: string;
      eventYear: number;
      label: string;
      startMs: number;
      endMs: number;
      activateDaysBefore: number;
    }> = [
      {
        slug: "year-end",
        eventYear: year,
        label: "Weihnachts-/Jahresendpause",
        startMs: Date.UTC(year, 11, isJump ? 25 : 29),
        endMs: Date.UTC(year, 11, isJump ? 31 : 35),
        activateDaysBefore: 5,
      },
      isJump
        ? {
            slug: "new-year",
            eventYear: year,
            label: "Neujahrspause",
            startMs: Date.UTC(year, 0, 9),
            endMs: Date.UTC(year, 0, 15),
            activateDaysBefore: 4,
          }
        : {
            slug: "mid-december",
            eventYear: year,
            label: "Pause vor Weihnachten",
            startMs: Date.UTC(year, 11, 15),
            endMs: Date.UTC(year, 11, 21),
            activateDaysBefore: 5,
          },
      {
        slug: "golden-week",
        eventYear: year,
        label: "Golden-Week-Pause",
        startMs: Date.UTC(year, 4, 1, 0, 0, 0, 0),
        endMs: Date.UTC(year, 4, 7, 0, 0, 0, 0),
        activateDaysBefore: 5,
      },
      {
        slug: "obon",
        eventYear: year,
        label: "Obon-Pause",
        startMs: Date.UTC(year, 7, 11, 0, 0, 0, 0),
        endMs: Date.UTC(year, 7, 17, 0, 0, 0, 0),
        activateDaysBefore: 5,
      },
    ];

    for (const def of definitions) {
      const breakIssueDay = findWeekdayInUtcRange(
        def.startMs,
        def.endMs,
        mag.releaseWeekday
      );
      if (!breakIssueDay) continue;

      const activateMs =
        breakIssueDay.getTime() - def.activateDaysBefore * 86400 * 1000;
      const pausedUntilDate = new Date(breakIssueDay.getTime());
      pausedUntilDate.setUTCDate(pausedUntilDate.getUTCDate() + 1);
      pausedUntilDate.setUTCHours(23, 59, 59, 999);
      const pausedUntilMs = pausedUntilDate.getTime();

      if (nowMs >= activateMs && nowMs <= pausedUntilMs) {
        return {
          eventKey: `${mag.id}-${def.eventYear}-${def.slug}`,
          label: def.label,
          reason: `${mag.displayName}: ${def.label} (Doppelausgabe)`,
          pausedUntilIso: pausedUntilDate.toISOString(),
          sourceLabel: mag.displayName,
          sourceUrl: mag.sourceUrl,
        };
      }
    }
  }

  return null;
}
