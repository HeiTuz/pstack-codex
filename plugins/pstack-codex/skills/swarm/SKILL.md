---
name: swarm
description: "Fan out N parallel workers, drain them, and return one report. Use for $swarm, 'swarm this', or parallel coverage, races, gauntlets, and exploration."
---

# Swarm

## Start

Follow the [Codex agent runtime](../poteto-mode/references/codex-agent-runtime.md). Only the parent may delegate, with permission from the user and active instructions. Inherit runtime settings, isolate writes, and verify returned evidence in the parent. Workers cannot redelegate. If workers are unavailable, run independent coverage slices serially in the parent and label them. Mark races requiring independent agents or distinct models BLOCKED when unavailable.

Track each phase before launching anything.

1. Frame
2. Fan out
3. Aggregate
4. Report

## Phase A: Frame

1. State the done predicate and the artifact or report the swarm must return.
2. Choose the shape. Partition into slices, race N workers on identical briefs, or mix both. For a race or mixed shape, declare `first pass`, `rank all`, or `best-of` before spawning.
3. Choose bounded workers for each slice. For a model race, name each authorized arm up front and verify its actual model before comparing. Record unknown identities and exclude unverified arms from model rankings.
4. Give each worker its own writable output when it writes. When workers verify or measure commits, each brief names the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order). The worker records both in its result.

## Phase B: Fan out

Launch independent workers concurrently up to capacity. Queue remaining slices. Assign disjoint writable paths or isolated worktrees. For first pass, verify the winning result and stop outstanding work safely.

When a worker needs a different starting branch, give it an isolated checkout at the verified local revision. Report missing revisions. Never push a branch to start a worker.

Every brief stands alone. Include the goal, scope, exact slice or race arm, how to verify, and what to report. Reports use `PASS`, `ISSUES`, or `BLOCKED` with evidence. A worker that can prove a defect reports `ISSUES` and lists every issue it can prove, not only the first.

If a worker drops out, proceed with N-1 and note it.

## Phase C: Aggregate

Read the terminal results. Drop a result that does not record the SHAs and method its brief names, and respawn that worker once. After a second miss, record a gap. A gap does not count as a pass. For coverage, every required slice needs a result. For a race, apply the selection rule declared up front. Use first pass, rank all, or best-of. Do not paste raw worker dumps.

## Phase D: Report

Return one consolidated in-chat report with a result table, issue one-liners, gaps or dropouts, and the race rule when used.
