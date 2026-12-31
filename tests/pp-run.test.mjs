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

test("activation is idle, a failed executable blocks finish and a fix requires fresh proof", async t => {
  const { ok, exec, refuses, cwd, data, initial } = await fixture(t);
  assert.match(initial.hookSpecificOutput.additionalContext, /run\.mjs/);
  assert.equal(ok("status").state, "empty");
  await assert.rejects(fs.stat(path.join(data, "poteto-mode", "runs")), { code: "ENOENT" });
  ok("start", "--independent", "fix totals", "correct sum", "no regressions");
  refuses("start", "another", "definition");
  const run = (code) => exec("verify", "1", "test/sum", "--", process.execPath, "-e",
    "console.log('UNSAVED-OUTPUT'); process.exit(" + code + ")");
  assert.equal(run(4).status, 1);
  const failed = ok("status");
  assert.equal(failed.checks[0].status, "fail");
  assert.equal(failed.checks[0].exit, 4);
  assert.match(refuses("finish"), /check 1/i);
  ok("check", "2", "pass", "existing tests");
  ok("change", "fixed boundary", "wrong sign", "sum.js");
  assert.ok(ok("status").checks.every(check => check.status === "pending"));
  assert.equal(run(0).status, 0);
  ok("check", "2", "pass", "regressions green");
  refuses("review", "self", "pass", "self audit");
  ok("review", "independent", "fail", "reviewer A found rounding bug");
  refuses("finish");
  refuses("review", "independent", "pass", "same revision");
  ok("change", "use cents", "rounding", "sum.js");
  assert.equal(run(0).status, 0);
  ok("check", "2", "pass", "suite passed");
  ok("review", "independent", "pass", "reviewer A retested cents");
  assert.equal(ok("finish").state, "done");
  refuses("check", "1", "fail", "late result");
  const log = exec("log").stdout;
  assert.match(log, /^ts\tphase\tdecision\twhy\tevidence\tresult\n/);
  assert.match(log, /exit 4/);
  assert.match(log, /rounding bug/);
  assert.doesNotMatch(log, /UNSAVED-OUTPUT|process\.exit/);
  assert.deepEqual(await fs.readdir(cwd), []);
});

test("delivery playbooks require independent review even without an explicit user flag", async t => {
  const { ok, refuses } = await fixture(t);
  refuses("start", "--playbook", "shiping", "ship changes", "verified");
  refuses("start", "--playbook", "shipping", "missing checks");
  refuses("start", "--indepedent", "wrong option", "verified");
  for (const name of ["shipping", "autopilot-full", "autopilot-stack"]) {
    const run = ok("start", "--playbook", name, "ship changes", "verified");
    assert.equal(run.independent, true);
    assert.equal(run.goal, "ship changes");
    ok("check", "1", "pass", "checked head");
    refuses("review", "self", "pass", "author");
    assert.match(refuses("finish"), /independent review pending/);
    ok("review", "independent", "pass", "reviewer verified head");
    assert.equal(ok("finish").state, "done");
  }
});

test("tightening review drops self approval, preserves checks and survives resume", async t => {
  const { ok, refuses } = await fixture(t);
  ok("start", "local change", "behavior");
  ok("check", "1", "pass", "observed behavior");
  ok("review", "self", "pass", "author inspected result");
  refuses("require-independent", "false");
  const strict = ok("require-independent");
  assert.equal(strict.independent, true);
  assert.equal(strict.review, null);
  assert.equal(strict.checks[0].status, "pass");
  assert.match(refuses("finish"), /independent review pending/);
  ok("review", "independent", "pass", "reviewer checked target");
  ok("pause", "waiting", "check state");
  refuses("require-independent");
  assert.equal(ok("resume").review, null);
  ok("check", "1", "pass", "rechecked");
  refuses("review", "self", "pass", "fallback");
  ok("review", "independent", "pass", "fresh review");
  assert.equal(ok("finish").state, "done");
  refuses("require-independent");
});

