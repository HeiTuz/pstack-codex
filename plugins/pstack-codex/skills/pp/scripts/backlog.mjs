import { randomUUID } from "node:crypto";
import {
  fchmodSync, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync,
  renameSync, unlinkSync, writeFileSync
} from "node:fs";
import { text } from "./work.mjs";

const file = "todos.md";

function snapshot() {
  if (!lstatSync(file).isFile()) throw Error("Expected a regular todos.md file.");
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) throw Error("Refusing links or a non-regular todos.md file.");
    const bytes = readFileSync(fd);
    const source = bytes.toString("utf8");
    if (!Buffer.from(source).equals(bytes)) throw Error("Expected UTF-8 in todos.md.");
    const rows = new Map();
    for (const match of source.matchAll(/^(\d+)\. \[([ xX])\] ([^\r\n]*)/gm)) {
      const id = "todo-" + match[1];
      if (rows.has(id)) throw Error(`Duplicate todos.md ID ${id}.`);
      rows.set(id, { label: text(match[3]), checked: match[2] !== " ", offset: match.index + match[1].length + 3 });
    }
    return { source, rows, stat };
  } finally {
    closeSync(fd);
  }
}

function writeChecks({ source, stat }, offsets) {
  if (!offsets.size) return;
  const chunks = [];
  let start = 0;
  for (const offset of [...offsets].sort((a, b) => a - b)) {
    chunks.push(source.slice(start, offset), "x");
    start = offset + 1;
  }
  chunks.push(source.slice(start));
  const temp = file + "." + randomUUID() + ".tmp";
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeFileSync(fd, chunks.join(""));
    fchmodSync(fd, Number(stat.mode & 0o777n));
    const current = lstatSync(file, { bigint: true });
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.ctimeNs !== stat.ctimeNs) {
      throw Error("todos.md changed during sync. Retry with the latest file.");
    }
    renameSync(temp, file);
  } finally {
    closeSync(fd);
    try { unlinkSync(temp); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

export function syncBacklog(run, enqueue) {
  const snapshotData = snapshot();
  const existing = new Map((run.tasks ?? []).map(task => [task.id, task]));
  const added = [];
  for (const task of existing.values()) {
    const row = snapshotData.rows.get(task.id);
    if (!task.backlog && !row) continue;
    if (!row && task.status === "done") continue;
    if (!row || !task.backlog || row.label !== task.label || (row.checked && task.status !== "done")) {
      throw Error(`Reconcile changed or missing todos.md entry ${task.id} before dispatch.`);
    }
    if (task.status === "done" && !row.checked) throw Error(`Reconcile reopened ${task.id} with the saved completion before continuing.`);
  }
  for (const [id, row] of snapshotData.rows) {
    if (row.checked || existing.has(id)) continue;
    enqueue(id, row.label);
    run.tasks.find(task => task.id === id).backlog = true;
    added.push(id);
  }
  return added;
}

export function markDone(task) {
  if (!task?.backlog || task.status !== "done") return false;
  const data = snapshot();
  const row = data.rows.get(task.id);
  if (!row || row.label !== task.label) throw Error(`Missing or changed todos.md entry ${task.id}.`);
  if (row.checked) return false;
  writeChecks(data, new Set([row.offset]));
  return true;
}
