import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWeeklyRanking,
  getEpisodesReleasedInWeek,
  getRankingScore,
} from "../src/lib/weeklyRanking.ts";

const DAY = 86400;
const week = { startSec: 100 * DAY, nowSec: 103 * DAY };
const fb = (user_id, work_id, episode_num, rating, extra = {}) => ({
  user_id,
  work_id,
  episode_num,
  rating,
  timestamp: "2026-12-29T10:00:00.000Z",
  ...extra,
});
const rank = (feedback, episodes = () => [5]) =>
  buildWeeklyRanking(feedback, episodes);

test("a single review counts less than the same rating from several people", () => {
  const list = rank([fb("a", "1", 5, 9), fb("a", "2", 5, 9), fb("b", "2", 5, 9)]);
  assert.deepEqual(list.map((e) => e.work_id), ["2", "1"]);
  assert.deepEqual(list.map((e) => e.average), [9, 9]);
  assert.ok(getRankingScore(18, 2) > getRankingScore(10, 1));
  assert.ok(getRankingScore(9, 1) > getRankingScore(16, 2));
});

test("only episodes of the current week are ranked, ranges included", () => {
  const list = rank([
    fb("a", "1", 4, 10),
    fb("b", "1", 3, 8, { episode_end: 5 }),
    fb("c", "1", 2, 6, { episodes: [2, 5] }),
    fb("d", "1", 1, 10, { episodes: [1, 6] }),
    fb("e", "1", 5, undefined),
  ]);
  assert.deepEqual(list.map((e) => [e.episode, e.count, e.average]), [[5, 2, 7]]);
});

test("a person counts once with the newest rating", () => {
  const [entry] = rank([
    fb("a", "1", 5, 8, { timestamp: "2026-12-30T10:00:00.000Z" }),
    fb("a", "1", 5, 3),
  ]);
  assert.deepEqual([entry.count, entry.average], [1, 8]);
});

test("release week respects its bounds and the personal dub shift", () => {
  const releases = [
    { episode: 8, at: 95 * DAY },
    { episode: 9, at: 102 * DAY },
    { episode: 10, at: 104 * DAY },
  ];
  assert.deepEqual(getEpisodesReleasedInWeek(releases, week), [9]);
  assert.deepEqual(
    getEpisodesReleasedInWeek(releases, week, { episodes: 3, days: 0 }),
    [6]
  );
  assert.deepEqual(
    getEpisodesReleasedInWeek(releases, week, { episodes: 0, days: 6 }),
    [8]
  );
});
