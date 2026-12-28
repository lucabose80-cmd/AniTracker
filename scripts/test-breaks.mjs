import test from "node:test";
import assert from "node:assert/strict";
import {
  getActiveMagazineBreak,
  resolveMagazineFromPublicationName,
} from "../src/lib/breaks/magazines.ts";
import {
  detectAiringGapBreak,
  detectOverdueRelease,
  extractBreakSignalFromArticle,
  matchArticleToWork,
  parseRssItems,
} from "../src/lib/breaks/parsers.ts";
import {
  buildLiftedPauseSuggestion,
  withLiftedPauseSuggestion,
} from "../src/lib/breaks/liftedPause.ts";

test("resolveMagazineFromPublicationName resolves major JP weekly magazines across publishers", () => {
  assert.equal(
    resolveMagazineFromPublicationName("Shounen Jump (Weekly)")?.id,
    "weekly_shonen_jump"
  );
  assert.equal(
    resolveMagazineFromPublicationName("週刊少年マガジン")?.id,
    "weekly_shonen_magazine"
  );
  assert.equal(
    resolveMagazineFromPublicationName("Weekly Shōnen Magazine")?.publisher,
    "Kodansha"
  );
  assert.equal(
    resolveMagazineFromPublicationName("Shounen Sunday (Weekly)")?.id,
    "weekly_shonen_sunday"
  );
  assert.equal(
    resolveMagazineFromPublicationName("Shounen Champion (Weekly)")?.id,
    "weekly_shonen_champion"
  );
  assert.equal(
    resolveMagazineFromPublicationName("Young Jump")?.id,
    "weekly_young_jump"
  );
  assert.equal(
    resolveMagazineFromPublicationName("Morning (Kodansha)")?.id,
    "morning"
  );
});

test("resolveMagazineFromPublicationName resolves the romanised names MangaUpdates returns", () => {
  const expected = {
    "Shuukan Shounen Jump": "weekly_shonen_jump",
    "Shuukan Young Jump": "weekly_young_jump",
    "Shuukan Shounen Magazine": "weekly_shonen_magazine",
    "Shuukan Shounen Sunday": "weekly_shonen_sunday",
    "Shuukan Shounen Champion": "weekly_shonen_champion",
    "Shūkan Shōnen Jump": "weekly_shonen_jump",
  };
  for (const [name, id] of Object.entries(expected)) {
    assert.equal(resolveMagazineFromPublicationName(name)?.id, id, name);
  }
  for (const name of ["Shounen Jump +", "Tonari no Young Jump", "Morning Two", "Good! Afternoon"]) {
    assert.equal(resolveMagazineFromPublicationName(name), null, name);
  }
});

test("detectAiringGapBreak finds holiday gaps at any point and ignores normal cadence", () => {
  const sec = (iso) => Date.parse(iso) / 1000;
  const weekly = (lastIso, lastEp) =>
    [0, 1, 2, 3].map((i) => ({
      episode: lastEp - i,
      airingAt: sec(lastIso) - i * 7 * 86400,
    }));
  const next = { episode: 13, airingAt: sec("2027-01-05T14:00:00Z") };
  const past = weekly("2026-12-22T14:00:00Z", 12);

  // 13 days, 8 days and 2 days before the next episode
  for (const now of ["2026-12-23T14:00:00Z", "2026-12-28T14:00:00Z", "2027-01-03T14:00:00Z"]) {
    const found = detectAiringGapBreak(next, past, sec(now));
    assert.equal(found?.eventKey, "anilist-ep-13-2027-01-05", now);
    assert.equal(found?.pausedUntilIso, "2027-01-04T14:00:00.000Z");
  }
  // Pause is over 24h before the episode
  assert.equal(detectAiringGapBreak(next, past, sec("2027-01-04T20:00:00Z")), null);
  // Regular weekly episode
  assert.equal(
    detectAiringGapBreak(
      { episode: 13, airingAt: sec("2026-12-29T14:00:00Z") },
      past,
      sec("2026-12-23T14:00:00Z")
    ),
    null
  );
  // Fortnightly show
  const fortnightly = past.map((s, i) => ({ ...s, airingAt: past[0].airingAt - i * 14 * 86400 }));
  assert.equal(detectAiringGapBreak(next, fortnightly, sec("2026-12-28T14:00:00Z")), null);
  // Unknown history must not be guessed
  assert.equal(detectAiringGapBreak(next, [], sec("2026-12-28T14:00:00Z")), null);
});

