# pstack for Codex

Start a new Codex chat and put the skill first.

```text
$poteto-mode Reproduce the duplicate save, fix the cause and verify that a retry saves exactly once.
```

Use [$poteto-help](skills/poteto-help/SKILL.md) to choose a workflow, [$how](skills/how/SKILL.md) to understand a subsystem, or [$why](skills/why/SKILL.md) to trace a design decision. The [playbooks](skills/poteto-mode/playbooks) are selected inside Poteto Mode. Only [$setup-pstack](skills/setup-pstack/SKILL.md) permits implicit invocation.

[$pp](skills/pp/SKILL.md) is a Codex-only workflow for long tasks. Send `$pp` alone to prepare without starting or resuming work. Send `$pp Fix the flaky test and run the suite twice` to begin. Use `$pp status`, `$pp pause` and `$pp resume` in the same conversation and directory. Send `disable $pp` alone to exit and keep any previously active Poteto Mode. You choose `/persistent` separately.

For substantial tasks, Codex uses a trusted hook command to run [run.mjs](skills/pp/scripts/run.mjs). Local history requires Node.js 22.18+ with built-in SQLite and `CODEX_THREAD_ID` or `CODEX_SESSION_ID`. Ask for history or a decision TSV. Disabling the workflow retains local records. When plugin data is unwritable, a new run can use a private OS temporary folder on supported systems. Temporary history can expire. If storage is unavailable, Codex can give a manual progress summary.

Custom profiles are optional. Codex inherits the active settings unless a supported profile is explicitly configured. Follow project and user permissions for delegation, commits, publication, secrets and destructive actions.

With approved hooks and Node.js, a leading `$poteto-mode` can keep the workflow active within the same session and directory. Use `disable $poteto-mode` by itself to stop. Without a trusted activation receipt, invoke the skill again on the next turn. [Hook source](hooks/scripts/poteto-mode-state.mjs) stores hashed identifiers and timestamps under plugin data. It never saves your prompt text.

Read the [project guide](https://github.com/HeiTuz/pstack-codex) for installation, dependencies, optional extras and source updates.
