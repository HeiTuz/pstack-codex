import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CLEANUP_CONCURRENCY,
  DEFAULT_TTL_MS,
  STATE_SCHEMA,
  classifyPrompt,
  collectExpired,
  handleHook,
  projectFingerprint,
  readActiveState,
  removeStateAndReceipt,
  statePaths,
} from "../plugins/pstack-codex/hooks/scripts/poteto-mode-state.mjs";
import { handleSubagentHook } from "../plugins/pstack-codex/hooks/scripts/poteto-subagent-context.mjs";
import { hookStatus } from "../plugins/pstack-codex/scripts/poteto-hook-status.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../plugins/pstack-codex");
const fixtureRoot = path.join(root, "../../tests/fixtures/hooks");

async function fixture(t) {
  const pluginData = await fs.mkdtemp(path.join(os.tmpdir(), "pstack-poteto-hooks-"));
  t.after(() => fs.rm(pluginData, { recursive: true, force: true }));
  const load = async (name) => JSON.parse(await fs.readFile(path.join(fixtureRoot, name), "utf8"));
  return { pluginData, load };
}

test("hook manifest uses current Codex events and exact Poteto matcher", async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(root, "hooks/hooks.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest.hooks).sort(), ["SessionEnd", "SessionStart", "SubagentStart", "UserPromptSubmit"]);
  assert.equal(manifest.hooks.SessionStart[0].matcher, "resume|compact");
  assert.equal(manifest.hooks.SubagentStart[0].matcher, "^pstack-poteto-agent$");
  assert.match(manifest.hooks.UserPromptSubmit[0].hooks[0].command, /\$PLUGIN_ROOT/);
  assert.equal("matcher" in manifest.hooks.UserPromptSubmit[0], false);
});

test("only a leading explicit invocation activates and the disable phrase is exact", () => {
  assert.equal(classifyPrompt("$poteto-mode build it"), "activate");
  assert.equal(classifyPrompt("  $poteto-mode\ncontinue"), "activate");
  assert.equal(classifyPrompt("disable $poteto-mode"), "disable");
  assert.equal(classifyPrompt("Disable $poteto-mode."), "disable");
  assert.equal(classifyPrompt("disable $poteto-mode now"), "inactive");
  assert.equal(classifyPrompt("please disable $poteto-mode"), "inactive");
  assert.equal(classifyPrompt("I mentioned $poteto-mode casually"), "inactive");
  assert.equal(classifyPrompt("`$poteto-mode` is the invocation"), "inactive");
  assert.equal(classifyPrompt("poteto mode please"), "inactive");
});

const skillPath = "/home/example/.codex/plugins/cache/heituz-pstack/pstack-codex/0.2.0/skills/poteto-mode/SKILL.md";
const linkedInvocation = `[$pstack-codex:poteto-mode](${skillPath})`;

test("Codex namespaced and linked skill invocations activate", () => {
  for (const prompt of [
    "$pstack-codex:poteto-mode",
    "  $pstack-codex:poteto-mode continue",
    linkedInvocation,
    `  ${linkedInvocation} fix all and continue with app dev`,
    `[$poteto-mode](${skillPath}) continue`,
    "[$pstack-codex:poteto-mode](/home/Example User/plugins/pstack/skills/poteto-mode/SKILL.md) continue",
  ]) assert.equal(classifyPrompt(prompt), "activate", prompt);
});

test("skill links reject casual, quoted, malformed, and wrong-skill invocations", () => {
  for (const prompt of [
    `please ${linkedInvocation}`,
    `> ${linkedInvocation}`,
    `\`${linkedInvocation}\``,
    `$pstack-codex:poteto-mode-extra continue`,
    `[$other:poteto-mode](${skillPath})`,
    `[$pstack-codex:other](${skillPath})`,
    `[$pstack-codex:poteto-mode](https://example.com/skills/poteto-mode/SKILL.md)`,
    `[$pstack-codex:poteto-mode](skills/poteto-mode/SKILL.md)`,
    `[$pstack-codex:poteto-mode](/plugins/skills/other/SKILL.md)`,
    `[$pstack-codex:poteto-mode](/plugins/../skills/poteto-mode/SKILL.md)`,
    `[$pstack-codex:poteto-mode](/plugins/skills/poteto-mode/SKILL.md?x=1)`,
    `[$pstack-codex:poteto-mode](/plugins/\n/skills/poteto-mode/SKILL.md)`,
    `${linkedInvocation}suffix`,
    `disable $pstack-codex:poteto-mode`,
    `disable ${linkedInvocation}`,
  ]) assert.equal(classifyPrompt(prompt), "inactive", prompt);
});

