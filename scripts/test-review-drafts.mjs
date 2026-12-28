import test from "node:test";
import assert from "node:assert/strict";
import {
  applyDraftsToWork,
  getProgressTargets,
} from "../src/lib/reviewDrafts.ts";

const work = {
  work_id: "1",
  current_episode: 1,
  max_allowed: 5,
  open_count: 4,
  is_caught_up: false,
};
const draft = (episode_num, extra = {}) => ({
  work_id: "1",
  episode_num,
  ...extra,
});
const pick = (w, drafts) => {
  const r = applyDraftsToWork(w, drafts);
  return [r.next_episode, r.open_until, r.open_count, r.is_caught_up];
};

test("counts on through consecutive drafts until nothing is open", () => {
  assert.deepEqual(pick(work, []), [2, 5, 4, false]);
  assert.deepEqual(pick(work, [draft(2)]), [3, 5, 3, false]);
  assert.deepEqual(pick(work, [draft(2), draft(3)]), [4, 5, 2, false]);
  const all = applyDraftsToWork(work, [2, 3, 4, 5].map((n) => draft(n)));
  assert.equal(all.is_caught_up, true);
  assert.equal(all.drafted_count, 4);
});

test("understands ranges and multi-episode drafts", () => {
  assert.deepEqual(pick(work, [draft(2, { episode_end: 4 })]), [5, 5, 1, false]);
  assert.deepEqual(pick(work, [draft(3, { episodes: [2, 3] })]), [4, 5, 2, false]);
});

test("offers skipped chapters once the newest one is drafted", () => {
  assert.deepEqual(pick(work, [draft(5)]), [2, 4, 3, false]);
});

test("ignores drafts of other works and of older chapters", () => {
  assert.deepEqual(pick(work, [{ ...draft(4), work_id: "2" }]), [2, 5, 4, false]);
  assert.deepEqual(pick(work, [draft(1)]), [2, 5, 4, false]);
});

test("counts on without a known latest chapter and keeps caught-up works closed", () => {
  const unknown = { ...work, current_episode: 0, max_allowed: null };
  assert.deepEqual(pick(unknown, []), [1, null, 4, false]);
  assert.deepEqual(pick(unknown, [draft(10)]), [11, null, 4, false]);
  const done = { ...work, current_episode: 5, open_count: 0, is_caught_up: true };
  assert.equal(applyDraftsToWork(done, []).is_caught_up, true);
});

test("getProgressTargets writes the highest chapter once per work", () => {
  assert.deepEqual(
    getProgressTargets([
      { ...draft(4), updateProgress: true },
      { ...draft(2, { episode_end: 3 }), updateProgress: true },
      { ...draft(5), updateProgress: false },
      { ...draft(7), work_id: "2", updateProgress: true },
    ]),
    [["1", 4], ["2", 7]]
  );
});
