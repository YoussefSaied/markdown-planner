import type { Entry } from "./planner-format.ts";
import { exerciseParts } from "./planner-gym.ts";

// Order the main movements before accessories within each group.
// Equal priorities keep the order from the note.
const priorities = [
  /\b(?:bench|chest press|push ?ups?|dips?)\b/,
  /\b(?:(?:shoulder|overhead|military|arnold) press|ohp)\b/,
  /\b(?:triceps?|push ?downs?|lateral raises?|front raises?|pec deck|chest fl(?:y|ies|yes))\b/,

  /\b(?:pull ?downs?|pull ?ups?|chin ?ups?)\b/,
  /\brows?\b/,
  /\b(?:biceps?|hammer curls?|preacher curls?|face pulls?|rear delts?|reverse fl(?:y|ies|yes)|shrugs?)\b/,

  /\b(?:leg ?press|squats?|dead ?lifts?|rdl|lunges?|hip thrusts?)\b/,
  /\b(?:(?:leg|hamstring) ?curls?|leg ?extensions?|calf raises?|hip (?:abduction|adduction))\b/,
];

function priority(label: string) {
  const name = exerciseParts(label).exercise.toLowerCase().replace(/[\s_-]+/g, " ");
  const index = priorities.findIndex((pattern) => pattern.test(name));
  return index < 0 ? priorities.length : index;
}

// Sort only the view. Editing, removal and undo still use the original line.
export function orderGymExercises(entries: readonly Entry[]): Entry[] {
  const exercises = entries
    .filter((entry) => entry.kind === "text" && entry.editable)
    .map((entry) => ({ entry, rank: priority(entry.label) }))
    .sort((a, b) => a.rank - b.rank);
  let next = 0;
  return entries.map((entry) => entry.kind === "text" && entry.editable ? exercises[next++].entry : entry);
}
