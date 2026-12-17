import { test } from "node:test";
import assert from "node:assert/strict";
import { sideStep } from "../src/lib/grade-math";

test("gradebook keys: ← and → change cell only from the edge of what is typed, and never past the grid", () => {
  const all = { start: 0, end: 2, length: 2 };
  assert.equal(sideStep("ArrowRight", all, 0, 3), 1, "a cell just arrived at is all selected");
  assert.equal(sideStep("ArrowLeft", all, 1, 3), 0);
  assert.equal(sideStep("ArrowRight", { start: 0, end: 0, length: 0 }, 1, 3), 2, "an empty cell");
  assert.equal(sideStep("ArrowRight", { start: 1, end: 1, length: 2 }, 0, 3), null, "the caret is inside the number");
  assert.equal(sideStep("ArrowLeft", { start: 2, end: 2, length: 2 }, 1, 3), null);
  assert.equal(sideStep("ArrowRight", { start: 2, end: 2, length: 2 }, 0, 3), 1);
  assert.equal(sideStep("ArrowLeft", { start: 0, end: 0, length: 2 }, 1, 3), 0);
  assert.equal(sideStep("ArrowRight", all, 2, 3), null, "the last column");
  assert.equal(sideStep("ArrowLeft", all, 0, 3), null, "the first column");
  assert.equal(sideStep("ArrowDown", all, 0, 3), null);
});
