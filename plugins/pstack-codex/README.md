# pstack for Codex

Start a new Codex chat and put the skill first.

```text
$poteto-mode Reproduce the duplicate save, fix the cause and verify that a retry saves exactly once.
```

Use [$poteto-help](skills/poteto-help/SKILL.md) to choose a workflow, [$how](skills/how/SKILL.md) to understand a subsystem, or [$why](skills/why/SKILL.md) to trace a design decision. The [playbooks](skills/poteto-mode/playbooks) are selected inside Poteto Mode. Only [$setup-pstack](skills/setup-pstack/SKILL.md) permits implicit invocation.

Use [$pp](skills/pp/SKILL.md) alone to prepare a conversation or with a task to start sustained work. A trusted hook can request native Persistent for future turns on a compatible local shared server. If you need it from the first turn, select [`/persistent`](https://learn.chatgpt.com/docs/app/slash-commands) before entering `$pp` on a supported model. Send `disable $pp` to leave the workflow. The hook attempts to restore only the effort it changed.

Custom profiles are optional. Codex inherits the active settings unless a supported profile is explicitly configured. Follow project and user permissions for delegation, commits, publication, secrets and destructive actions.

With approved hooks and Node.js, a leading `$poteto-mode` can keep the workflow active within the same session and directory. Use `disable $poteto-mode` by itself to stop. Without a trusted activation receipt, invoke the skill again on the next turn. [Hook source](hooks/scripts/poteto-mode-state.mjs) stores hashed identifiers and timestamps under plugin data. It never saves your prompt text.

Read the [project guide](https://github.com/HeiTuz/pstack-codex) for installation, dependencies, optional extras and source updates.
