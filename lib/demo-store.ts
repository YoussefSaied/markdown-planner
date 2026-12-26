import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { normalizePlannerDates, type PlannerFile } from "./planner-format.ts";

// Only instantiated by the loopback demo. No working copy or credentials.
export class DemoStore {
  private readonly files = new Map<string, PlannerFile>();
  head = "";

  constructor() {
    const example = readFileSync(new URL("../example.md", import.meta.url), "utf8");
    this.write("daily_planner.md", normalizePlannerDates(example));
  }

  get(path: string) {
    return this.files.get(path);
  }

  write(path: string, text: string) {
    this.head = randomBytes(20).toString("hex");
    const file = { text, revision: this.head };
    this.files.set(path, file);
    return file;
  }
}