const ppPath = skillPath.replace("/skills/poteto-mode/", "/skills/pp/");
const ppLink = `[$pstack-codex:pp](${ppPath})`;

test("pp accepts only an explicit leading skill or a matching absolute skill link", () => {
  for (const prompt of [
    "$pp",
    "  $pp\n테스트도 완료해 줘",
    "$pstack-codex:pp verify the fix",
    "/persistent $pp",
    " /persistent  $pstack-codex:pp fix it",
    "/persistent " + ppLink,
    ppLink,
    `${ppLink} continue`,
    `[$pp](${ppPath})`,
    "[$pp](/home/Example User/skills/pp/SKILL.md) fix it",
  ]) assert.equal(classifyPrompt(prompt), "activate-pp", prompt);
  assert.equal(classifyPrompt("  disable $pp\n"), "disable-pp");
  for (const prompt of [
    "please $pp", "use $pstack-codex:pp", "pp", "$pp!", "$pp-now", "$pprint", "$PP", "$other:pp",
    "disable $pp now", "disable $pstack-codex:pp", `disable ${ppLink}`,
    ">$pp", "'$pp'", '"$pp"', "`$pp`", "\\$pp", "/goal $pp", "/persistent $poteto-mode",
    "/persistent$pp", "/persistent $ppp", "/persistent explain $pp", "/persistent\n$pp",
    `please ${ppLink}`, `> ${ppLink}`, `${ppLink}suffix`, `[$other:pp](${ppPath})`,
    `[$pp](${skillPath})`, `[$poteto-mode](${ppPath})`, "[$pp](skills/pp/SKILL.md)",
    "[$pp](https://example.org/skills/pp/SKILL.md)", "[$pp](/a/../skills/pp/SKILL.md)",
    "[$pp](/a//skills/pp/SKILL.md)", "[$pp](/a/skills/pp/SKILL.md?x=1)",
    "[$pp](/a/skills/pp/skill.md)", "[$pp](/a/\n/skills/pp/SKILL.md)",
  ]) assert.equal(classifyPrompt(prompt), "inactive", prompt);
});

test("pp persists only activation metadata and supplies both skills through compaction and resume", async (t) => {
  const { pluginData, load } = await fixture(t);
  const input = { ...await load("activate.json"), prompt: "$pp" };
  const targets = statePaths(pluginData, input.session_id);
  const scope = { pluginData, sessionId: input.session_id, cwd: input.cwd };
  const context = async (params, now) => {
    const output = await handleHook(params, { pluginData, now });
    assert.equal(output.hookSpecificOutput.hookEventName, params.hook_event_name);
    const text = output.hookSpecificOutput.additionalContext;
    assert.match(text, /Persistent Poteto/);
    assert.match(text, /\$pp\b/);
    assert.match(text, /\$poteto-mode\b/);
    assert.match(text, /Verify native Persistent mode separately/);
    assert.doesNotMatch(text, /secret-do-not-log/);
    assert.ok(text.length < 1200);
    return text;
  };
  assert.match(await context(input, 1_000), /Poteto sticky receipt/);
  assert.equal((await hookStatus({ ...scope, now: 1_500 })).mode, "pp");
  await context({ ...input, prompt: `${ppLink} secret-do-not-log` }, 2_000);
  const state = JSON.parse(await fs.readFile(targets.state, "utf8"));
  const receipt = JSON.parse(await fs.readFile(targets.receipt, "utf8"));
  assert.deepEqual(state, {
    schema: STATE_SCHEMA, active: true, mode: "pp", projectFingerprint: projectFingerprint(input.cwd),
    createdAt: new Date(1_000).toISOString(), updatedAt: new Date(2_000).toISOString(),
  });
  assert.deepEqual(receipt, {
    schema: STATE_SCHEMA, event: "UserPromptSubmit", mode: "pp", projectFingerprint: state.projectFingerprint,
    lastHookAt: new Date(2_000).toISOString(),
  });
  await context(await load("later-turn.json"), 3_000);
  for (const source of ["resume", "compact"]) {
    await context({ ...input, hook_event_name: "SessionStart", source }, 4_000);
  }
  assert.deepEqual(await readActiveState({ ...scope, now: 5_000 }), state);
  delete receipt.mode;
  await fs.writeFile(targets.receipt, JSON.stringify(receipt));
  assert.equal((await hookStatus({ ...scope, now: 5_000 })).reason, "trusted-hook-receipt-invalid");
});

