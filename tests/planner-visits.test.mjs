// Run with node --experimental-transform-types --test tests/planner-visits.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { gymVisits } from "../lib/planner-visits.ts";

test("a cached missing file cannot hide the first check-in or break retries", async (t) => {
  const missing = new Set();
  const commits = new Map([["initial", undefined]]);
  let head = "initial";
  let writes = 0;
  let conflict = false;
  function commit(csv) {
    head = `commit-${commits.size}`;
    commits.set(head, { sha: `blob-${head}`, content: Buffer.from(csv).toString("base64") });
  }

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/git/refs/heads/main")) return Response.json({ object: { sha: head } });
    assert.ok(pathname.endsWith("/contents/gym-visits.csv"));
    if (init.method === "PUT") {
      writes++;
      const body = JSON.parse(init.body);
      if (conflict) {
        conflict = false;
        commit("date\n2024-01-22\n2024-01-24\n");
      }
      if (body.sha !== commits.get(head)?.sha) return new Response(null, { status: 409 });
      commit(Buffer.from(body.content, "base64").toString());
      return Response.json({ content: commits.get(head) });
    }
    const ref = searchParams.get("ref");
    const file = commits.get(ref === "main" ? head : ref);
    if (!file || missing.has(url)) {
      missing.add(url);
      return new Response(null, { status: 404 });
    }
    return Response.json(file);
  });

  const edit = { date: "2024-01-24", attended: true };
  assert.deepEqual(await gymVisits("test"), []);
  assert.deepEqual(await gymVisits("test", edit), [edit.date]);
  assert.deepEqual(await gymVisits("test"), [edit.date]);
  assert.deepEqual(await gymVisits("test", edit), [edit.date]);
  assert.equal(writes, 1);

  conflict = true;
  assert.deepEqual(await gymVisits("test", { ...edit, attended: false }), ["2024-01-22"]);
  assert.deepEqual(await gymVisits("test"), ["2024-01-22"]);
  assert.equal(writes, 3);
});

test("an inaccessible branch is not an empty attendance history", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  await assert.rejects(gymVisits("test"), { status: 404 });
});
