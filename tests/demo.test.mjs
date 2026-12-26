import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";

test("demo signs in, edits the checklist, records a visit and rejects stale writes", {timeout:15000}, async t => {
  const allocator = createServer().listen(0, "127.0.0.1");
  await once(allocator, "listening");
  const { port } = allocator.address();
  await new Promise(resolve => allocator.close(resolve));
  const base = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, ["--experimental-transform-types", "server.ts", "--demo"], {
    env: {PORT: String(port)}, stdio: ["ignore","pipe","inherit"],
  });
  t.after(() => child.kill());
  let password;
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith("Temporary demo password: ")) password = line.split(" ").at(-1);
    if (line.startsWith("Planner listening on")) break;
  }
  assert.ok(password);
  const headers = {Origin: base, "Content-Type": "application/json"};
  const post = (route, data) => fetch(base + "/api/" + route, {method:"POST", headers, body:JSON.stringify(data)});
  const get = route => fetch(base + "/api/" + route, {headers});
  assert.equal((await get("planner")).status, 401);
  headers.Origin = "https://example.invalid";
  assert.equal((await post("session", {password})).status,403);
  headers.Origin = base;
  const {token} = await (await post("session", {password})).json();
  assert.ok(token);
  headers.Authorization = "Bearer " + token;
  const {file} = await (await get("planner")).json();
  assert.match(file.text,/\[ \] Mozzarella/);
  const edit = { kind:"raw", revision:file.revision, text:file.text.replace("[ ] Mozzarella", "[x] Mozzarella") };
  assert.equal((await post("planner", edit)).status,200);
  assert.equal((await post("planner", edit)).status,409);
  const current = (await (await get("planner")).json()).file;
  assert.match(current.text,/\[x\] Mozzarella/);
  assert.equal((await post("planner", {kind:"raw", revision:current.revision,
    text:current.text.replace("Bench press 60 kg","Bench press 65 kg")})).status,200);
  const history = await (await get("gym")).json();
  assert.equal(history.changes[0].exercise,"Bench press");
  const date = "2024-04-02";
  assert.equal((await post("gym-visits", {date, attended:true})).status,200);
  assert.deepEqual((await (await get("gym-visits")).json()).dates,[date]);
});