test("pp restores only a change it made and never writes again on a reminder", async (t) => {
  const { pluginData, load } = await fixture(t);
  const input = await load("activate.json");
  const restore = { effort: "low", modelFingerprint: "a".repeat(64) };
  const calls = [];
  const nativeSetting = (_, request) => {
    calls.push(request);
    if (request?.restore) return { status: "restored" };
    if (request?.expected) return { status: "updated" };
    return calls.length === 1 ? { status: "ready", restore } : { status: "already" };
  };
  const step = (prompt) => handleHook({ ...input, prompt }, { pluginData, nativeSetting });
  assert.match((await step("$pp")).hookSpecificOutput.additionalContext, /confirmed native Persistent for future turns/);
  await step("continue");
  await handleHook({ ...input, hook_event_name: "SessionStart", source: "resume" }, { pluginData, nativeSetting });
  assert.deepEqual(calls, [undefined, { expected: restore }]);
  assert.match((await step("$pp")).hookSpecificOutput.additionalContext, /already selected/);
  assert.match((await step("disable $pp")).hookSpecificOutput.additionalContext, /confirmed restoration/);
  assert.deepEqual(calls, [undefined, { expected: restore }, undefined, { restore }]);
  await step("$pp");
  assert.match((await step("disable $pp")).hookSpecificOutput.additionalContext, /left alone/);
  assert.deepEqual(calls, [undefined, { expected: restore }, undefined, { restore }, undefined]);
  calls.length = 0;
  await step("$pp");
  assert.match((await step("$poteto-mode")).hookSpecificOutput.additionalContext, /confirmed restoration/);
  await step("disable $poteto-mode");
  assert.deepEqual(calls, [undefined, { expected: restore }, { restore }]);
});

test("pp warns about unavailable restoration and still clears local mode", async (t) => {
  const { pluginData, load } = await fixture(t);
  const input = await load("activate.json");
  const restore = { effort: "high", modelFingerprint: "a".repeat(64) };
  const targets = statePaths(pluginData, input.session_id);
  const nativeSetting = (_, request) => request ? {} : { status: "ready", restore };
  const initial = await handleHook({ ...input, prompt: "$pp" }, { pluginData, nativeSetting });
  assert.match(initial.hookSpecificOutput.additionalContext, /Previous effort saved/);
  const saved = await fs.readFile(targets.restore, "utf8");
  assert.deepEqual(JSON.parse(saved).restore, restore);
  for (const prompt of ["$poteto-mode", "$pp"]) {
    const other = await handleHook({ ...input, prompt, cwd: "/other" }, { pluginData, nativeSetting });
    assert.match(other.hookSpecificOutput.additionalContext, /different directory/);
    assert.equal(await fs.readFile(targets.restore, "utf8"), saved);
  }
  const off = await handleHook({ ...input, prompt: "disable $pp" }, { pluginData, nativeSetting: () => ({}) });
  assert.match(off.hookSpecificOutput.additionalContext, /Restoration.*could not be verified/);
  assert.equal(await handleHook({ ...input, prompt: "continue" }, { pluginData }), null);
  assert.equal(await fs.readFile(targets.restore, "utf8"), saved);
  const retry = await handleHook({ ...input, prompt: "disable $pp" }, { pluginData,
    nativeSetting: (_, request) => { assert.deepEqual(request, { restore }); return { status: "restored" }; } });
  assert.match(retry.hookSpecificOutput.additionalContext, /confirmed restoration/);
  await assert.rejects(fs.stat(targets.restore), { code: "ENOENT" });
});

