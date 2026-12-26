Delegation, lifecycle, isolation, history, and capability fallbacks follow `../references/codex-agent-runtime.md`.

### Worktree and simulator cleanup

1. Record `df -h /` and run `bash "<skill-dir>/scripts/worktree-audit.sh" "<repo-path>"` with absolute paths. Cross-check `git worktree list --porcelain`. Pass `--base <verified-ref>` before the repo path if the merge target differs from the remote default. Refresh that ref first when authorized. The script reports local git evidence and available GitHub state. Last task use starts as unknown.
2. Hold the main checkout, locked paths, open PRs and dirty trees. For every `needs-task-check` row, check active and pinned Codex tasks via supported project APIs or an explicit user inventory. Include dependent worktrees used by running agents. Missing usage or merge evidence means hold.
3. Recheck each explicitly authorized path immediately before removal. Inspect tracked, untracked and ignored files, unique commits and active processes. Preserve any uncertain state. Never infer permission from a bucket or age.
4. Remove only confirmed clean, merged, unused targets with `git worktree remove -- "<path>"`. Stop on refusal and inspect the reason. Re-list worktrees and verify surviving branch refs.
5. For simulator or cache cleanup, inventory the requested targets first with available platform tools such as `xcrun simctl list`. Restrict removal to named, authorized, inactive items. Verify the final inventory and record `df -h /` again.

**Reply:** `df -h /` before and after with space reclaimed, the worktrees pruned, and a one-line reason for each held back (in-use by which chat, or uncommitted work).
