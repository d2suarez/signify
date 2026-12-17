import { test } from "node:test";
import assert from "node:assert/strict";
import { deskKey, levelKeys } from "../src/lib/desk-keys";

/** The grading screen's keys (gradebook plan step 2). */

const levels = (...points: number[]) => points.map((p) => ({ points: p }));

test("keys: a rubric level's key is its points when that can't be mistaken, else its place", () => {
  assert.deepEqual(levelKeys(levels(4, 3, 2, 1)), ["4", "3", "2", "1"]);
  assert.deepEqual(levelKeys(levels(5, 0)), ["5", "0"]);
  assert.deepEqual(levelKeys(levels(10, 5, 0)), ["1", "2", "3"], "10 takes two digits");
  assert.deepEqual(levelKeys(levels(2.5, 1)), ["1", "2"]);
  assert.deepEqual(levelKeys(levels(3, 3, 1)), ["1", "2", "3"], "two levels worth the same");
});

test("keys: letters, whatever Caps Lock does, and nothing for any other key", () => {
  assert.deepEqual(deskKey("n"), { do: "next" });
  assert.deepEqual(deskKey("N"), { do: "next" });
  assert.deepEqual(deskKey("x"), { do: "flag", flag: "exempt" });
  assert.deepEqual(deskKey("?"), { do: "help" });
  assert.deepEqual(deskKey("7"), { do: "level", key: "7" });
  for (const k of ["Enter", "Tab", " ", "Escape", "constructor", "z", "F5"]) assert.equal(deskKey(k), null, k);
});