test("saved ordinary sessions retain their original scope and reject unknown mode fields", async (t) => {
  const { pluginData, load } = await fixture(t);
  const input = await load("later-turn.json");
  const scope = { pluginData, sessionId: input.session_id, cwd: input.cwd, now: 1_500 };
  const paths = statePaths(pluginData, input.session_id);
  const timestamp = new Date(1_000).toISOString();
  const fingerprint = projectFingerprint(input.cwd);
  const state = {
    schema: 1, active: true, createdAt: timestamp, updatedAt: timestamp, projectFingerprint: fingerprint,
  };
  const receipt = { schema: 1, event: "UserPromptSubmit", projectFingerprint: fingerprint, lastHookAt: timestamp };
  for (const [file, data] of [[paths.state, state], [paths.receipt, receipt]]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(data));
  }
  assert.deepEqual(await hookStatus(scope), {
    status: "active", reason: "trusted-hook-receipt-present", lastHookAt: timestamp,
  });
  const current = await handleHook(input, scope);
  assert.match(current.hookSpecificOutput.additionalContext, /Poteto Mode is active/);
  assert.doesNotMatch(current.hookSpecificOutput.additionalContext, /\$pp\b/);
  await fs.writeFile(paths.state, JSON.stringify({ ...state, mode: "unrecognized" }));
  assert.equal(await handleHook(input, scope), null);
  assert.equal((await hookStatus(scope)).status, "current-turn-only");
});

test("pp and ordinary Poteto can switch modes and opt out independently", async (t) => {
  const { pluginData, load } = await fixture(t);
  const input = await load("activate.json");
  const targets = statePaths(pluginData, input.session_id);
  const step = (prompt) => handleHook({ ...input, prompt }, { pluginData });
  await step("$poteto-mode");
  const original = await fs.readFile(targets.state, "utf8");
  const normal = await step("disable $pp");
  assert.match(normal.hookSpecificOutput.additionalContext, /Poteto Mode is active/);
  assert.equal(await fs.readFile(targets.state, "utf8"), original);
  await step("$pp fix it");
  await step("$poteto-mode");
  const restored = JSON.parse(await fs.readFile(targets.state, "utf8"));
  assert.equal(restored.createdAt, JSON.parse(original).createdAt);
  assert.equal(restored.mode, undefined);
  assert.equal(JSON.parse(await fs.readFile(targets.receipt, "utf8")).mode, undefined);
  assert.doesNotMatch((await step("continue")).hookSpecificOutput.additionalContext, /\$pp\b/);
  await step("$pp");
  await step("$pp again");
  assert.match((await step("disable $pp")).hookSpecificOutput.additionalContext, /Ordinary Poteto Mode remains active/);
  assert.match((await step("continue")).hookSpecificOutput.additionalContext, /Poteto Mode is active/);
  await step("disable $poteto-mode");
  for (const phrase of ["disable $pp", "disable $poteto-mode"]) {
    await step("$pp");
    assert.match((await step(phrase)).hookSpecificOutput.additionalContext, /hook cleared Persistent Poteto/);
    for (const target of [targets.state, targets.receipt]) await assert.rejects(fs.stat(target), { code: "ENOENT" });
    assert.equal(await step("continue"), null);
    assert.equal(await handleSubagentHook(await load("poteto-subagent.json"), { pluginData, pluginRoot: root }), null);
  }
});

test("pp stays scoped to the session, project, TTL and dedicated Poteto delegate", async (t) => {
  const { pluginData, load } = await fixture(t);
  const input = { ...await load("activate.json"), prompt: "$pp" };
  await handleHook(input, { pluginData, now: 1_000 });
  for (const override of [{ session_id: "other" }, { cwd: "/workspace/project-b" }]) {
    for (const prompt of ["continue", "disable $pp", "disable $poteto-mode"]) {
      assert.equal(await handleHook({ ...input, ...override, prompt }, { pluginData, now: 1_500 }), null);
    }
  }
  const delegate = await load("poteto-subagent.json");
  const opts = { pluginData, pluginRoot: root, now: 2_000 };
  const output = await handleSubagentHook(delegate, opts);
  assert.match(output.hookSpecificOutput.additionalContext, /Poteto agent prompt/);
  assert.doesNotMatch(output.hookSpecificOutput.additionalContext, /\$pp\b/);
  assert.equal(await handleSubagentHook(await load("generic-subagent.json"), opts), null);
  const later = await load("later-turn.json");
  assert.match((await handleHook(later, { pluginData, now: 1_000 + DEFAULT_TTL_MS }))
    .hookSpecificOutput.additionalContext, /\$pp\b/);
  const expired = 1_001 + DEFAULT_TTL_MS;
  assert.equal(await handleSubagentHook(delegate, { ...opts, now: expired }), null);
  assert.equal(await handleHook(later, { pluginData, now: expired }), null);
  await handleHook({ ...input, hook_event_name: "SessionEnd" }, { pluginData, now: expired });
  await assert.rejects(fs.stat(statePaths(pluginData, input.session_id).receipt), { code: "ENOENT" });
});

