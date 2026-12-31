import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handleHook, statePaths } from "../plugins/pstack-codex/hooks/scripts/poteto-mode-state.mjs";

const script = path.resolve(import.meta.dirname, "../plugins/pstack-codex/skills/pp/scripts/run.mjs");

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pp session's "));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cwd = await fs.realpath(await fs.mkdir(path.join(root, "project"), { recursive: true }));
  const data = path.join(root, "private");
  const env = { ...process.env, CODEX_THREAD_ID: "trial", CODEX_SESSION_ID: "trial" };
  delete env.PLUGIN_DATA;
  const hook = (prompt, extra = {}) => handleHook(
    { hook_event_name: "UserPromptSubmit", session_id: env.CODEX_THREAD_ID, cwd, prompt, ...extra },
    { pluginData: data }
  );
  const args = [script, "--data", data];
  function exec(...argv) {
    return spawnSync(process.execPath, [...args, ...argv], { cwd, env, encoding: "utf8" });
  }
  function ok(...argv) {
    const r = exec(...argv);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  function refuses(...argv) {
    const r = exec(...argv);
    assert.notEqual(r.status, 0, r.stdout);
    return r.stderr;
  }
  const initial = await hook("$pp");
  return { root, cwd, env, data, hook, args, exec, ok, refuses, initial };
}

test("backlog imports open items once and writes completion back to the matching line", async t => {
  const { cwd, ok } = await fixture(t);
  const file = path.join(cwd, "todos.md");
  const initial = "# Backlog\n\n1. [ ] collect rows\n2. [x] already done\n3. [ ] write report\n";
  await fs.writeFile(file, initial);
  ok("start", "process backlog", "report verified");
  ok("backlog");
  ok("backlog");
  const status = ok("status");
  assert.deepEqual(status.ready, ["todo-1", "todo-3"]);
  assert.deepEqual(status.tasks.map(task => task.label), ["collect rows", "write report"]);
  ok("claim", "todo-1", "worker");
  ok("backlog");
  assert.deepEqual(ok("status").ready, ["todo-3"]);
  ok("complete", "todo-1", "worker", "rows verified");
  const updated = initial.replace("1. [ ]", "1. [x]");
  assert.equal(await fs.readFile(file, "utf8"), updated);
  await fs.appendFile(file, "4. [ ] publish report draft\n");
  ok("backlog");
  const synced = ok("status");
  assert.deepEqual(synced.ready, ["todo-3", "todo-4"]);
  assert.equal(synced.tasks.length, 3);
  assert.equal(synced.tasks.find(task => task.id === "todo-1").status, "done");
});

test("a duplicate backlog ID rejects the entire sync and preserves the source", async t => {
  const { cwd, ok, refuses } = await fixture(t);
  const file = path.join(cwd, "todos.md");
  const contents = "1. [ ] first\n2. [ ] second\n1. [ ] duplicate\n";
  await fs.writeFile(file, contents);
  ok("start", "process backlog", "all checked");
  assert.match(refuses("backlog"), /duplicate/i);
  assert.deepEqual(ok("status").ready, []);
  assert.equal(await fs.readFile(file, "utf8"), contents);
});

test("a reopened checkbox survives rejected commands and resume", async t => {
  const { cwd, ok, refuses } = await fixture(t);
  const file = path.join(cwd, "todos.md");
  const open = "1. [ ] review\n";
  await fs.writeFile(file, open);
  ok("start", "process", "checked");
  ok("backlog");
  ok("claim", "todo-1", "parent");
  ok("complete", "todo-1", "parent", "reviewed");
  ok("pause", "waiting", "recheck");
  await fs.writeFile(file, open);
  refuses("finish");
  ok("resume");
  refuses("backlog");
  assert.equal(await fs.readFile(file, "utf8"), open);
});
