import type { PlannerFile } from "./planner-format.ts";
import { gymHeader } from "./planner-gym.ts";

import { DemoStore } from "./demo-store.ts";

const demo = process.argv.includes("--demo") ? new DemoStore() : null;
const repo = "https://api.github.com/repos/" + process.env.PLANNER_REPO;
const git = `${repo}/git`;
const mainRef = `${git}/refs/heads/main`;
type PlannerPath = "daily_planner.md" | "counter.csv" | "gym-visits.csv" | RelatedFile["path"];
export type RelatedFile = {
  path: "gym.csv" | "archive.md" | "gym-removed.jsonl";
  update: (previous: string | undefined) => string;
};
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export class GitHubError extends Error {
  constructor(readonly status: number) {
    super(`GitHub returned HTTP ${status}`);
  }
}

function fromBase64(value: string) {
  return Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));
}

function asBase64(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

async function github(url: string, token: string, init?: RequestInit) {
  if (demo) throw new Error("Demo cannot connect to GitHub");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    redirect: "manual",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Pocket-Planner",
    },
  });
  if (!response.ok) throw new GitHubError(response.status);
  return response.json();
}

export async function requirePrivateRepo(token: string) {
  const metadata = await github(repo, token) as { private: boolean };
  if (!metadata.private) throw new Error("Use a private repository for planner data");
}

export async function mainCommit(token: string): Promise<string> {
  if (demo) return demo.head;
  const { object } = await github(mainRef, token) as { object: { sha: string } };
  return object.sha;
}

export async function readFile(token: string, path: PlannerPath = "daily_planner.md", ref = "main"): Promise<PlannerFile> {
  if (demo) {
    const file = demo.get(path);
    if (!file) throw new GitHubError(404);
    return file;
  }
  const result = await github(`${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, token) as {
    content: string; sha: string; encoding?: string;
  };
  if (result.encoding === "none") throw new GitHubError(413);
  return { text: decoder.decode(fromBase64(result.content)), revision: result.sha };
}

export async function writeFile(token: string, text: string, revision: string | undefined, message: string,
  path: PlannerPath = "daily_planner.md"): Promise<PlannerFile> {
  if (demo) {
    if (demo.get(path)?.revision !== revision) throw new GitHubError(409);
    return demo.write(path, text);
  }
  const result = await github(`${repo}/contents/${path}`, token, {
    method: "PUT",
    body: JSON.stringify({ message, content: asBase64(encoder.encode(text)), sha: revision, branch: "main" }),
  }) as { content: { sha: string } };
  return { text, revision: result.content.sha };
}

async function readOptionalText(token: string, path: RelatedFile["path"], ref: string) {
  try {
    return (await readFile(token, path, ref)).text;
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) return undefined;
    throw error;
  }
}

export async function readGymHistory(token: string, ref = "main") {
  return (await readOptionalText(token, "gym.csv", ref)) ?? gymHeader;
}

export async function readRemovedExercises(token: string, ref = "main") {
  return (await readOptionalText(token, "gym-removed.jsonl", ref)) ?? "";
}

export async function writePlannerAndFiles(token: string, text: string, revision: string, message: string,
  ...related: RelatedFile[]): Promise<PlannerFile> {
  if (demo) {
    if (demo.get("daily_planner.md")?.revision !== revision) throw new GitHubError(409);
    const next = related.map(({ path, update }) => ({ path, text: update(demo.get(path)?.text) }));
    for (const item of next) demo.write(item.path, item.text);
    return demo.write("daily_planner.md", text);
  }
  const post = (path: string, body: unknown) => github(`${git}/${path}`, token, {
    method: "POST", body: JSON.stringify(body),
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    const parent = await mainCommit(token);
    const [base, planner, previous] = await Promise.all([
      github(`${git}/commits/${parent}`, token) as Promise<{ tree: { sha: string } }>,
      readFile(token, "daily_planner.md", parent),
      Promise.all(related.map(({ path }) => readOptionalText(token, path, parent))),
    ]);
    if (planner.revision !== revision) throw new GitHubError(409);

    // The planner and its history advance together in one commit.
    const tree = await post("trees", {
      base_tree: base.tree.sha,
      tree: [
        { path: "daily_planner.md", mode: "100644", type: "blob", content: text },
        ...related.map(({ path, update }, index) => ({
          path, mode: "100644", type: "blob", content: update(previous[index]),
        })),
      ],
    }) as { sha: string; tree: Array<{ path: string; sha: string }> };
    const updated = tree.tree.find(({ path }) => path === "daily_planner.md");
    if (!updated) throw new Error("The new tree is missing the planner file");
    const commit = await post("commits", { message, tree: tree.sha, parents: [parent] }) as { sha: string };
    try {
      await github(mainRef, token, { method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false }) });
      return { text, revision: updated.sha };
    } catch (error) {
      if (!(error instanceof GitHubError && [409, 422].includes(error.status)) || await mainCommit(token) === parent) throw error;
    }
  }
  throw new GitHubError(409);
}