test("linked activation persists through a later turn and exact opt-out", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = { ...await load("activate.json"), prompt: `${linkedInvocation} continue` };
  const receipt = await handleHook(activation, { pluginData, now: 1_000 });
  assert.match(receipt?.hookSpecificOutput.additionalContext ?? "", /Poteto sticky receipt/);
  assert.equal((await hookStatus({ pluginData, sessionId: activation.session_id, cwd: activation.cwd, now: 1_500 })).status, "active");
  const later = await handleHook({ ...activation, prompt: "continue" }, { pluginData, now: 2_000 });
  assert.match(later?.hookSpecificOutput.additionalContext ?? "", /active for this session/);
  await handleHook({ ...activation, prompt: "disable $poteto-mode" }, { pluginData, now: 3_000 });
  assert.equal(await handleHook({ ...activation, prompt: "continue" }, { pluginData, now: 4_000 }), null);
});

test("activation is session isolated and later turns survive resume and compaction", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  const receipt = await handleHook(activation, { pluginData, now: 1_000 });
  assert.match(receipt.hookSpecificOutput.additionalContext, /sticky receipt/);

  const later = await handleHook(await load("later-turn.json"), { pluginData, now: 2_000 });
  assert.match(later.hookSpecificOutput.additionalContext, /active for this session/);
  const concurrent = await handleHook({ ...activation, session_id: "thr_other", prompt: "continue" }, { pluginData, now: 2_000 });
  assert.equal(concurrent, null);

  const compactContinuation = await handleHook({
    ...activation,
    hook_event_name: "SessionStart",
    source: "compact",
  }, { pluginData, now: 3_000 });
  assert.match(compactContinuation.hookSpecificOutput.additionalContext, /active for this resumed or compacted session/);
  assert.equal((compactContinuation.hookSpecificOutput.additionalContext.match(/Poteto Mode/g) ?? []).length, 1);

  const resumed = await handleHook({
    ...activation,
    hook_event_name: "SessionStart",
    source: "resume",
  }, { pluginData, now: 4_000 });
  assert.match(resumed.hookSpecificOutput.additionalContext, /active for this resumed/);
});

test("concurrent activation writes remain atomic and task-local", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  const inputs = Array.from({ length: 30 }, (_, index) => ({
    ...activation,
    session_id: `thr_concurrent_${index % 3}`,
    turn_id: `turn_${index}`,
  }));
  await Promise.all(inputs.map((input, index) => handleHook(input, { pluginData, now: 10_000 + index })));
  for (let index = 0; index < 3; index += 1) {
    const targets = statePaths(pluginData, `thr_concurrent_${index}`);
    const state = JSON.parse(await fs.readFile(targets.state, "utf8"));
    assert.equal(state.schema, STATE_SCHEMA);
    assert.equal(state.active, true);
  }
  const files = await fs.readdir(path.join(pluginData, "poteto-mode/sessions"));
  assert.equal(files.some((name) => name.endsWith(".tmp")), false);
});

test("explicit opt-out removes this session and its delegate context", async (t) => {
  const { pluginData, load } = await fixture(t);
  await handleHook(await load("activate.json"), { pluginData, now: 1_000 });
  await handleHook(await load("disable.json"), { pluginData, now: 2_000 });
  assert.equal(await handleHook(await load("later-turn.json"), { pluginData, now: 3_000 }), null);
  assert.equal(await handleSubagentHook(await load("poteto-subagent.json"), {
    pluginData,
    pluginRoot: root,
    now: 3_000,
  }), null);
});

