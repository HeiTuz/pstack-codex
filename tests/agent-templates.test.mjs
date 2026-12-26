import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { installAgents, scanAgentNames } from "../plugins/pstack-codex/skills/setup-pstack/scripts/manage-agents.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../plugins/pstack-codex");

async function fixture(t) {
  const temporary = await fs.mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "pstack-agents-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const projectRoot = path.join(temporary, "project");
  const userHome = path.join(temporary, "home");
  await fs.mkdir(projectRoot, { recursive: true });
  await fs.mkdir(userHome, { recursive: true });
  return { projectRoot, userHome };
}

test("portable prompt assets replace the legacy top-level personas", async () => {
  await assert.rejects(fs.stat(path.join(root, "agents/poteto-agent.md")), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(root, "agents/comment-sicko.md")), { code: "ENOENT" });

  const poteto = await fs.readFile(path.join(root, "skills/poteto-mode/references/poteto-agent-prompt.md"), "utf8");
  const comments = await fs.readFile(path.join(root, "skills/no-comments/references/comment-sicko-prompt.md"), "utf8");
  assert.match(poteto, /Read the `poteto-mode` skill's `SKILL\.md` in full/);
  assert.match(comments, /All deletions below are proposals for the parent/);
});

test("project-scoped templates render supported Codex agent TOML", async (t) => {
  const { projectRoot, userHome } = await fixture(t);
  const result = await installAgents({ pluginRoot: root, projectRoot, userHome, scope: "project" });

  assert.equal(result.status, "installed");
  assert.equal(result.files.length, 2);
  for (const file of result.files) {
    assert.match(file.path, /^\.codex\/agents\/pstack-/);
    const content = await fs.readFile(path.join(projectRoot, file.path), "utf8");
    assert.match(content, /^name = "pstack-/m);
    assert.match(content, /^description = /m);
    assert.match(content, /^developer_instructions = """/m);
    assert.doesNotMatch(content, /\{\{PROMPT\}\}/);
  }
  const commentProfile = await fs.readFile(
    path.join(projectRoot, ".codex/agents/pstack-comment-sicko.toml"),
    "utf8",
  );
  assert.match(commentProfile, /^sandbox_mode = "read-only"$/m);
  assert.match(commentProfile, /Do not use connectors or external network tools/);
});

test("duplicate TOML names are detected across project and user layers regardless of filename", async (t) => {
  const { projectRoot, userHome } = await fixture(t);
  await fs.mkdir(path.join(projectRoot, ".codex/agents"), { recursive: true });
  await fs.mkdir(path.join(userHome, ".codex/agents"), { recursive: true });
  await fs.writeFile(path.join(projectRoot, ".codex/agents/first.toml"), "name = 'same-name'\n");
  await fs.writeFile(path.join(userHome, ".codex/agents/completely-different.toml"), 'name = "same-name"\n');

  const inventory = await scanAgentNames({ projectRoot, userHome });
  assert.equal(inventory.duplicates.length, 1);
  assert.equal(inventory.duplicates[0].name, "same-name");
  await assert.rejects(
    installAgents({ pluginRoot: root, projectRoot, userHome, scope: "project" }),
    /duplicate custom-agent name "same-name"/,
  );
});

test("an existing differently named file with a pstack agent name is never overwritten", async (t) => {
  const { projectRoot, userHome } = await fixture(t);
  await fs.mkdir(path.join(userHome, ".codex/agents"), { recursive: true });
  const unrelated = path.join(userHome, ".codex/agents/my-local-agent.toml");
  await fs.writeFile(unrelated, 'name = "pstack-poteto-agent"\ndeveloper_instructions = "mine"\n');

  await assert.rejects(
    installAgents({ pluginRoot: root, projectRoot, userHome, scope: "project" }),
    /custom-agent name "pstack-poteto-agent" is already owned by/,
  );
  assert.match(await fs.readFile(unrelated, "utf8"), /mine/);
});

test("a model pair is rendered only after the observable list validates it", async (t) => {
  const { projectRoot, userHome } = await fixture(t);
  const requested = { model: "gpt-5.6-sol", reasoning_effort: "high" };
  const result = await installAgents({
    pluginRoot: root,
    projectRoot,
    userHome,
    scope: "project",
    profile: { "pstack-poteto-agent": requested },
    observableModels: [{ slug: "gpt-5.6-sol", reasoning_efforts: ["high"] }],
  });
  const content = await fs.readFile(
    path.join(projectRoot, ".codex/agents/pstack-poteto-agent.toml"),
    "utf8",
  );
  assert.match(content, /^model = "gpt-5\.6-sol"$/m);
  assert.match(content, /^model_reasoning_effort = "high"$/m);
  const policy = result.files.find((file) => file.path.endsWith("pstack-poteto-agent.toml")).model_policy;
  assert.equal(policy.status, "verified-explicit");
  assert.deepEqual(policy.resolved, requested);
});

test("a file at a managed path with an unrelated name remains untouched", async (t) => {
  const { projectRoot, userHome } = await fixture(t);
  const dir = path.join(projectRoot, ".codex/agents");
  await fs.mkdir(dir, { recursive: true });
  const existing = path.join(dir, "pstack-comment-sicko.toml");
  await fs.writeFile(existing, 'name = "other"\n');
  await assert.rejects(installAgents({ pluginRoot: root, projectRoot, userHome }), /already exists/);
  assert.equal(await fs.readFile(existing, "utf8"), 'name = "other"\n');
  assert.deepEqual(await fs.readdir(dir), ["pstack-comment-sicko.toml"]);
});

test("setup never follows a symlink to a different profile directory", async (t) => {
  const { projectRoot, userHome } = await fixture(t);
  await fs.mkdir(path.join(projectRoot, ".codex"));
  await fs.symlink(userHome, path.join(projectRoot, ".codex/agents"), "dir");
  await assert.rejects(installAgents({ pluginRoot: root, projectRoot, userHome }), /symlink/);
  assert.deepEqual(await fs.readdir(userHome), []);
});

test("an upgrade preserves an explicit pair until the user requests inheritance", async t => {
  const options = { ...await fixture(t), pluginRoot: root };
  const role = "pstack-poteto-agent";
  const requested = { model: "example", reasoning_effort: "high" };
  await installAgents({ ...options, profile: { [role]: requested },
    observableModels: [{ slug: "example", reasoning_efforts: ["high"] }] });
  const update = await installAgents(options);
  const file = path.join(options.projectRoot, update.files[0].path);
  assert.deepEqual(update.files[0].model_policy.requested, requested);
  assert.match(await fs.readFile(file, "utf8"), /^model = "example"$/m);
  await installAgents({ ...options, profile: { [role]: null } });
  assert.doesNotMatch(await fs.readFile(file, "utf8"), /^model = /m);
});

test("quoted TOML keys participate in profile collision checks", async t => {
  const options = { ...await fixture(t), pluginRoot: root };
  const dir = path.join(options.userHome, ".codex/agents");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "another.toml"), '"name" = "pstack-poteto-agent"\n');
  await assert.rejects(installAgents(options), /already owned/);
});

test("an edited profile survives an interrupted upgrade, along with the original receipt", async t => {
  const options = { ...await fixture(t), pluginRoot: root };
  const first = await installAgents(options);
  const receipt = path.join(options.projectRoot, first.receiptPath);
  const file = path.join(options.projectRoot, first.files[1].path);
  const original = await fs.readFile(receipt, "utf8");
  const read = fs.readFile.bind(fs);
  let edited = false;
  t.mock.method(fs, "readFile", async (name, ...args) => {
    if (!edited && name.endsWith("poteto-agent-prompt.md")) {
      edited = true;
      await fs.writeFile(file, "name = 'my-edit'\n");
    }
    return read(name, ...args);
  });
  await assert.rejects(installAgents(options), /changed during setup/);
  assert.equal(await read(file, "utf8"), "name = 'my-edit'\n");
  assert.equal(await read(receipt, "utf8"), original);
  assert.ok(await fs.stat(path.join(options.projectRoot, first.files[0].path)));
});

test("a failed receipt write rolls back a new installation", async t => {
  const options = { ...await fixture(t), pluginRoot: root };
  const link = fs.link.bind(fs);
  t.mock.method(fs, "link", async (source, destination) => {
    if (destination.endsWith("agent-receipt.json")) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    return link(source, destination);
  });
  await assert.rejects(installAgents(options), /disk full/);
  assert.deepEqual(await fs.readdir(path.join(options.projectRoot, ".codex/agents")), []);
  assert.deepEqual(await fs.readdir(path.join(options.projectRoot, ".codex")), ["agents"]);
});

test("competing installers cannot both replace new profiles", async t => {
  const options = { ...await fixture(t), pluginRoot: root };
  const results = await Promise.allSettled([installAgents(options), installAgents(options)]);
  assert.ok(results.some(r => r.status === "fulfilled"));
  const files = await fs.readdir(path.join(options.projectRoot, ".codex/agents"));
  assert.deepEqual(files.sort(), ["pstack-comment-sicko.toml", "pstack-poteto-agent.toml"]);
  assert.equal((await installAgents(options)).status, "installed");
});
