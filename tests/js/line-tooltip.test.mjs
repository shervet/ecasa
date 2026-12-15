import assert from "node:assert/strict";
import { test } from "node:test";
import { nearestTimeIndex } from "../../web/js/charts.js";

test("nearest timestamp respects irregular intervals and gaps", () => {
  const xs = [0, 60, 600];
  assert.equal(nearestTimeIndex(xs, 72), 1); // index rounding would select 0
  assert.equal(nearestTimeIndex(xs, 500), 2);
  assert.equal(nearestTimeIndex(xs, -100), 0);
  assert.equal(nearestTimeIndex(xs, 900), 2);
  assert.equal(nearestTimeIndex(xs, 330), 1);
  assert.equal(nearestTimeIndex([], 1), -1);
  assert.equal(nearestTimeIndex([42], 100), 0);
});
