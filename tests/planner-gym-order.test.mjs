import assert from "node:assert/strict";
import test from "node:test";
import { editPlannerTask, parsePlanner, removePlannerItem } from "../lib/planner-format.ts";
import { gymChanges, gymRemovals, restoreGymExercise } from "../lib/planner-gym.ts";
import { orderGymExercises } from "../lib/planner-gym-order.ts";

function entries(source) {
  return parsePlanner(source).find(({ title }) => title === "gym").entries;
}

test("orders the gym list by movement and puts major lifts before accessories", () => {
  const source = "## gym\n\nLeg curl 20\nRow 10\nLeg extension 25\nShoulder press 20\nLeg press 80\nLat pulldown 30\nBench 40\n";
  const original = entries(source);
  const rows = orderGymExercises(original);
  assert.deepEqual(rows.map((row) => row.label), [
    "Bench 40", "Shoulder press 20", "Lat pulldown 30", "Row 10",
    "Leg press 80", "Leg curl 20", "Leg extension 25",
  ]);
  assert.deepEqual(original, entries(source));
  assert.equal(rows[3], original[1]);
});

test("keeps ties and unrecognized names in source order, independent of weights", () => {
  const source = "## gym\n\nPlank\nHammer curl 35\nLateral raise 30\nCustom 4\nCalf raise 100\nPull-up 5\nChest press 12,5 kg\nSquat 50\n";
  assert.deepEqual(orderGymExercises(entries(source)).map((row) => row.label), [
    "Chest press 12,5 kg", "Lateral raise 30", "Pull-up 5", "Hammer curl 35",
    "Squat 50", "Calf raise 100", "Plank", "Custom 4",
  ]);
});

test("actions on a reordered exercise keep its details, original position and history", () => {
  const source = "## gym\n\nLeg press 80\nRow 20\n  > Wide grip\nBench 30\nLat pulldown 25\n";
  const row = orderGymExercises(entries(source))[2];
  assert.equal(row.label, "Row 20");
  assert.equal(row.details, "Wide grip");
  const edited = editPlannerTask(source, row.line, { ...row, label: "Row 22" });
  assert.equal(edited, source.replace("Row 20", "Row 22"));
  assert.deepEqual(gymChanges(source, edited).map(({ exercise }) => exercise), ["Row"]);
  const removed = removePlannerItem(source, row.line);
  const [item] = gymRemovals(source, removed);
  assert.equal(item.exercise, "Row");
  assert.equal(restoreGymExercise(removed, item), source);
});
