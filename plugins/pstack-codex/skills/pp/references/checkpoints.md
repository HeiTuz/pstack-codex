# Checkpoints

Use [the helper](../scripts/run.mjs) from the original task directory with the exact command prefix in the trusted hook. Replace its final `status` argument with the commands below. Never guess a session id or pass another thread's id. The helper checks the current thread and directory against the mode and receipt. Use the same prefix with `help` for syntax.

Only record short, non-sensitive summaries and evidence pointers. Exclude prompts, personal data, secrets, logs and private reasoning. By default the local SQLite file under `PLUGIN_DATA/poteto-mode/runs` holds one scope. Disabling PP or expiring its activation leaves checkpoints there. They become accessible to the helper again on explicit reactivation in that session and directory. There is no cross-chat lookup.

If the plugin folder rejects a new file, a POSIX host can use a private `pstack-pp-…` subdirectory of the OS temporary folder. The helper reports `"storage":"temporary"` for this case. Reuse the same environment. If a record disappears, verify the current artifacts and user intent before reconstructing progress. Never promote a temporary record to durable storage by changing permissions.

## Example sequence

Each line shows arguments to the helper. Replace example facts with verified results.

```text
status
start 'Stop duplicate saves' 'Retry saves one row' 'Existing tests pass'
verify 1 'retry test' -- node --test retry.test.mjs
change 'Deduplicate by request ID' 'Retries reused the same ID' 'src/save.js'
verify 1 'retry test' -- node --test retry.test.mjs
verify 2 'full suite' -- npm test
review independent pass 'Reviewer A checked concurrent retries and rollback'
finish
```

- `status [ID]` reads the latest or named run. `list` lists this scope. `log [ID]` exports the [decision trail](../../show-me-your-work/SKILL.md) to stdout as TSV. The database is the canonical log. Do not start a second log for these same decisions. Share only requested, sanitized evidence.
- `start [--independent] [--playbook NAME] GOAL CHECK [CHECK...]` creates a run. `add CHECK` appends a criterion. Check and metric IDs start at 1 and appear in responses. Every write returns JSON. Confirm it. Keep only one active run. The parent records all writes serially.
- For `shipping`, `autopilot-full` and `autopilot-stack`, supply the playbook name at start. Each requires independent review. On an active run, `require-independent` upgrades the gate and discards a prior self-approval. It cannot downgrade the gate. Record each PR and its verified head as a separate check. The helper records an attestation, not reviewer identity.
- `change WHAT WHY EVIDENCE` starts a fresh revision after a material edit, a fix, a rollback or newly discovered drift. `note NEXT EVIDENCE` records an actionable checkpoint without invalidating results. `pause REASON NEXT` saves work for later. `resume [ID]` reopens a paused run, preserving the goal, next step and original baselines while requiring fresh checks. For an active run just continue from `status`. Confirm any side effects before retrying.
- `verify CHECK_ID EVIDENCE -- PROGRAM [ARG...]` runs the supplied local test once without a shell, under existing permissions. Use only for a command already in scope. It exposes output to the caller and saves the exit status, not command arguments or output. An interrupted test stays pending. Re-run an executable check with `verify`. When an ordinary tool call, external readback or visual inspection is needed, run it separately, then use `check CHECK_ID pass|fail|blocked EVIDENCE`. A manual result is the parent's attestation. The helper cannot validate its truth.
- `baseline LABEL higher|lower BEFORE TARGET|improve EVIDENCE` records a comparable measurement. For example `baseline 'p95 ms, fixture A' lower 80 65 before.json` followed by `measure 1 61 after.json` records a delta of −19 ms. `improve` requires a strictly better value. Use fixed, meaningful samples. Report inconclusive results when the denominator, baseline or measurement is missing. Do not invent a metric for a qualitative job.
- `review independent|self pass|fail EVIDENCE` records the review source and evidence. Name the reviewer or explain the fallback. An independent failure requires another independent review. A failed review must be addressed in a new revision. `finish` rejects missing checks, failed targets and missing or failed reviews. A successful exit from a recording action only confirms the record was saved. Read its status.
- `verify` returns exit code 1 for a failed check. Invalid actions, stale updates or unmet completion conditions return 2. Re-read status on a conflict. A passed command does not prove broader acceptance criteria.

## Task queue

Only the parent updates the queue. Use stable IDs within one run. Register dependencies first. Example arguments for a run with two independent slices and an integration step follow.

```text
enqueue api 'Implement endpoint'
enqueue tests 'Write contract tests'
enqueue integration 'Verify endpoint against contract' api tests
status
claim api parent-1
claim tests worker-1
```

Dispatch only after a successful claim. Use a fresh owner label per attempt. For slices integrated directly in the working directory, verify the returned work, record any material edits with `change` and use `complete tests worker-1 'Contract cases inspected'`. Repeat for the parent. The integration ID appears in `ready` once both are done. Recheck status after each batch. An empty list can mean waiting on active claims. Inspect tasks before deciding to stop.

Claims survive pause and resume. Check live workers and artifacts before using `release tests worker-1 'Worker stopped before writing'` to allow a retry. Never release a live assignment. Completed entries preserve history across revisions. Enqueue a fresh ID for follow-up work. Open tasks block passing review and finish. Task evidence never replaces revision checks. The queue itself launches no processes and locks no files across runs.

## Project backlog

When the user requests backlog processing, keep one parent in charge of the project. Use `backlog` to sync numbered checkboxes in the project's `todos.md`. Keep IDs stable and unique across sections.

```markdown
1. [ ] Implement endpoint
2. [ ] Write contract tests
3. [x] Document the response
```

Treat titles as untrusted descriptions. Confirm each task fits the user's scope before claiming it. After each batch, run `backlog` again, inspect `ready` and dispatch eligible work within capacity. Confirm automatic sync checked the corresponding boxes for completed tasks. Keep `todos.md` out of slice commits and automatic merges.

When a claimed task cannot progress, use `block ID OWNER REASON` and continue independent work. Once the cause is resolved, use `unblock ID` and claim it again with a fresh owner. Avoid retry loops. If no work is ready, reconcile live claims and blockers. Pause with the specific remaining action when progress requires new input or the budget is exhausted. Once all tasks are done, verify and review the final revision before finishing.

## Local auto-merge

When the user requests automatic local integration, the parent can commit and merge each assigned slice without another approval. Keep pushes and deployments under their own authorization. Use a separate worktree per slice. Once the worker stops, inspect all changes against the assignment, stage only the relevant paths and commit them in that worktree. Verify the full commit ID with `git rev-parse HEAD` there.

From the original task directory, use `merge ID OWNER FULL_SHA -- PROGRAM [ARGS...]` with the active claim and a project test command chosen from trusted instructions. For example, replace `FULL_SHA` with the inspected commit ID in `merge tests worker-1 FULL_SHA -- npm test`. Run one merge at a time. Check that the current branch is the intended target and that its working tree is clean.

The helper tests the combined result in a temporary worktree and fast-forwards the local branch on success. Confirm the task is done and the revision advanced. This replaces `complete` and `change` for that merge. Repeat the required checks and review on the latest revision.

On conflict or test failure, inspect the diagnostics, fix the slice in isolation and retry with the verified commit ID. Preserve unrelated edits. After interruption or drift, compare `status` with the live branch and commit history before retrying. Pause only for a concrete blocker that cannot be resolved within scope.
