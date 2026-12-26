import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hashValue } from "../../../hooks/scripts/poteto-mode-state.mjs";

const stat = file => lstatSync(file, { throwIfNoEntry: false });

function privateTemp(dir, create) {
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const entry = stat(dir);
  if (!entry) return false;
  if (!entry.isDirectory() || entry.uid !== process.getuid() || (entry.mode & 0o077)) {
    throw Error("Refusing a non-private temporary checkpoint directory.");
  }
  return true;
}

function reserve(file) {
  try {
    closeSync(openSync(file, "wx", 0o600));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

// Never fork existing history when a later turn has different write permissions.
export function locate(pluginData, key, create) {
  const folder = path.join(pluginData, "poteto-mode", "runs");
  for (const dir of [path.dirname(folder), folder]) {
    if (stat(dir)?.isSymbolicLink()) throw Error("Refusing a redirected checkpoint directory.");
  }
  const base = key + ".sqlite";
  const primary = path.join(folder, base);
  const normal = { file: primary, storage: "plugin" };
  if (stat(primary)) return normal;

  let scratch;
  if (process.getuid && path.isAbsolute(tmpdir()) && stat(tmpdir())) {
    const name = "pstack-pp-" + hashValue(process.getuid() + ":" + pluginData);
    const dir = path.join(realpathSync(tmpdir()), name);
    scratch = { file: path.join(dir, base), storage: "temporary" };
    if (privateTemp(dir, false) && stat(scratch.file)) return scratch;
  }
  if (!create) return null;
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    reserve(primary);
    return normal;
  } catch (error) {
    if (!scratch || !["EPERM", "EACCES", "EROFS", "ERR_ACCESS_DENIED"].includes(error.code)) throw error;
    if (stat(primary)) return normal;
    privateTemp(path.dirname(scratch.file), true);
    reserve(scratch.file);
    return scratch;
  }
}