test("a current independent pass survives escalation, but new evidence and failures require fresh review", async t => {
  const { ok, refuses } = await fixture(t);
  ok("start", "verify package", "green suite");
  ok("check", "1", "pass", "first suite");
  const approved = ok("review", "independent", "pass", "reviewer verified package");
  assert.deepEqual(ok("require-independent").review, approved.review);
  assert.deepEqual(ok("require-independent").review, approved.review);
  assert.equal(ok("check", "1", "pass", "new suite").review, null);
  refuses("finish");
  ok("review", "independent", "pass", "updated evidence");
  assert.equal(ok("change", "alter package", "new target", "source").review, null);
  ok("check", "1", "pass", "latest suite");
  refuses("review", "self", "pass", "fallback");
  ok("review", "independent", "pass", "verified latest package");
  assert.equal(ok("finish").state, "done");
});

test("escalation cannot clear a failed self review", async t => {
  const { ok, refuses } = await fixture(t);
  ok("start", "verify package", "green suite");
  ok("check", "1", "pass", "suite");
  ok("review", "self", "fail", "missing files");
  assert.equal(ok("require-independent").review.status, "fail");
  refuses("review", "independent", "pass", "same revision");
  refuses("finish");
});

test("measurements keep the original baseline and block regressions and stale reviews", async t => {
  const { ok, refuses, exec } = await fixture(t);
  ok("start", "reduce latency", "all tests green");
  ok("baseline", "p95 ms, set A", "lower", "80", "65", "baseline.json");
  ok("baseline", "coverage %", "higher", "70", "improve", "before");
  refuses("baseline", "coverage %", "higher", "70", "72", "duplicate");
  refuses("baseline", "p95", "lower", "80", "100", "weaker target");
  refuses("measure", "1", "NaN", "absent");
  ok("check", "1", "pass", "test log");
  ok("measure", "1", "70", "first.json");
  ok("measure", "2", "70", "coverage");
  assert.match(refuses("finish"), /metric/i);
  ok("measure", "2", "71", "coverage");
  const result = ok("measure", "1", "64", "second.json");
  assert.equal(result.metrics[0].delta, -16);
  assert.equal(result.metrics[0].before, 80);
  ok("review", "self", "pass", "no delegate available, inspected timings");
  ok("measure", "1", "85", "regression");
  assert.equal(ok("status").review, null);
  refuses("finish");
  ok("change", "cache", "latency", "code");
  const after = ok("status");
  assert.equal(after.metrics[0].before, 80);
  assert.equal(after.metrics[0].status, "pending");
  assert.match(exec("log").stdout, /regression/);
});

test("resume and compaction point to the scoped record without injecting its content", async t => {
  const { ok, hook, env, refuses, data } = await fixture(t);
  ok("start", "PRIVATE GOAL", "run tests");
  ok("check", "1", "fail", "PRIVATE issue");
  ok("note", "PRIVATE retry", "test 1");
  for (const source of ["compact", "resume"]) {
    const context = (await hook("", { hook_event_name: "SessionStart", source })).hookSpecificOutput.additionalContext;
    assert.match(context, /run\.mjs.*status/);
    assert.doesNotMatch(context, /PRIVATE/);
    assert.equal(ok("status").next, "PRIVATE retry");
  }
  await hook("disable $pp");
  refuses("status");
  await hook("$pp");
  assert.equal(ok("status").checks[0].status, "fail");
  env.CODEX_THREAD_ID = env.CODEX_SESSION_ID = "other";
  refuses("status");
  await hook("$pp");
  assert.equal(ok("status").state, "empty");
  env.CODEX_THREAD_ID = env.CODEX_SESSION_ID = "trial";
  await fs.unlink(statePaths(data, "trial").receipt);
  refuses("status");
});

test("pause, start a different run, and resume by id without carrying completed results", async t => {
  const { ok, refuses } = await fixture(t);
  const first = ok("start", "first", "one");
  ok("check", "1", "pass", "old snapshot");
  ok("pause", "waiting for input", "check provider");
  refuses("finish");
  ok("start", "second", "two");
  refuses("resume", String(first.id));
  ok("check", "1", "pass", "verified");
  ok("review", "self", "pass", "no delegate, checked files");
  ok("finish");
  assert.equal(ok("list").length, 2);
  const resumed = ok("resume", String(first.id));
  assert.equal(resumed.goal, "first");
  assert.equal(resumed.checks[0].status, "pending");
  assert.equal(resumed.next, "check provider");
  refuses("finish");
});

