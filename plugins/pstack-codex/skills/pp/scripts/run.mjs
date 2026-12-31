#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hookStatus } from "../../../scripts/poteto-hook-status.mjs";
import { hashValue, projectFingerprint, sessionKey } from "../../../hooks/scripts/poteto-mode-state.mjs";
import { locate } from "./storage.mjs";
import { outstanding, ready, positive, start, update } from "./work.mjs";

import { integrate } from "./merge.mjs";
import { syncBacklog, markDone } from "./backlog.mjs";

const help = `Run in the original working directory with the command prefix from the trusted $pp hook.
  status [id] | list | log [id]                 Read local progress or the decision TSV
  start [--independent] [--playbook shipping|autopilot-full|autopilot-stack] GOAL CHECK [CHECK...]
  require-independent                           Require independent review for this run
  add CHECK                                     Append a completion condition
  baseline LABEL higher|lower BEFORE TARGET|improve EVIDENCE
  measure METRIC_ID VALUE EVIDENCE
  change WHAT WHY EVIDENCE                      Invalidate old results after a material edit
  verify CHECK_ID EVIDENCE -- PROGRAM [ARG...]  Execute once, record exit status
  check CHECK_ID pass|fail|blocked EVIDENCE     Record an observation
  review independent|self pass|fail EVIDENCE
  backlog | block ID OWNER REASON | unblock ID
  merge ID OWNER FULL_SHA -- PROGRAM [ARG...]
  enqueue ID LABEL [DEP_ID ...] | claim ID OWNER
  release ID OWNER REASON | complete ID OWNER EVIDENCE
  note NEXT EVIDENCE | pause REASON NEXT | resume [id] | finish
Keep only concise non-sensitive summaries and pointers. Never supply secrets or raw prompts.`;

function openStore(file, readOnly) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) {
    throw Error("Invalid or non-private checkpoint file.");
  }
  const db = new DatabaseSync(file, { readOnly });
  db.exec("PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF;");
  if (readOnly) return db;
  db.exec(`CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, state TEXT NOT NULL, seq INTEGER, body TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active ON runs(state) WHERE state='active';
    CREATE TABLE IF NOT EXISTS decisions (seq INTEGER PRIMARY KEY, run INTEGER, ts TEXT, phase TEXT,
      decision TEXT, why TEXT, evidence TEXT, result TEXT);`);
  return db;
}

function read(db, id) {
  const row = id
    ? db.prepare("SELECT * FROM runs WHERE id=?").get(positive(id))
    : db.prepare("SELECT * FROM runs ORDER BY seq DESC LIMIT 1").get();
  if (!row && id) throw Error("Unknown run id.");
  return row ? { ...JSON.parse(row.body), id: row.id, seq: row.seq } : null;
}

function save(db, run, op, cells) {
  const ts = new Date().toISOString();
  const body = JSON.stringify({ ...run, updated: ts, id: undefined, seq: undefined });
  run.id ??= db.prepare("INSERT INTO runs(state,body) VALUES(?,?)").run(run.state, body).lastInsertRowid;
  run.seq = db.prepare("INSERT INTO decisions(run,ts,phase,decision,why,evidence,result) VALUES(?,?,?,?,?,?,?)")
    .run(run.id, ts, op, ...cells).lastInsertRowid;
  db.prepare("UPDATE runs SET state=?,seq=?,body=? WHERE id=?").run(run.state, run.seq, body, run.id);
  return { ...run, updated: ts, ready: ready(run), outstanding: outstanding(run) };
}