test("opt-out removes authority state before its ancillary receipt and propagates failure", async () => {
  const removed = [];
  const failure = Object.assign(new Error("receipt unavailable"), { code: "EIO" });
  await assert.rejects(
    removeStateAndReceipt({ state: "authority.json", receipt: "receipt.json" }, async (target) => {
      removed.push(target);
      if (target === "receipt.json") throw failure;
    }),
    failure,
  );
  assert.deepEqual(removed, ["authority.json", "receipt.json"]);
});

test("only the exact Poteto delegate receives portable context", async (t) => {
  const { pluginData, load } = await fixture(t);
  await handleHook(await load("activate.json"), { pluginData, now: 1_000 });
  const generic = await handleSubagentHook(await load("generic-subagent.json"), { pluginData, pluginRoot: root, now: 2_000 });
  assert.equal(generic, null);
  const poteto = await handleSubagentHook(await load("poteto-subagent.json"), { pluginData, pluginRoot: root, now: 2_000 });
  assert.match(poteto.hookSpecificOutput.additionalContext, /Poteto agent prompt/);
  assert.match(poteto.hookSpecificOutput.additionalContext, /Do not infer write/);
});

test("session end is advisory and keeps resumable state", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  await handleHook(activation, { pluginData, now: 1_000 });
  await handleHook({ ...activation, hook_event_name: "SessionEnd", reason: "other" }, { pluginData, now: 2_000 });
  const resumed = await handleHook({ ...activation, prompt: "continue after resume" }, { pluginData, now: 3_000 });
  assert.match(resumed.hookSpecificOutput.additionalContext, /active for this session/);
});

test("malformed identifiers fail closed while unusual safe identities are hashed", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  assert.equal(await handleHook({ ...activation, session_id: "" }, { pluginData }), null);
  assert.equal(await handleHook({ ...activation, session_id: "x".repeat(513) }, { pluginData }), null);
  assert.equal(await handleHook({ ...activation, cwd: "bad\0cwd" }, { pluginData }), null);
  await handleHook({ ...activation, session_id: "../../unexpected/new:id" }, { pluginData, now: 1_000 });
  const targets = statePaths(pluginData, "../../unexpected/new:id");
  assert.match(targets.state, /[a-f0-9]{64}\.json$/);
  assert.equal(path.dirname(targets.state), path.join(pluginData, "poteto-mode/sessions"));
  assert.equal((await readActiveState({ pluginData, sessionId: "../../unexpected/new:id", cwd: activation.cwd, now: 2_000 }))?.active, true);
});

test("stale schema and TTL state are collected without global fallback", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  const targets = statePaths(pluginData, activation.session_id);
  await fs.mkdir(path.dirname(targets.state), { recursive: true });
  await fs.writeFile(targets.state, JSON.stringify({ schema: 0, active: true, updatedAt: new Date(1_000).toISOString() }));
  assert.equal(await handleHook({ ...activation, prompt: "continue" }, { pluginData, now: 2_000 }), null);
  await assert.rejects(fs.stat(targets.state), { code: "ENOENT" });

  await handleHook(activation, { pluginData, now: 10_000 });
  assert.equal(await handleHook({ ...activation, prompt: "continue" }, {
    pluginData,
    now: 10_000 + DEFAULT_TTL_MS + 1,
  }), null);
});

test("definitively malformed state is deleted", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  const targets = statePaths(pluginData, activation.session_id);
  await fs.mkdir(path.dirname(targets.state), { recursive: true });
  await fs.writeFile(targets.state, "{not-json\n");

  assert.equal(await readActiveState({
    pluginData,
    sessionId: activation.session_id,
    cwd: activation.cwd,
    now: 2_000,
  }), null);
  await assert.rejects(fs.stat(targets.state), { code: "ENOENT" });
});

test("transient cleanup read errors retain persisted state and propagate", async () => {
  const removed = [];
  const failure = Object.assign(new Error("temporary read failure"), { code: "EIO" });
  const fileSystem = {
    async readdir(directory) {
      return directory.endsWith("sessions")
        ? [{ name: "a".repeat(64) + ".json", isFile: () => true }]
        : [];
    },
    async readFile() {
      throw failure;
    },
    async rm(target) {
      removed.push(target);
    },
  };

  await assert.rejects(
    collectExpired("/plugin-data", 10_000, DEFAULT_TTL_MS, { fileSystem }),
    failure,
  );
  assert.deepEqual(removed, []);
});

