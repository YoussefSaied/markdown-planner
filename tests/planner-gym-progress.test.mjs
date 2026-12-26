// Run with node --experimental-transform-types --test tests/*.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { exerciseProgress, gymChanges, gymStartingValues } from "../lib/planner-gym.ts";

const gym = (...lines) => "## gym\n\n" + lines.join("\n") + "\n";

test("uses the original previous value across edits on the same day and independent exercises", () => {
  const a = gym("Press 30", "Leg curl 12");
  const b = gym("Press 35", "Leg curl 15");
  const c = gym("Press 40", "Leg curl 15");
  const history = [...gymChanges(a, b), ...gymChanges(b, c)].reverse();
  const starts = gymStartingValues(c, history);
  assert.deepEqual(exerciseProgress(starts, "PRESS 40"), { first: "30", percent: 33.3 });
  assert.deepEqual(exerciseProgress(starts, "leg   curl 15"), { first: "12", percent: 25 });
  assert.deepEqual(exerciseProgress(starts, "Press 24"), { first: "30", percent: -20 });
});

test("one saved value starts at zero change and is the baseline during a pending edit", () => {
  const starts = gymStartingValues(gym("Row 20", "Lift 12,5 kg", "Pull 20 lb"), []);
  assert.deepEqual(exerciseProgress(starts, "Row 20"), { first: "20", percent: 0 });
  assert.equal(exerciseProgress(starts, "Row 25").percent, 25);
  assert.equal(exerciseProgress(starts, "Lift 15 KG").percent, 20);
  assert.equal(exerciseProgress(starts, "Pull 30 lbs").percent, 50);
  assert.equal(exerciseProgress(starts, "Pull 0 lb").percent, -100);
});

test("avoids comparisons for missing, duplicate, zero-baseline and incompatible values", () => {
  const starts = gymStartingValues(gym("Pull 0", "Row 25 kg", "Lift 7", "Lift 30"), []);
  for (const label of ["Pull 5", "Row 30 lb", "Row", "Row 30", "Lift 10", "New 10"]) {
    assert.equal(exerciseProgress(starts, label), undefined);
  }
});

test("an exercise restored from history still uses its first value", () => {
  const starts = gymStartingValues(gym("Pull 20"), gymChanges(gym("Row 40"), gym("Row 50")));
  assert.deepEqual(exerciseProgress(starts, "Row 50"), { first: "40", percent: 25 });
});
