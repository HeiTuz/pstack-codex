# pstack for Codex

[![CI](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml)

[한국어 안내](README.ko.md) · [Upstream updates](UPSTREAM.md) · [Skill guide](plugins/pstack-codex/skills/poteto-help/SKILL.md)

Use Lauren Tan’s [pstack](https://github.com/cursor/plugins/tree/main/pstack) workflows in Codex. Give the agent a goal and a check it can run. Poteto Mode selects a playbook and reads the relevant skills as it works.

```text
$poteto-mode Reproduce the duplicate charge with a local fixture.
Fix the retry path and show that a second attempt writes exactly one row.
Do not call a live payment service.
```

This independent port tracks **pstack 0.15.51** in [cursor/plugins](https://github.com/cursor/plugins/tree/3f7f415a493a0d5d42c8a178469f0146e8e7f6a1/pstack). The core contains all 60 upstream skills, 22 playbooks and one Codex extension, [Persistent Poteto](plugins/pstack-codex/skills/pp/SKILL.md). The [source lock](upstream.lock.json) records the official Git tree. The port adapts tools, agents, session state and permissions for Codex.

## Install

Use a recent Codex CLI with plugin support. Tested with 0.178.0.

```sh
codex plugin marketplace add HeiTuz/pstack-codex
codex plugin add pstack-codex@heituz-pstack
codex plugin list -m heituz-pstack --json
```

Start a new chat after installation. If another pstack port is enabled, disable it to avoid ambiguous skill names. Use a qualified name such as `$pstack-codex:poteto-mode` when necessary.

| What you need | Start a prompt with |
| --- | --- |
| Choose a playbook for a bug, feature, migration or investigation | `$poteto-mode` |
| Use Poteto Mode for sustained work and request native Persistent | `$pp` |
| Find a workflow without starting it | `$poteto-help` |
| Trace runtime behavior or the history behind it | `$how` or `$why` |
| Compare designs before implementation | `$architect` or `$arena` |
| Test what a change might break | `$blast-radius` or `$interrogate` |
| Explain a TLA+ model or Lean proof | `$statechart` |
| Recover the decisions and next steps in a long task | `$ketchup` |

The official source marks 59 skills for explicit invocation. Only `$setup-pstack` permits implicit selection. Once invoked, Poteto Mode reads related workflows by relative path. See the [playbooks](plugins/pstack-codex/skills/poteto-mode/playbooks) and [sample prompts](plugins/pstack-codex/skills/poteto-help/references/recipes.md).

## Persistent Poteto

Send `$pp` alone to prepare the conversation. Send `$pp` with a task to begin immediately. Use `$pstack-codex:pp` if two plugins share the name. The workflow follows Poteto Mode through verification, within your original permissions and stopping conditions.

```text
$pp Find the flaky test, reproduce the failure and fix the cause.
Run the affected suite twice and show the results.
```

**Native Persistent and the Poteto workflow have separate confirmations.** On a supported model, choose [`/persistent` in the desktop composer](https://learn.chatgpt.com/docs/app/slash-commands) and enter `$pp` plus your request to use both from the first turn. This also works when the desktop client runs its own server. Without a trusted hook, repeat `$pp` on each turn.

The optional [native helper](plugins/pstack-codex/hooks/scripts/pp-native.py) runs only on explicit activation or restoration. It needs Python 3 with `websockets.sync.client` available under `python3 -I` and an existing private local [Codex app-server](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server/README.md) socket. The server must own the active thread, directory and turn and advertise `persistent` for the current model. The helper checks the setting for future turns and requests it for later steps if supported. A request already in flight cannot change. If the helper is unavailable, Poteto still runs. The helper never starts a server, resumes a chat or changes the global model or defaults.

Send `disable $pp` alone to leave the workflow. If ordinary Poteto was already active, it stays active. Send `disable $poteto-mode` to clear both. Before switching, the hook saves the previous effort and a fingerprint of the model and provider with the session metadata. It attempts restoration on explicit exit while the record is valid and the provider, model and Persistent selection still match. A pre-existing Persistent setting stays in place. If the server is unavailable, retry `disable $pp` in the original directory. After the 30-day record expires, use the host's reasoning selector.

## What changes on your machine

- Installation registers the plugin. It does not install custom agent profiles, schedule tasks, select a model or authorize writes to GitHub.
- **Session hooks are optional.** Review [the four events](plugins/pstack-codex/hooks/hooks.json) and their [handlers](plugins/pstack-codex/hooks/scripts) before granting trust in Codex. A leading `$poteto-mode` or `$pp` activates the workflow for that turn. Trusted hooks can retain it for the same session and working directory for up to 30 days from activation. Send `disable $poteto-mode` by itself to clear either workflow. Without a hook receipt, repeat the invocation as needed. The hook stores hashed session and path identifiers, mode, event type and timestamps in plugin data. It never saves prompt text.
- [Optional profiles](plugins/pstack-codex/skills/setup-pstack/SKILL.md) provide `pstack-poteto-agent` for delegated work and `pstack-comment-sicko` for comment reviews. Both inherit the parent model and reasoning effort by default. The setup tool checks existing TOML files with Python 3.11+. Project and user profiles are separate. Removing the plugin leaves profiles in place. Use `$setup-pstack` first if you want to remove owned profiles.
- The reviewer proposes edits only. [Codex CLI 0.178.0 preserves parent sandbox permissions](https://github.com/openai/codex/blob/1009efd55b938f3e7c7e04d2ca19e4e54b2d389d/codex-rs/core/src/agent/role_tests.rs#L392-L429). When file writes must be blocked, start the parent with `codex --sandbox read-only --ask-for-approval never` before requesting the review.
- The parent checks permissions before delegation, commits, pushes, messages or merges. Missing capabilities limit what can be verified. See [Codex runtime rules](plugins/pstack-codex/skills/poteto-mode/references/codex-agent-runtime.md).
- Optional helpers have their own prerequisites. The PR watcher uses Bun, a frozen dependency lock and authenticated GitHub CLI access. Statechart uses Node.js 22.18+ on the 22.x line or 23.6+, or a supported Bun or Deno runtime. Live checks require TLC with Java or Lean 4.34.1. See [tool lookup and downloads](plugins/pstack-codex/skills/statechart/SKILL.md) before using them.

## Optional PR and review skills

```sh
codex plugin add pstack-extras@heituz-pstack
```

This separate package contains [six skills](plugins/pstack-extras/skills) for CI failures, merge conflicts, PR comments, review preparation, correctness and code quality. It has no hooks. It is independent of the core and its upstream sync.

## Get a new version

For an existing Git marketplace, refresh the installation and check the version. Start a new chat and check `/hooks` after reviewing any changed code. Changes anywhere in the plugin can invalidate hook trust.

```sh
codex plugin marketplace upgrade heituz-pstack
codex plugin list -m heituz-pstack --json
```

To remove the marketplace instead, remove the installed plugins first, then run `codex plugin marketplace remove heituz-pstack`.

## Maintain this port

For a read-only comparison with Cursor, run `npm run upstream:check`. To prepare a local three-way merge for review, run `npm run upstream:update`.

The maintainer can run **`npm run pstack:update`** on a Mac with a clean `main` checkout, GitHub write access and the core plugin installed. This can publish a branch, open and merge a PR, advance the checkout and upgrade the existing installation. It checks CI before installation and reports hook trust in fresh Codex processes. See [the release rules and recovery options](UPSTREAM.md#one-command-update) before running it.

## Attribution

MIT. Original work by [Lauren Tan](https://github.com/cursor/plugins/tree/main/pstack). Codex integration draws on [Aqua-123/pstack-for-codex](https://github.com/Aqua-123/pstack-for-codex). Optional extensions draw on Cursor’s team kit and thermos workflows and [Michael Denyer’s port](https://github.com/michael-denyer/pstack-claude). Read the [core notice](plugins/pstack-codex/NOTICE), [extras notice](plugins/pstack-extras/NOTICE) and [license](LICENSE). This project is independent of Cursor and OpenAI.
