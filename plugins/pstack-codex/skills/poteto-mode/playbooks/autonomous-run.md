Delegation, lifecycle, isolation, history, and capability fallbacks follow `../references/codex-agent-runtime.md`.

### Autonomous run

**You own the exit condition. Define done, then drive to it without stopping.**

1. State the exit condition as a checkable predicate before the first iteration (tests green, repro fixed, all N PRs merged, pixel-diff zero).
2. Pick the wake mechanism using supported Codex events or bounded task waits. Prefer an available event subscription for CI, merge or ref changes. Use a heartbeat only for an authorized recurring lifecycle. Otherwise recheck from the current task within its budget, and checkpoint any pending event when a wake is unavailable. Follow the Subagents section for permissions and runtime settings.
3. Each iteration makes the smallest change the evidence justifies, verifies it against the predicate, commits progress only when authorized, and reverses only its own failed experiments. Belt-and-suspenders that "might help" gets reverted, not left to ride.
   Sequence the work via the **sequence-verifiable-units** principle skill, verifying each unit before the next instead of batching checks at the end.
4. Resolve blockers within the authorized goal. Record unrelated discoveries for the user. Keep work moving until a required permission, genuine product decision, or unavailable dependency blocks it.
5. Checkpoint every iteration via the **show-me-your-work** skill, a row for what changed and whether the predicate moved.
6. Stop when the predicate is met. A plateau is not a stop, so keep going and pivot your approach to push past it. Surface a genuine dead end rather than spinning, and never relax the predicate to declare victory.

**Reply:** the exit condition, iterations run, what landed, what was discarded, final predicate state.
