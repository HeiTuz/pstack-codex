// All saved text is data. Only verify's current argv may launch a command.
export function text(s) {
  if (typeof s !== "string" || !s.trim() || s.length > 800 || /[\x00-\x1f\x7f]/u.test(s)) {
    throw Error("Use a short, non-empty, single-line summary or evidence pointer (max 800 characters).");
  }
  return s.trim();
}

function choice(value, choices) {
  if (!choices.includes(value)) throw Error(`Expected ${choices.join(" or ")}.`);
  return value;
}

function number(s) {
  if (!/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) || !Number.isFinite(Number(s))) {
    throw Error("Expected a finite decimal measurement.");
  }
  const value = Number(s);
  const digits = s.split(/[eE]/)[0].replace(/[-.]/g, "").replace(/^0+|0+$/g, "");
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER || (digits && value === 0) ||
      (digits.length > 15 && !/^-?\d+$/.test(s))) {
    throw Error("Measurement is outside the safe comparison range. Use a consistent coarser unit.");
  }
  return value;
}

export function positive(s) {
  if (!/^[1-9]\d*$/.test(s) || !Number.isSafeInteger(Number(s))) throw Error("Expected a positive integer id.");
  return Number(s);
}

function item(list, id) {
  const result = list[positive(id) - 1];
  if (!result) throw Error("Unknown check or metric. Read status first.");
  return result;
}

function condition(label, index) {
  return { id: index + 1, label, status: "pending" };
}

export function start(args) {
  let independent = false;
  let index = 0;
  while (args[index]?.startsWith("--")) {
    const flag = args[index++];
    if (flag === "--") break;
    if (flag === "--playbook") {
      choice(args[index++], ["shipping", "autopilot-full", "autopilot-stack"]);
    } else if (flag !== "--independent") throw Error("Unknown start option. Run help.");
    independent = true;
  }
  const [goal, ...labels] = args.slice(index).map(text);
  if (!labels.length || new Set(labels).size !== labels.length) throw Error("Supply a goal and distinct completion checks.");
  return { state: "active", goal, revision: 1, independent, checks: labels.map(condition),
    metrics: [], review: null, next: null };
}

function invalidateReview(run) {
  if (run.review?.status !== "fail") run.review = null;
}

function renew(run) {
  run.revision++;
  run.review = null;
  run.checks = run.checks.map(({ id, label, executable }) => ({ id, label, executable, status: "pending" }));
  run.metrics = run.metrics.map(({ id, label, direction, before, target, source }) =>
    ({ id, label, direction, before, target, source, status: "pending" }));
}

export function ready(run) {
  if (run.state !== "active") return [];
  const tasks = run.tasks ?? [];
  const done = new Set(tasks.filter(t => t.status === "done").map(t => t.id));
  return tasks.filter(t => t.status === "queued" && t.deps.every(id => done.has(id))).map(t => t.id);
}

export function outstanding(run) {
  const gaps = [];
  for (const task of run.tasks ?? []) {
    if (task.status !== "done") gaps.push(`task ${task.id} ${task.status}`);
  }
  for (const [kind, rows] of [["check", run.checks], ["metric", run.metrics]]) {
    for (const row of rows) if (row.status !== "pass") gaps.push(`${kind} ${row.id} ${row.status}`);
  }
  const review = run.review;
  if (review?.status !== "pass" || (run.independent && review.kind !== "independent")) {
    const status = review?.status === "fail" ? "fail" : "pending";
    gaps.push(`${run.independent ? "independent " : ""}review ${status}`);
  }
  return gaps;
}

function requireReady(run, includeReview) {
  const gaps = outstanding(run).filter(gap => includeReview || !/^(independent )?review /.test(gap));
  if (gaps.length) throw Error(`Still open: ${gaps.join(", ")}.`);
}

