#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const STATE_SCHEMA = 1;
export const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DISABLE_PHRASE = "disable $poteto-mode";
export const CLEANUP_CONCURRENCY = 16;

const ACTIVATION = /^\s*\$(?:pstack-codex:)?(poteto-mode|pp)(?:\s|$)/u;
const LINKED_ACTIVATION = /^\s*\[\$(?:pstack-codex:)?(poteto-mode|pp)\]\((\/(?:[^()\\\x00-\x1f]+\/)?skills\/\1\/SKILL\.md)\)(?:\s|$)/u;
const DISABLE = /^\s*disable \$poteto-mode[.!]?\s*$/iu;
const MAX_SESSION_ID_LENGTH = 512;

export function hashValue(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function sessionKey(sessionId) {
  if (typeof sessionId !== "string" || sessionId.length === 0 || sessionId.length > MAX_SESSION_ID_LENGTH) {
    return null;
  }
  return hashValue(sessionId);
}

export function projectFingerprint(cwd) {
  if (typeof cwd !== "string" || cwd.length === 0 || cwd.length > 4096 || cwd.includes("\0")) {
    return null;
  }
  return hashValue(path.resolve(cwd));
}

export function classifyPrompt(prompt) {
  if (typeof prompt !== "string") return "inactive";
  if (DISABLE.test(prompt)) return "disable";
  if (prompt.trim() === "disable $pp") return "disable-pp";
  // Some clients consume the slash command in the composer. Others forward it.
  const content = prompt.replace(/^\s*\/persistent[ \t]+/u, "");
  const match = ACTIVATION.exec(content) ?? LINKED_ACTIVATION.exec(content);
  if (!match) return "inactive";
  const [, skill, skillPath] = match;
  if (content !== prompt && skill !== "pp") return "inactive";
  if (skillPath && path.posix.normalize(skillPath) !== skillPath) return "inactive";
  return skill === "pp" ? "activate-pp" : "activate";
}

export function statePaths(pluginData, sessionId) {
  const key = sessionKey(sessionId);
  if (!key || typeof pluginData !== "string" || pluginData.length === 0) return null;
  const root = path.join(pluginData, "poteto-mode");
  return {
    root,
    state: path.join(root, "sessions", `${key}.json`),
    receipt: path.join(root, "receipts", `${key}.json`),
    restore: path.join(root, "native", `${key}.json`),
  };
}

async function atomicWrite(target, value) {
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  await fs.rename(temporary, target);
}

async function writeStateAndReceipt(targets, state, receipt) {
  await Promise.all([
    atomicWrite(targets.state, state),
    atomicWrite(targets.receipt, receipt),
  ]);
}

async function removeFile(target, fileSystem = fs) {
  await fileSystem.rm(target, { force: true });
}

async function readJson(target, fileSystem = fs) {
  let source;
  try {
    source = await fileSystem.readFile(target, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  try {
    return JSON.parse(source);
  } catch {
    await removeFile(target, fileSystem);
    return null;
  }
}

async function runBounded(items, concurrency, operation) {
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(items.length, Math.max(1, concurrency)) },
    async () => {
      while (nextIndex < items.length) {
        const item = items[nextIndex];
        nextIndex += 1;
        await operation(item);
      }
    },
  );
  await Promise.all(workers);
}

export async function collectExpired(
  pluginData,
  now = Date.now(),
  ttlMs = DEFAULT_TTL_MS,
  options = {},
) {
  if (typeof pluginData !== "string" || pluginData.length === 0) return;
  const fileSystem = options.fileSystem ?? fs;
  const concurrency = options.concurrency ?? CLEANUP_CONCURRENCY;
  const root = path.join(pluginData, "poteto-mode");
  for (const directory of ["sessions", "receipts", "native"].map(name => path.join(root, name))) {
    let entries;
    try {
      entries = await fileSystem.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    const candidates = entries.filter((entry) => entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name));
    await runBounded(candidates, concurrency, async (entry) => {
      const target = path.join(directory, entry.name);
      const value = await readJson(target, fileSystem);
      const timestamp = Date.parse(value?.updatedAt ?? value?.lastHookAt ?? "");
      if (value?.schema !== STATE_SCHEMA || !Number.isFinite(timestamp) || now - timestamp > ttlMs) {
        await removeFile(target, fileSystem);
      }
    });
  }
}

export async function removeStateAndReceipt(targets, remove = removeFile) {
  await remove(targets.state);
  await remove(targets.receipt);
}

export async function readActiveState({ pluginData, sessionId, cwd, now = Date.now(), ttlMs = DEFAULT_TTL_MS }) {
  const targets = statePaths(pluginData, sessionId);
  const fingerprint = projectFingerprint(cwd);
  if (!targets || !fingerprint) return null;
  const state = await readJson(targets.state);
  const updated = Date.parse(state?.updatedAt ?? "");
  if (
    state?.schema !== STATE_SCHEMA ||
    state?.active !== true ||
    (state.mode !== undefined && state.mode !== "pp") ||
    state?.projectFingerprint !== fingerprint ||
    !Number.isFinite(updated) ||
    now - updated > ttlMs
  ) {
    if (state && (state.schema !== STATE_SCHEMA || !Number.isFinite(updated) || now - updated > ttlMs)) {
      await removeFile(targets.state);
    }
    return null;
  }
  return state;
}

function stateValue(fingerprint, now, createdAt, mode) {
  const timestamp = new Date(now).toISOString();
  return {
    schema: STATE_SCHEMA,
    active: true,
    mode,
    createdAt: createdAt ?? timestamp,
    updatedAt: timestamp,
    projectFingerprint: fingerprint,
  };
}

function receiptValue(fingerprint, event, now, mode) {
  return {
    schema: STATE_SCHEMA,
    event,
    mode,
    lastHookAt: new Date(now).toISOString(),
    projectFingerprint: fingerprint,
  };
}

function modeContext(state, session) {
  if (state.mode === "pp") {
    return `Persistent Poteto is active for this ${session}. Apply both $pp and $poteto-mode. Verify native Persistent mode separately before claiming it is on. Work through verification within the user's scope. On a bare activation, only acknowledge readiness.`;
  }
  return `Poteto Mode is active for this ${session}. Apply the $poteto-mode skill for this turn. Do not infer authority beyond the user request.`;
}

function nativeSetting({ session_id, turn_id, cwd }, { restore, expected } = {}) {
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  if (!uuid.test(session_id) || !uuid.test(turn_id) || !path.isAbsolute(cwd)) return {};
  const script = fileURLToPath(new URL("./pp-native.py", import.meta.url));
  const result = spawnSync("python3", ["-I", "-B", script], {
    input: JSON.stringify({ session_id, turn_id, cwd, restore, expected }),
    cwd: path.dirname(script), encoding: "utf8", timeout: 1250, killSignal: "SIGKILL", maxBuffer: 4096,
  });
  if (result.status !== 0) return {};
  try {
    return JSON.parse(result.stdout) ?? {};
  } catch {
    return {};
  }
}

function nativeContext(result) {
  switch (result.status) {
    case "updated": return "Codex confirmed native Persistent for future turns. This does not confirm a change to the current turn.";
    case "already": return "Codex reported native Persistent already selected for this thread.";
    case "restored": return "Codex confirmed restoration of the previous reasoning effort for future turns.";
    case "preserved": return "The model or effort changed independently. Left native settings alone.";
    case "uncertain": return "Native Persistent could not be confirmed after the request. Previous effort saved. Check the host selector or send disable $pp to restore.";
    default: return "Native Persistent could not be verified by this hook. If the host has not enabled it, suggest /persistent once.";
  }
}

async function requestPersistent(input, targets, state, updateNative) {
  const before = updateNative(input);
  if (before.status !== "ready") return nativeContext(before);
  const undo = { schema: STATE_SCHEMA, updatedAt: state.updatedAt,
    projectFingerprint: state.projectFingerprint, restore: before.restore };
  await atomicWrite(targets.restore, undo);
  const result = updateNative(input, { expected: before.restore });
  if (result.status === "preserved") await removeFile(targets.restore);
  return nativeContext(["updated", "preserved"].includes(result.status) ? result : { status: "uncertain" });
}

async function restoreEffort(input, targets, undo, updateNative) {
  if (!undo) return "Native settings were left alone. Do not claim that native Persistent was turned off.";
  const result = updateNative(input, { restore: undo.restore });
  if (["restored", "preserved"].includes(result.status)) {
    await removeFile(targets.restore);
    return nativeContext(result);
  }
  return "Restoration could not be verified. The previous effort was retained. Retry with disable $pp or check the host mode selector.";
}

function hookContext(event, additionalContext) {
  return { hookSpecificOutput: { hookEventName: event, additionalContext } };
}

export async function handleHook(input, options = {}) {
  const pluginData = options.pluginData ?? process.env.PLUGIN_DATA;
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const targets = statePaths(pluginData, input?.session_id);
  const fingerprint = projectFingerprint(input?.cwd);
  if (!targets || !fingerprint) return null;

  const event = input?.hook_event_name;
  if (event === "SessionEnd") {
    await collectExpired(pluginData, now, ttlMs);
    return null;
  }
  if (event !== "SessionStart" && event !== "UserPromptSubmit") return null;
  if (event === "SessionStart" && !["resume", "compact"].includes(input.source)) return null;

  const action = event === "UserPromptSubmit" ? classifyPrompt(input.prompt) : "inactive";
  const activating = action === "activate" || action === "activate-pp";
  if (activating) await collectExpired(pluginData, now, ttlMs);
  const current = await readActiveState({ pluginData, sessionId: input.session_id, cwd: input.cwd, now, ttlMs });
  const updateNative = options.nativeSetting ?? nativeSetting;
  const saved = action !== "inactive" ? await readJson(targets.restore) : null;
  const pending = saved?.schema === STATE_SCHEMA && saved.restore &&
    now - Date.parse(saved.updatedAt) <= ttlMs ? saved : null;
  const undo = pending?.projectFingerprint === fingerprint ? pending : null;
  if (activating && !current) {
    const other = await readJson(targets.state);
    if ((other?.active && other.projectFingerprint !== fingerprint) || (pending && !undo)) {
      return hookContext(event, "A different directory owns this session's saved mode. Apply this request only for the current turn. Native settings are unchanged.");
    }
  }
  const pp = current?.mode === "pp";
  if (action === "disable" || (action === "disable-pp" && (pp || undo))) {
    const keepPoteto = action === "disable-pp" && current && (!pp || current.previousPoteto);
    if (keepPoteto && pp) {
      const state = stateValue(fingerprint, now, current.createdAt);
      await writeStateAndReceipt(targets, state, receiptValue(fingerprint, event, now));
    } else if (current && !keepPoteto) {
      await removeStateAndReceipt(targets);
    }
    if (pp || undo) {
      const workflow = keepPoteto ? "Ordinary Poteto Mode remains active." : "Poteto Mode is off.";
      return hookContext(event, `The hook cleared Persistent Poteto. ${workflow} ${await restoreEffort(input, targets, undo, updateNative)}`);
    }
    return null;
  }
  if (activating) {
    const mode = action === "activate-pp" ? "pp" : undefined;
    const state = stateValue(fingerprint, now, current?.createdAt, mode);
    if (mode && current && (!pp || current.previousPoteto)) state.previousPoteto = true;
    await writeStateAndReceipt(targets, state, receiptValue(fingerprint, event, now, mode));
    let context = "The skill supplies the activation-turn behavior.";
    if (mode === "pp") {
      context = `${modeContext(state, "session")} ${await requestPersistent(input, targets, state, updateNative)}`;
    } else if (pp) {
      context += ` Switched to ordinary Poteto Mode. ${await restoreEffort(input, targets, undo, updateNative)}`;
    }
    return hookContext(event, `Poteto sticky receipt: trusted session hook persisted this mode. ${context}`);
  }
  if (!current) return null;
  return hookContext(event, modeContext(current, event === "SessionStart" ? "resumed or compacted session" : "session"));
}

export async function readHookInput(stream = process.stdin) {
  let source = "";
  for await (const chunk of stream) source += chunk;
  if (!source.trim()) return null;
  try {
    return JSON.parse(source);
  } catch {
    return null;
  }
}

async function main() {
  const input = await readHookInput();
  if (!input) return;
  const output = await handleHook(input);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main().catch(() => {
    process.exitCode = 1;
  });
}