test("expired-state cleanup bounds concurrent filesystem reads", async () => {
  const entryCount = CLEANUP_CONCURRENCY * 3;
  let activeReads = 0;
  let maximumReads = 0;
  const removed = [];
  const fileSystem = {
    async readdir(directory) {
      if (!directory.endsWith("sessions")) return [];
      return Array.from({ length: entryCount }, (_, index) => ({
        name: index.toString(16).padStart(64, "0") + ".json",
        isFile: () => true,
      }));
    },
    async readFile() {
      activeReads += 1;
      maximumReads = Math.max(maximumReads, activeReads);
      await new Promise((resolve) => setImmediate(resolve));
      activeReads -= 1;
      return JSON.stringify({ schema: STATE_SCHEMA, updatedAt: new Date(0).toISOString() });
    },
    async rm(target) {
      removed.push(target);
    },
  };

  await collectExpired("/plugin-data", DEFAULT_TTL_MS + 1, DEFAULT_TTL_MS, { fileSystem });
  assert.equal(maximumReads, CLEANUP_CONCURRENCY);
  assert.equal(removed.length, entryCount);
});

test("a project fingerprint mismatch never leaks activation", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  await handleHook(activation, { pluginData, now: 1_000 });
  assert.equal(await handleHook({ ...activation, cwd: "/workspace/project-b", prompt: "continue" }, { pluginData, now: 2_000 }), null);
  const original = await readActiveState({ pluginData, sessionId: activation.session_id, cwd: activation.cwd, now: 2_000 });
  assert.equal(original.active, true);
  assert.notEqual(projectFingerprint(activation.cwd), projectFingerprint("/workspace/project-b"));
});

test("status requires both active state and a current trusted-hook receipt", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  assert.deepEqual(await hookStatus({ pluginData, sessionId: activation.session_id, cwd: activation.cwd, now: 1_000 }), {
    status: "current-turn-only",
    reason: "inactive-or-invalid-state",
  });
  await handleHook(activation, { pluginData, now: 2_000 });
  assert.equal((await hookStatus({ pluginData, sessionId: activation.session_id, cwd: activation.cwd, now: 3_000 })).status, "active");
  await fs.rm(statePaths(pluginData, activation.session_id).receipt);
  assert.deepEqual(await hookStatus({ pluginData, sessionId: activation.session_id, cwd: activation.cwd, now: 3_000 }), {
    status: "current-turn-only",
    reason: "trusted-hook-receipt-missing",
  });
});

test("inactive and malformed hook input produce no output or state", async (t) => {
  const { pluginData, load } = await fixture(t);
  const activation = await load("activate.json");
  const before = process.hrtime.bigint();
  assert.equal(await handleHook({ ...activation, prompt: "we can discuss poteto mode later" }, { pluginData }), null);
  assert.equal(await handleHook(null, { pluginData }), null);
  const elapsedMs = Number(process.hrtime.bigint() - before) / 1e6;
  assert.ok(elapsedMs < 100, `inactive path took ${elapsedMs.toFixed(2)}ms`);
  await assert.rejects(fs.stat(path.join(pluginData, "poteto-mode")), { code: "ENOENT" });
});

test("cleanup never removes a non-session JSON file", async t => {
  const { pluginData } = await fixture(t);
  const file = path.join(pluginData, "poteto-mode/sessions/notes.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "{}");
  await collectExpired(pluginData);
  assert.equal(await fs.readFile(file, "utf8"), "{}");
});

test("later events cannot renew or recreate an activation", async t => {
  const { pluginData, load } = await fixture(t);
  const input = await load("activate.json");
  await handleHook(input, { pluginData, now: 1000 });
  const file = statePaths(pluginData, input.session_id).state;
  const first = await fs.readFile(file, "utf8");
  for (const event of ["SessionEnd", "SessionStart", "UserPromptSubmit"]) {
    await handleHook({ ...input, prompt: "continue", hook_event_name: event, source: "resume" },
      { pluginData, now: 2000 });
    assert.equal(await fs.readFile(file, "utf8"), first);
  }
});
