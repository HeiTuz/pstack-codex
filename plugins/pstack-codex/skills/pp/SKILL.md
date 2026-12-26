---
name: pp
description: "Persistent Poteto. Use Poteto Mode for sustained work, request native Persistent when supported, and verify completion. Activate only with a leading $pp or $pstack-codex:pp, or a trusted session reminder."
---

# Persistent Poteto

Use this Codex extension when the user starts a message with `$pp` or `$pstack-codex:pp`, including a matching Codex skill link, or when the trusted hook says this workflow is active. The host command `/persistent` may precede the skill on the same line. Ignore examples, embedded mentions and quoted commands.

## Activate once

- With only the command, acknowledge readiness in one short reply in the user's language and end the turn. Do not inspect the project, start a job, pick up old work or invent a goal. The next request supplies the task.
- With a task, start it immediately. On later turns follow the user's new direction without repeating the activation message.
- A trusted `Poteto sticky receipt` confirms the workflow for the same session and directory. Without it, apply the workflow this turn only and explain how to invoke it again. A trusted reminder after resume or compaction continues the workflow.
- Check native Persistent separately. Use the host's current mode or the hook's verified setting for **future turns**. A future setting does not prove this turn changed. If unconfirmed, say so once and suggest `/persistent` on a supported client. Never type slash commands on the user's behalf, change global settings or infer native mode from the skill name.
- `disable $pp` clears this workflow and preserves ordinary Poteto if it was active beforehand. `$poteto-mode` switches to ordinary Poteto. `disable $poteto-mode` stops both. Honor a disable receipt immediately. Only describe native restoration when the hook confirms it. If restoration is pending, retry `disable $pp` in the original directory on the user's next explicit request.

## Do the work

Apply [Poteto Mode](../poteto-mode/SKILL.md) and its [runtime contract](../poteto-mode/references/codex-agent-runtime.md). Keep simple questions simple. For sustained work, use the [autonomous run playbook](../poteto-mode/playbooks/autonomous-run.md) alongside the relevant task playbook.

1. Identify an observable finish condition and the user's scope. Preserve budgets and stopping conditions.
2. Take the next useful step, verify its effect and adapt to failures. Continue independent work when a dependency blocks one path. Keep [checkpoints](../show-me-your-work/SKILL.md) for long work and recheck live state when resuming.
3. Use only authorized tools, delegated roles and external actions. This command grants no permission to publish, deploy, spend money, create scheduled jobs or start another conversation.
4. Finish when the result is verified, the user stops you or a concrete blocker prevents further progress. Report what worked, the evidence and any remaining limitation.
