import test from "node:test";
import assert from "node:assert/strict";
import {
  getActiveMagazineBreak,
  resolveMagazineFromPublicationName,
} from "../src/lib/breaks/magazines.ts";
import {
  detectAiringGapBreak,
  detectMangaPlusBreak,
  extractBreakSignalFromArticle,
  extractMangaPlusTitleId,
  matchArticleToWork,
  parseRssItems,
} from "../src/lib/breaks/parsers.ts";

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

  // Weekly Shonen Magazine (Wednesday): Jan 13, 2027 is New Year break
  const nyBreak = getActiveMagazineBreak(
    "weekly_shonen_magazine",
    new Date("2027-01-12T10:00:00Z")
  );
  assert.ok(nyBreak);
  assert.match(nyBreak.eventKey, /new-year/);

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

test("detectMangaPlusBreak catches multi-week break for weekly series and ignores regular 7-day cadence", () => {
  assert.equal(
    extractMangaPlusTitleId([
      { site: "Official Site", url: "https://one-piece.com" },
      { site: "MANGA Plus", url: "https://mangaplus.shueisha.co.jp/titles/100020" },
    ]),
    "100020"
  );

  const nowMs = Date.parse("2026-12-17T00:00:00Z");
  const nowSec = Math.floor(nowMs / 1000);

  // Regular 7-day schedule -> null
  assert.equal(
    detectMangaPlusBreak(
      {
        success: {
          titleDetailView: {
            nextTimeStamp: nowSec + 4 * 86400,
            lastChapterList: [
              { startTimeStamp: nowSec - 3 * 86400 },
              { startTimeStamp: nowSec - 10 * 86400 },
            ],
          },
        },
      },
      nowMs
    ),
    null
  );

  // 14-day break on a weekly series -> break detected with pausedUntil 24h before release
  const detected = detectMangaPlusBreak(
    {
      success: {
        titleDetailView: {
          nextTimeStamp: nowSec + 14 * 86400,
          nonAppearanceInfo: "Author break",
          lastChapterList: [
            { startTimeStamp: nowSec - 3 * 86400 },
            { startTimeStamp: nowSec - 10 * 86400 },
          ],
        },
      },
    },
    nowMs
  );
  assert.ok(detected);
  assert.match(detected.reason, /MANGA Plus/);

  // Same kind of break, checked when only 6 days of it are left
  const running = detectMangaPlusBreak(
    {
      success: {
        titleDetailView: {
          nextTimeStamp: nowSec + 6 * 86400,
          lastChapterList: [
            { startTimeStamp: nowSec - 8 * 86400 },
            { startTimeStamp: nowSec - 15 * 86400 },
          ],
        },
      },
    },
    nowMs
  );
  assert.ok(running);
});