// The return value is the decision, reason, evidence and result in the upstream TSV format.
export function update(run, op, argv, execution) {
  const args = argv.map(text);
  const [a, b, c, d, e] = args;
  const arity = {
    enqueue: Math.max(2, args.length), claim: 2, unblock: 1, block: 3, complete: 3, release: 3,
    add: 1, change: 3, note: 2, pause: 2, resume: 0, baseline: 5,
    measure: 3, check: 3, verify: 2, review: 3, "require-independent": 0, finish: 0 };
  if (arity[op] !== args.length) throw Error("Unknown action or incorrect arguments. Run help.");
  if (run.state !== (op === "resume" ? "paused" : "active")) throw Error(`Run is ${run.state}. Read status first.`);
  switch (op) {
    case "enqueue": {
      const tasks = run.tasks ??= [];
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(a)) throw Error("Invalid task ID.");
      if (tasks.some(t => t.id === a)) throw Error("Duplicate task ID.");
      // Edges only point to earlier entries, so a cycle cannot be inserted.
      const deps = [...new Set(args.slice(2))];
      if (deps.some(id => !tasks.some(t => t.id === id))) throw Error("Unknown dependency.");
      tasks.push({ id: a, label: b, deps, status: "queued" });
      invalidateReview(run);
      return [a, b, deps.join(", ") || "no dependencies", "queued"];
    }
    case "unblock":
    case "block":
    case "claim":
    case "release":
    case "complete": {
      const task = run.tasks?.find(t => t.id === a);
      if (!task) throw Error("Unknown task ID.");
      if (op === "unblock") {
        if (task.status !== "blocked") throw Error("Task is not blocked.");
        task.status = "queued";
        delete task.reason;
        return [a, "retry", task.label, task.status];
      }
      if (op === "claim") {
        if (!ready(run).includes(a)) throw Error("Task is not ready.");
        task.owner = b;
        task.status = "claimed";
        return [a, b, task.label, task.status];
      }
      if (task.status !== "claimed" || task.owner !== b) throw Error("No matching owner for this claim.");
      if (op === "block") {
        task.status = "blocked";
        task.reason = c;
        delete task.owner;
      } else if (op === "release") {
        delete task.owner;
        task.status = "queued";
      } else {
        task.evidence = c;
        task.status = "done";
      }
      return [a, b, c, task.status];
    }
    case "add": {
      if (run.checks.some(x => x.label === a)) throw Error("Duplicate check.");
      run.checks.push(condition(a, run.checks.length));
      invalidateReview(run);
      return [a, "additional condition", run.goal, "pending"];
    }
    case "change":
      renew(run);
      run.next = null;
      return [a, b, c, "recheck revision " + run.revision];
    case "note":
      run.next = a;
      return [a, "next action", b, "open"];
    case "pause":
      run.state = "paused";
      run.reason = a;
      run.next = b;
      return ["pause", a, b, "paused"];
    case "resume": {
      const reason = run.reason;
      delete run.reason;
      run.state = "active";
      const failedReview = run.review?.status === "fail" ? run.review : null;
      renew(run);
      run.review = failedReview;
      return ["resume", reason, run.next, "recheck revision " + run.revision];
    }
    case "baseline": {
      if (run.metrics.some(x => x.label === a)) throw Error("Baseline already set. Preserve the original sample.");
      const direction = choice(b, ["higher", "lower"]);
      const before = number(c);
      const target = d === "improve" ? d : number(d);
      if (target !== "improve" && (direction === "higher" ? target < before : target > before)) {
        throw Error("Target would allow a regression.");
      }
      run.metrics.push({ id: run.metrics.length + 1, label: a, direction, before, target, source: e, status: "pending" });
      invalidateReview(run);
      return [a, direction + " target " + target, e, "baseline " + before];
    }
    case "measure": {
      const m = item(run.metrics, a);
      const value = number(b);
      const delta = value - m.before;
      if (!Number.isFinite(delta)) throw Error("Unrepresentable difference.");
      const pass = m.target === "improve"
        ? (m.direction === "higher" ? delta > 0 : delta < 0)
        : (m.direction === "higher" ? value >= m.target : value <= m.target);
      Object.assign(m, { value, delta, evidence: c, status: pass ? "pass" : "fail" });
      invalidateReview(run);
      return [m.label, "compare with " + m.before, c, `${m.status} value ${value} delta ${delta}`];
    }
    case "verify":
    case "check": {
      const check = item(run.checks, a);
      if (op === "verify") {
        check.executable = true;
        check.evidence = b;
        check.status = !execution ? "pending" : execution.status === 0 ? "pass" : "fail";
        check.exit = execution?.status ?? null;
      } else {
        if (check.executable) throw Error("Re-run verify for this executable check.");
        check.status = choice(b, ["pass", "fail", "blocked"]);
        check.evidence = c;
      }
      invalidateReview(run);
      const result = execution ? `${check.status} exit ${check.exit ?? "unavailable"}` : check.status;
      return [check.label, "revision " + run.revision, check.evidence, result];
    }
    case "require-independent":
      run.independent = true;
      if (run.review?.kind === "self") invalidateReview(run);
      return ["independent review required", "revision " + run.revision, run.goal, run.review?.status ?? "pending"];
    case "review": {
      const kind = choice(a, run.independent ? ["independent"] : ["independent", "self"]);
      const status = choice(b, ["pass", "fail"]);
      if (status === "pass") {
        if (run.review?.status === "fail") throw Error("Address the review and record a change before re-review.");
        requireReady(run, false);
      }
      if (kind === "independent" && status === "fail") run.independent = true;
      run.review = { kind, status, evidence: c };
      return [kind + " review", "revision " + run.revision, c, status];
    }
    case "finish":
      requireReady(run, true);
      run.state = "done";
      run.next = null;
      return [run.goal, "all checks passed", run.review.evidence, "done"];
  }
}