test("a late verification cannot overwrite a newer revision or be replaced by a manual claim", async t => {
  const { ok, exec, refuses, args } = await fixture(t);
  ok("start", "keep current proof", "green tests");
  const result = exec("verify", "1", "test", "--", process.execPath, ...args, "change", "second edit", "fix", "next.js");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /stale/);
  const current = ok("status");
  assert.equal(current.revision, 2);
  assert.equal(current.checks[0].status, "pending");
  assert.match(refuses("check", "1", "pass", "override"), /verify/);
  assert.equal(exec("verify", "1", "missing program", "--", "pp-no-such-program").status, 1);
  assert.equal(ok("status").checks[0].status, "fail");
  refuses("finish");
});

test("a failed review is still open after pausing and resuming", async t => {
  const { ok, refuses } = await fixture(t);
  ok("start", "original", "condition");
  ok("check", "1", "pass", "test");
  ok("review", "independent", "fail", "regression");
  ok("pause", "awaiting input", "fix issue");
  ok("resume");
  ok("check", "1", "pass", "test");
  refuses("review", "independent", "pass", "no change");
  refuses("finish");
  ok("change", "corrected", "regression", "fix.patch");
  ok("check", "1", "pass", "test");
  refuses("review", "self", "pass", "skip");
  ok("review", "independent", "pass", "reviewed fix");
  assert.equal(ok("finish").state, "done");
});