test("resolveMagazineFromPublicationName rejects monthly and spin-off publications", () => {
  assert.equal(resolveMagazineFromPublicationName("Jump SQ."), null);
  assert.equal(resolveMagazineFromPublicationName("Shonen Jump+"), null);
  assert.equal(resolveMagazineFromPublicationName("Bessatsu Shonen Magazine"), null);
  assert.equal(resolveMagazineFromPublicationName("Monthly Shonen Magazine"), null);
  assert.equal(resolveMagazineFromPublicationName("Magazine Pocket"), null);
  assert.equal(resolveMagazineFromPublicationName("Afternoon"), null);
});

test("getActiveMagazineBreak detects Golden Week, Obon, Year-End, and New Year breaks accurately", () => {
  // Weekly Shonen Jump (Monday): Dec 28, 2026 is skipped year-end break
  const xmasBreak = getActiveMagazineBreak(
    "weekly_shonen_jump",
    new Date("2026-12-26T10:00:00Z")
  );
  assert.ok(xmasBreak);
  assert.match(xmasBreak.eventKey, /year-end/);

  assert.match(
    getActiveMagazineBreak("weekly_shonen_jump", new Date("2027-01-10T10:00:00Z")).eventKey,
    /new-year/
  );

  // Golden Week May 2027
  const gwBreak = getActiveMagazineBreak(
    "weekly_shonen_sunday",
    new Date("2027-05-03T10:00:00Z")
  );
  assert.ok(gwBreak);
  assert.match(gwBreak.eventKey, /golden-week/);

  // Obon August 2027
  const obonBreak = getActiveMagazineBreak(
    "weekly_shonen_champion",
    new Date("2027-08-12T10:00:00Z")
  );
  assert.ok(obonBreak);
  assert.match(obonBreak.eventKey, /obon/);

  // Normal week in October
  assert.equal(
    getActiveMagazineBreak("weekly_shonen_jump", new Date("2026-10-14T10:00:00Z")),
    null
  );
});

test("parseRssItems parses RSS CDATA/entities and Atom entries", () => {
  const rss = `<?xml version="1.0"?>
  <rss><channel>
    <item>
      <title><![CDATA[Under Ninja &amp; Creator Go on 4-Week Hiatus]]></title>
      <link>https://www.animenewsnetwork.com/news/2026-11-25/example</link>
      <description><![CDATA[<p>Creator takes break until &quot;January&quot;.</p>]]></description>
      <pubDate>Wed, 25 Nov 2026 12:00:00 +0000</pubDate>
      <guid>ann-123</guid>
    </item>
  </channel></rss>`;
  const rssItems = parseRssItems(rss);
  assert.equal(rssItems.length, 1);
  assert.equal(rssItems[0].title, "Under Ninja & Creator Go on 4-Week Hiatus");
  assert.equal(rssItems[0].guid, "ann-123");

  const atom = `<feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <title>「カグラバチ」しばらく休載</title>
      <link rel="alternate" href="https://natalie.mu/comic/news/676544" />
      <published>2026-06-17T08:00:00+09:00</published>
      <summary>体調不良のため休載。</summary>
    </entry>
  </feed>`;
  const atomItems = parseRssItems(atom);
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].link, "https://natalie.mu/comic/news/676544");
});

test("matchArticleToWork and extractBreakSignalFromArticle handle EN/JA breaks and avoid false matches", () => {
  const blueLockManga = {
    id: "106130",
    type: "MANGA",
    titles: ["Blue Lock", "BLUELOCK"],
    nativeTitle: "ブルーロック",
  };

  assert.equal(
    matchArticleToWork("Blue Lock Manga Goes on 2-Week Break Due to Illness", blueLockManga),
    true
  );
  // Explicit anime-only headline must NOT match Manga entry
  assert.equal(
    matchArticleToWork("Blue Lock TV Anime Episode 20 Delayed by 1 Week", blueLockManga),
    false
  );
  assert.equal(
    matchArticleToWork("「ブルーロック」体調不良のため休載", blueLockManga),
    true
  );

  const enSignal = extractBreakSignalFromArticle(
    {
      title: "Oblivion Battery Manga Goes on Hiatus, to Return on March 4",
      description: "Series takes a break.",
      pubDateMs: Date.parse("2026-12-14T10:00:00Z"),
    },
    "en"
  );
  assert.ok(enSignal);
  assert.match(enSignal.suggestedPausedUntil, /^2027-03-03T/);
  assert.equal(enSignal.confidence, "high");

  // Resumption headline should NOT produce a break signal
  assert.equal(
    extractBreakSignalFromArticle(
      {
        title: "Nippon Sangoku Manga Resumes After 6-Month Hiatus",
        description: "Returns this week.",
        pubDateMs: Date.parse("2026-12-15T10:00:00Z"),
      },
      "en"
    ),
    null
  );

  const jaSignal = extractBreakSignalFromArticle(
    {
      title: "「メダリスト」制作上の都合によりしばらく休載",
      description: "体調不良のため休載となります。",
      pubDateMs: Date.parse("2026-09-04T06:00:00Z"),
    },
    "ja"
  );
  assert.ok(jaSignal);
  assert.equal(jaSignal.suggestedPausedUntil, "9999-12-31T23:59:59.999Z");
});