function write(db, op, args, verified) {
  db.exec("BEGIN IMMEDIATE");
  try {
    let run, cells;
    if (op === "start" || op === "resume") {
      if (db.prepare("SELECT 1 FROM runs WHERE state='active'").get()) throw Error("Run already active. Read status before changing tasks.");
    }
    if (op === "start") {
      run = start(args);
      cells = [run.goal, "new task", run.checks.map(x => x.label).join(" / "), "active"];
    } else {
      run = read(db, op === "resume" && args.length ? args.shift() : undefined);
      if (!run) throw Error("No run. Use start for a new task.");
      if (verified && run.seq !== verified.seq) throw Error("Run changed during verification. Discarded stale result. Recheck status.");
      if (run.state !== "active" && op !== "resume") throw Error(`Run is ${run.state}. Read status first.`);
      const sync = () => syncBacklog(run, (id, label) => update(run, "enqueue", [id, label]));
      if (run.backlog && ["claim", "complete", "merge", "finish"].includes(op)) {
        if (sync().length && op === "finish") throw Error("New backlog items. Run backlog before finishing.");
      }
      if (op === "backlog") {
        if (args.length || run.state !== "active") throw Error("Use backlog on an active run.");
        const added = sync();
        run.backlog = true;
        cells = ["sync", "todos.md", String(added.length), "imported"];
      } else if (op === "merge") {
        cells = update(run, "complete", args);
        update(run, "change", ["merge", args[0], args[2]]);
        verified.apply();
      } else {
        cells = update(run, op, args, verified?.execution);
      }
    }
    const result = save(db, run, op, cells);
    db.exec("COMMIT");
    if (op === "complete" || op === "merge") {
      const task = run.tasks.find(t => t.id === args[0].trim());
      if (task.backlog) markDone(task);
    }
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function print(value) {
  process.stdout.write(JSON.stringify(value) + "\n");
}

function view(db, op, args, storage) {
  if (op === "list") {
    const rows = db?.prepare("SELECT id,state,body FROM runs ORDER BY seq DESC").all() ?? [];
    return print(rows.map(({ id, state, body }) => ({ id, state, goal: JSON.parse(body).goal })));
  }
  const run = db && read(db, args[0]);
  if (op === "status") return print(run ? { ...run, storage, ready: ready(run), outstanding: outstanding(run) } : { state: "empty" });
  if (!run) throw Error("No decisions to export.");
  const fields = ["ts", "phase", "decision", "why", "evidence", "result"];
  const cell = s => s.replace(/[\t\r\n]/g, " ").replace(/^[=+@-]/, "'$&");
  console.log(fields.join("\t"));
  for (const row of db.prepare("SELECT * FROM decisions WHERE run=? ORDER BY seq").iterate(run.id)) {
    console.log(fields.map(k => cell(row[k])).join("\t"));
  }
}

async function main(argv) {
  let pluginData = process.env.PLUGIN_DATA;
  if (argv[0] === "--data") [, pluginData] = argv.splice(0, 2);
  const [op, ...args] = argv;
  if (["help", "--help"].includes(op)) return console.log(help);
  const sessionId = process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID;
  const cwd = process.cwd();
  async function requireActive() {
    if (!pluginData || !path.isAbsolute(pluginData) || !sessionKey(sessionId) ||
        (await hookStatus({ pluginData, sessionId, cwd })).mode !== "pp") {
      throw Error("No active $pp receipt here. Check the original directory, session and trusted hook.");
    }
  }
  await requireActive();
  const key = hashValue(sessionKey(sessionId) + projectFingerprint(cwd));
  const reading = ["status", "log", "list"].includes(op);
  if (reading && args.length > (op === "list" ? 0 : 1)) throw Error("Unexpected arguments. Run help.");
  const location = locate(pluginData, key, op === "start");
  if (!location) {
    if (reading) return view(null, op, args);
    throw Error("No run. Use start for a new task.");
  }
  const { file, storage } = location;
  const db = openStore(file, reading);
  try {
    if (reading) return view(db, op, args, storage);
    if (op === "merge") {
      const run = read(db);
      if (!run) throw Error("No active run.");
      update(structuredClone(run), "complete", args.slice(0, 3));
      const result = await integrate(args, run.backlog, requireActive, (values, apply) =>
        write(db, op, values, { seq: run.seq, apply }));
      return print({ ...result, storage });
    }
    if (op !== "verify") return print({ ...write(db, op, args), storage });

    const [id, evidence, separator, program, ...params] = args;
    if (!program || separator !== "--") throw Error("Use verify CHECK_ID EVIDENCE -- PROGRAM [ARG...].");
    // Commit pending first. A crash or an interrupted test must never leave a stale pass.
    const { seq } = write(db, op, [id, evidence]);
    const execution = spawnSync(program, params, { shell: false, stdio: ["ignore", 2, 2] });
    await requireActive();
    print({ ...write(db, op, [id, evidence], { seq, execution }), storage });
    if (execution.status !== 0) process.exitCode = 1;
  } finally {
    db.close();
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error("pp: " + error.message);
  process.exitCode = 2;
});