test("real paths, scoped reads, TSV safety and guarded numbers", async t => {
  const { data, root, cwd, hook, ok, refuses, exec, env, args } = await fixture(t);
  const alias = path.join(root, "linked project");
  await fs.symlink(cwd, alias, "dir");
  await hook("$pp", { cwd: alias });
  assert.equal(ok("status").state, "empty");
  ok("start", "=1", "+test");
  const store = path.join(data, "poteto-mode", "runs");
  const [db] = await fs.readdir(store);
  const dbPath = path.join(store, db);
  const before = await fs.stat(dbPath);
  assert.equal(before.mode & 0o077, 0);
  assert.equal(ok("status").goal, "=1");
  assert.equal((await fs.stat(dbPath)).mtimeMs, before.mtimeMs);
  assert.equal(spawnSync(process.execPath, [...args, "status"], { cwd: root, env }).status, 2);
  for (const invalid of ["", " ", "0x1", "Infinity", "1e999", "1e-999", "9007199254740993", "1.0000000000000000001"]) {
    refuses("baseline", "speed", "higher", "1", invalid, "log");
  }
  refuses("check", "1", "pass", "two\nlines");
  ok("check", "1", "pass", "@file");
  const log = exec("log").stdout.trimEnd().split("\n");
  assert.ok(log.every(line => line.split("\t").length === 6));
  assert.match(log[1], /'=1/);
  assert.match(log[2], /'@file/);
  await fs.rename(dbPath, dbPath + ".old");
  await fs.symlink(dbPath + ".old", dbPath);
  refuses("status");
  refuses("start", "bad", "redirect");
});

test("blocked plugin writes use private temporary storage without forking the record", { skip: !process.getuid }, async t => {
  const { root, cwd, data, env, args, ok, refuses } = await fixture(t);
  const temp = await fs.realpath(await fs.mkdir(path.join(root, "scratch"), { recursive: true }));
  env.TMPDIR = temp;
  const restricted = spawnSync(process.execPath, [
    "--permission", "--allow-fs-read=*", "--allow-fs-write=" + temp,
    ...args, "start", "scope", "verify"
  ], { cwd, env, encoding: "utf8" });
  assert.equal(restricted.status, 0, restricted.stderr);
  assert.equal(JSON.parse(restricted.stdout).storage, "temporary");
  const [folder] = await fs.readdir(temp);
  const dir = path.join(temp, folder);
  assert.equal((await fs.stat(dir)).mode & 0o077, 0);
  assert.equal(ok("status").storage, "temporary");
  assert.equal(ok("check", "1", "pass", "result").seq, 2);
  refuses("start", "second", "test");
  await assert.rejects(fs.stat(path.join(data, "poteto-mode", "runs")), { code: "ENOENT" });
  await fs.chmod(dir, 0o755);
  assert.match(refuses("status"), /non-private/);
  await fs.rename(dir, dir + ".old");
  await fs.symlink(dir + ".old", dir);
  assert.match(refuses("status"), /non-private/);
  assert.deepEqual(await fs.readdir(cwd), []);
});

test("PP routes independent work to the bundled Swarm before implementation", async () => {
  const dir = path.dirname(script);
  const pp = await fs.readFile(path.resolve(dir, "../SKILL.md"), "utf8");
  const link = pp.match(/\[Swarm\]\(([^)]+)\)/);
  assert.ok(link && link.index > pp.indexOf("**Define done."));
  assert.ok(link.index < pp.indexOf("**Improve and test."));
  const swarm = await fs.readFile(path.resolve(dir, "..", link[1]), "utf8");
  assert.match(swarm, /^name: swarm$/m);
  assert.match(pp, /Only the parent writes the PP checkpoint/);
});

test("PP tracks dependencies and preserves exclusive claims across pause and resume", async t => {
  const { ok, refuses } = await fixture(t);
  ok("start", "ship report", "report verified");
  refuses("enqueue", "report", "assemble report", "data");
  ok("enqueue", "data", "collect rows");
  refuses("enqueue", "data", "replace rows");
  ok("enqueue", "copy", "write summary");
  ok("enqueue", "report", "assemble report", "data", "copy");
  assert.deepEqual(ok("status").ready, ["data", "copy"]);
  refuses("claim", "report", "parent");
  ok("claim", "data", "worker1");
  refuses("claim", "data", "worker2");
  refuses("release", "data", "worker2", "wrong owner");
  refuses("complete", "data", "worker2", "wrong owner");
  ok("pause", "waiting for source", "check worker");
  assert.deepEqual(ok("status").ready, []);
  refuses("claim", "copy", "parent");
  ok("resume");
  assert.deepEqual(ok("status").ready, ["copy"]);
  ok("release", "data", "worker1", "worker stopped");
  ok("claim", "data", "worker2");
  refuses("complete", "data", "worker1", "stale result");
  ok("complete", "data", "worker2", "rows.csv");
  refuses("claim", "report", "parent");
  ok("claim", "copy", "parent");
  ok("complete", "copy", "parent", "summary.md");
  assert.deepEqual(ok("status").ready, ["report"]);
  ok("claim", "report", "parent");
  assert.deepEqual(ok("status").ready, []);
  ok("check", "1", "pass", "report inspected");
  assert.match(refuses("finish"), /task report claimed/);
  ok("complete", "report", "parent", "report.md");
  refuses("claim", "report", "worker1");
  ok("check", "1", "pass", "report verified");
  ok("review", "self", "pass", "checked rows and summary");
  assert.equal(ok("finish").state, "done");
});

test("concurrent claims have a single winner and pending review tasks block review", async t => {
  const { execFile } = await import("node:child_process");
  const { ok, refuses, args, cwd, env } = await fixture(t);
  ok("start", "inspect", "inspection");
  ok("enqueue", "review", "inspect files");
  ok("check", "1", "pass", "files present");
  assert.match(refuses("review", "self", "pass", "premature"), /task review queued/);
  const results = await Promise.all(["one", "two"].map(owner => new Promise(resolve => {
    execFile(process.execPath, [...args, "claim", "review", owner], { cwd, env },
      (error, stdout, stderr) => resolve({ owner, error, stderr }));
  })));
  const winners = results.filter(r => !r.error);
  assert.equal(winners.length, 1);
  assert.match(results.find(r => r.error).stderr, /not ready/);
  assert.equal(ok("status").tasks[0].owner, winners[0].owner);
});

async function mergeFixture(t, conflict = false) {
  const { cwd, root, ok, refuses } = await fixture(t);
  function git(...args) {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  const file = path.join(cwd, "base.txt");
  git("init", "-b", "target");
  git("config", "user.name", "PP Test");
  git("config", "user.email", "pp@example.invalid");
  git("config", "commit.gpgSign", "false");
  git("config", "core.hooksPath", path.join(root, "empty-hooks"));
  await fs.writeFile(file, "base\n");
  git("add", "base.txt");
  git("commit", "-m", "base");
  git("switch", "-c", "worker");
  await fs.writeFile(path.join(cwd, conflict ? "base.txt" : "worker.txt"), "worker\n");
  git("add", ".");
  git("commit", "-m", "worker result");
  const sha = git("rev-parse", "HEAD");
  git("switch", "target");
  await fs.writeFile(file, "parent\n");
  git("commit", "-am", "parent result");
  const head = git("rev-parse", "HEAD");
  ok("start", "integrate worker", "combined changes verified");
  ok("enqueue", "api", "implement endpoint");
  ok("claim", "api", "worker1");
  const merge = ["merge", "api", "worker1", sha, "--", process.execPath, "-e"];
  async function preserved(content = "parent\n") {
    assert.equal(git("rev-parse", "HEAD"), head);
    assert.equal(git("branch", "--show-current"), "target");
    assert.equal(await fs.readFile(file, "utf8"), content);
    await assert.rejects(fs.stat(path.join(cwd, "worker.txt")), { code: "ENOENT" });
    assert.equal(ok("status").tasks[0].status, "claimed");
  }
  return { git, file, ok, refuses, merge, preserved, head, sha, root };
}

test("PP merges the tested combination only after a clean, successful retry", async t => {
  const { git, file, ok, refuses, merge, preserved, head, sha, root } = await mergeFixture(t);
  const marker = path.join(root, "verification-ran");
  const verify = `
    const fs = require("node:fs");
    const assert = require("node:assert/strict");
    assert.equal(fs.readFileSync("base.txt", "utf8"), "parent\\n");
    assert.equal(fs.readFileSync("worker.txt", "utf8"), "worker\\n");
    fs.writeFileSync(process.argv[1], "verified");
  `;
  await fs.writeFile(file, "local edit\n");
  refuses(...merge, verify, marker);
  await preserved("local edit\n");
  await assert.rejects(fs.stat(marker), { code: "ENOENT" });
  await fs.writeFile(file, "parent\n");
  refuses(...merge, verify + "process.exit(3)", marker);
  assert.equal(await fs.readFile(marker, "utf8"), "verified");
  await preserved();
  assert.equal(git("status", "--porcelain"), "");
  ok(...merge, verify, marker);
  assert.equal(git("rev-parse", "HEAD^1"), head);
  assert.equal(git("rev-parse", "HEAD^2"), sha);
  assert.equal(git("status", "--porcelain"), "");
  assert.equal(ok("status").tasks[0].status, "done");
});

test("PP leaves the target and claim intact after a merge conflict", async t => {
  const { git, refuses, merge, preserved } = await mergeFixture(t, true);
  refuses(...merge, "process.exit(0)");
  await preserved();
  assert.equal(git("status", "--porcelain"), "");
  assert.doesNotMatch(git("worktree", "list", "--porcelain"), /detached/);
});

test("auto-merge advances the project backlog while a blocked item stays open", async t => {
  const { git, file, ok, merge, refuses } = await mergeFixture(t);
  const todos = path.join(path.dirname(file), "todos.md");
  await fs.writeFile(todos, "1. [ ] endpoint\n2. [ ] docs\n");
  ok("backlog");
  ok("claim", "todo-2", "writer");
  ok("block", "todo-2", "writer", "waiting on endpoint");
  ok("claim", "todo-1", "worker");
  await fs.appendFile(todos, "3. [ ] integration\n");
  const result = ok("merge", "todo-1", "worker", ...merge.slice(3), "process.exit(0)");
  assert.deepEqual(result.ready, ["todo-3"]);
  assert.equal(await fs.readFile(todos, "utf8"), "1. [x] endpoint\n2. [ ] docs\n3. [ ] integration\n");
  assert.deepEqual(ok("unblock", "todo-2").ready, ["todo-2", "todo-3"]);
  assert.equal(git("rev-parse", "HEAD^2"), merge[3]);
  await fs.writeFile(todos, "1. [x] endpoint\n2. [ ] changed\n3. [ ] integration\n");
  refuses("claim", "todo-2", "writer");
});

test("stopping a hillclimb below target preserves the unmet condition across pickup", async t => {
  const { ok, refuses } = await fixture(t);
  ok("start", "reduce latency", "correct response");
  ok("baseline", "median ms", "lower", "80", "50", "fixed workload");
  ok("measure", "1", "60", "last worthwhile attempt");
  ok("check", "1", "pass", "valid response");
  refuses("finish");
  assert.equal(ok("pause", "marginal returns", "reassess remaining gap").state, "paused");
  refuses("finish");
  const resumed = ok("resume");
  assert.equal(resumed.metrics[0].target, 50);
  assert.equal(resumed.metrics[0].status, "pending");
  refuses("finish");
});