test("winter breaks match the published issue dates of 2025/26 and 2026/27", () => {
  // Skipped issue days; the day itself must be covered
  const skipped = {
    weekly_shonen_jump: ["2026-12-28", "2027-01-11"],
    weekly_young_jump: ["2026-12-31"],
    weekly_shonen_magazine: ["2025-12-17", "2025-12-31", "2026-12-16", "2026-12-30"],
    weekly_shonen_sunday: ["2025-12-17", "2025-12-31", "2026-12-16", "2026-12-30"],
    morning: ["2026-12-17", "2026-12-31"],
    weekly_shonen_champion: ["2025-12-18", "2026-01-01", "2026-12-17", "2026-12-31"],
    weekly_young_magazine: ["2025-12-29", "2026-12-21", "2027-01-04"],
  };
  const published = {
    weekly_shonen_jump: ["2026-12-21", "2027-01-04"],
    weekly_young_jump: ["2026-12-24", "2027-01-07"],
    weekly_shonen_magazine: ["2025-12-24", "2026-01-14", "2026-12-23", "2027-01-06", "2027-01-13"],
    weekly_shonen_sunday: ["2025-12-24", "2026-12-23", "2027-01-06", "2027-01-13"],
    morning: ["2026-12-24", "2027-01-07", "2027-01-14"],
    weekly_shonen_champion: ["2025-12-25", "2026-12-24", "2027-01-07"],
    weekly_young_magazine: ["2025-12-22", "2026-12-28", "2027-01-18"],
  };
  const at = (id, day) => getActiveMagazineBreak(id, new Date(`${day}T10:00:00Z`));
  for (const [id, days] of Object.entries(skipped)) {
    for (const day of days) assert.ok(at(id, day), `${id} ${day} fehlt`);
  }
  for (const [id, days] of Object.entries(published)) {
    for (const day of days) assert.equal(at(id, day), null, `${id} ${day} erschien`);
  }
});

test("detectOverdueRelease reports stopped series and stays quiet on normal ones", () => {
  const now = Date.parse("2026-12-28T15:00:00Z");
  // Real MangaUpdates dates
  const stopped = ["2026-11-15", "2026-11-08", "2026-10-31", "2026-10-24", "2026-10-18", "2026-10-11", "2026-10-04", "2026-09-27"];
  assert.deepEqual(detectOverdueRelease(stopped, now), {
    lastReleaseDate: "2026-11-15",
    daysSince: 43,
    usualGapDays: 7,
  });
  const biweekly = ["2026-12-15", "2026-11-19", "2026-11-06", "2026-10-22", "2026-10-07", "2026-09-16", "2026-09-03", "2026-08-18"];
  const fortnightly = ["2026-12-26", "2026-12-17", "2026-12-01", "2026-11-15", "2026-10-24", "2026-10-11", "2026-09-25", "2026-09-11"];
  const abandoned = ["2024-08-19", "2024-07-30", "2024-07-24", "2024-07-16", "2024-07-07", "2024-06-30", "2024-06-22"];
  for (const dates of [biweekly, fortnightly, abandoned, stopped.slice(0, 4), []]) {
    assert.equal(detectOverdueRelease(dates, now), null);
  }
});

test("a lifted pause comes back as an open question that can restore it", () => {
  const nowMs = Date.parse("2026-12-28T12:00:00Z");
  const pause = {
    work_id: "7",
    paused: true,
    paused_until: "2027-01-10T22:59:59.999Z",
    reason: "Neujahrspause",
    source: "auto_magazine",
    auto: true,
    event_key: "wsj-2027-01",
  };
  const first = buildLiftedPauseSuggestion({ workId: "7", pause, nowMs });
  assert.equal(first.status, "pending");
  assert.equal(first.suggested_paused_until, pause.paused_until);
  assert.deepEqual(first.lifted_pause, pause);

  const second = buildLiftedPauseSuggestion({ workId: "7", pause, nowMs: nowMs + 1 });
  assert.notEqual(second.id, first.id);
  const other = { ...first, id: "news-1", source: "ann_rss" };
  assert.deepEqual(
    withLiftedPauseSuggestion([first, other], second).map((item) => item.id),
    [second.id, "news-1"]
  );
});

test("an expired pause is not asked about again", () => {
  assert.equal(
    buildLiftedPauseSuggestion({
      workId: "7",
      pause: { paused: true, paused_until: "2026-12-01T00:00:00.000Z" },
      nowMs: Date.parse("2026-12-28T12:00:00Z"),
    }),
    null
  );
});
