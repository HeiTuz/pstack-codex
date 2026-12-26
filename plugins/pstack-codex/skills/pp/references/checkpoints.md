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
- `start [--independent] GOAL CHECK [CHECK...]` creates a run. `add CHECK` appends a criterion. Check and metric IDs start at 1 and appear in responses. Every write returns JSON. Confirm it. Keep only one active run. The parent records all writes serially.
- `change WHAT WHY EVIDENCE` starts a fresh revision after a material edit, a fix, a rollback or newly discovered drift. `note NEXT EVIDENCE` records an actionable checkpoint without invalidating results. `pause REASON NEXT` saves work for later. `resume [ID]` reopens a paused run, preserving the goal, next step and original baselines while requiring fresh checks. For an active run just continue from `status`. Confirm any side effects before retrying.
- `verify CHECK_ID EVIDENCE -- PROGRAM [ARG...]` runs the supplied local test once without a shell, under existing permissions. Use only for a command already in scope. It exposes output to the caller and saves the exit status, not command arguments or output. An interrupted test stays pending. Re-run an executable check with `verify`. When an ordinary tool call, external readback or visual inspection is needed, run it separately, then use `check CHECK_ID pass|fail|blocked EVIDENCE`. A manual result is the parent's attestation. The helper cannot validate its truth.
- `baseline LABEL higher|lower BEFORE TARGET|improve EVIDENCE` records a comparable measurement. For example `baseline 'p95 ms, fixture A' lower 80 65 before.json` followed by `measure 1 61 after.json` records a delta of −19 ms. `improve` requires a strictly better value. Use fixed, meaningful samples. Report inconclusive results when the denominator, baseline or measurement is missing. Do not invent a metric for a qualitative job.
- `review independent|self pass|fail EVIDENCE` records the review source and evidence. Name the reviewer or explain the fallback. An independent failure requires another independent review. A failed review must be addressed in a new revision. `finish` rejects missing checks, failed targets and missing or failed reviews. A successful exit from a recording action only confirms the record was saved. Read its status.
- `verify` returns exit code 1 for a failed check. Invalid actions, stale updates or unmet completion conditions return 2. Re-read status on a conflict. A passed command does not prove broader acceptance criteria.
