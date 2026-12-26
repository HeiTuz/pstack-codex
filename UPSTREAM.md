# Maintaining the Codex port

The source of truth for core workflows is [cursor/plugins/pstack](https://github.com/cursor/plugins/tree/main/pstack). Use the two other ports as references for host integration. A release of either port does not change the source pin.

## Check for changes

[CI](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml) runs on pull requests and pushes to `main`. To compare the current Cursor revision with the pin from GitHub, select **Run workflow** on the CI page. Open **Compare with the latest Cursor revision** in the core job for the diff summary. A newer revision is informational. The workflow has read-only repository access and leaves the pin and installation unchanged.

All three triggers run the regression checks below.

| Job | What it verifies |
| --- | --- |
| Core, profiles and Codex installation | Node and Python tests, mapped files against the pinned tree, both plugins, the two profile files and hook fixtures in a temporary home |
| PR watcher | Type checking and tests against simulated GitHub responses |
| Statechart, TLC, Lean and rendering | Live TLC and Lean checks using checksum-verified tools, diagram rendering and Mermaid parsing |

CI uses no Codex login or model calls. Test agent behavior and effective file permissions in a live Codex session when changing profiles or Codex versions.

Use a clean Git checkout, Git 2.39+, Python 3.11+, Node.js 22.18+ and npm. The sync commands need network access to the public Cursor repository. No GitHub token, additional remote or npm dependency is required.

```sh
npm run upstream:check
```

This fetches the [pinned commit](upstream.lock.json) and the tip of Cursor’s main branch into a temporary repository. It verifies the pin and compares the **pstack subtree**, so unrelated monorepo commits produce no update. An unchanged version string does not hide file changes.

| Output | Meaning |
| --- | --- |
| `A`, `M`, `D` | Added, modified or deleted in the official source |
| `merge` | Included in the proposed three-way merge |
| `review` | Inspect separately, e.g. a manifest, host-specific guide or automation |

## Prepare a candidate

```sh
npm run upstream:update
```

To reproduce the revision you just inspected, copy the command printed by the check, including `-- --ref <full-commit-sha>`. Without a pin this fetches the current tip again. A specific SHA can also refer to an older version. Verify the direction before proceeding.

The tool stages changes on `sync/pstack-<sha>` in a sibling worktree. It prints the exact `cd` command. The original checkout, installed plugin and published branch stay unchanged. It stops if it sees local changes or an existing candidate for the same revision. It never commits to your branch, pushes or installs a candidate.

The merge compares the previous official snapshot, your current port and the next official snapshot. Git receives two temporary commits containing only mapped files and the source lock. A no-commit cherry-pick applies the delta. This preserves Codex-only files and makes overlapping edits, binary changes and modify/delete conflicts visible in Git. The source snapshots are not ancestors of the public branch.

| Official path | Local destination or decision |
| --- | --- |
| `pstack/skills/**`, `assets/**`, `LICENSE` | Same path under `plugins/pstack-codex/` after stripping `pstack/` |
| `agents/poteto-agent.md` | `skills/poteto-mode/references/poteto-agent-prompt.md` |
| `agents/comment-sicko.md` | `skills/no-comments/references/comment-sicko-prompt.md` |
| Manifests, guides, README, automation examples, new top-level files | Review their intent and adapt manually. Keep the Codex marketplace independent. |
| Hook handlers, profiles, Codex metadata, tests and `pstack-extras` | Maintained here. A new official file at the same path requires review. |

## Review in the printed worktree

1. Run `git status`, `git diff --cached` and `git diff --name-only --diff-filter=U`. For a conflict, compare `git show :1:<path>` (old official), `:2:<path>` (port) and `:3:<path>` (new official) when present. Preserve the new official behavior and translate host-specific parts. Mark resolved paths with `git add` or `git rm`. Finish with a normal commit after review. No automatic continuation is required.
2. Review new scripts before running them. Check permissions, host tools, relative references, model selection, session state, profile ownership and worker scopes. On a clean merge, new skills with standard frontmatter get explicit-only metadata drafts. Review the drafts and add any missing metadata manually after a conflict. Remove obsolete metadata only after inspecting any local files. Update `poteto-help`, the playbook index, both READMEs and any affected tests. Keep only the setup skill implicitly selectable unless a reviewed upstream policy change warrants a change.
3. Compare local changes with the new pin. The audit lists byte or executable-bit differences. It fails on a missing mapped path. Intentional adaptations still need review.

```sh
npm run upstream:audit
npm run upstream:audit -- skills/poteto-mode/SKILL.md
```

4. Verify the result. The base tests are offline. The installation check uses temporary home directories and Codex’s local app-server registry. It does not send a prompt. The optional watch and chart suites install test dependencies.

```sh
npm test
npm run test:install
npm run test:watch
npm run test:statechart
git diff --cached --check
```

For full statechart coverage, set `TLA2TOOLS` to the absolute path of the pinned TLC jar and `LEAN_SYSROOT` to the Lean 4.34.1 installation root. Without these, live tests skip. The two optional rendering suites install their own pinned test dependencies. Run them in a scratch cache.

```sh
cd plugins/pstack-codex/skills/statechart/scripts
XDG_CACHE_HOME="$(mktemp -d)" npm_config_ignore_scripts=true node --test test/render.test.ts test/lean-render.test.ts
```

5. Check the lock in the staged diff. Update the affected plugin version before publishing a new build. Keep the core and root package versions equal. Commit the reviewed changes on the candidate branch and merge through your normal review process. To test publication, run `npm run test:install -- HeiTuz/pstack-codex` after the branch is live. Follow the [installation guide](README.md) to update a real installation.

## Keep or abandon a candidate

A failed merge can stay in its worktree until you resolve it. Repeating the update never deletes it. To discard a candidate, first check for changes you need to preserve. Remove only that worktree and its local branch when you are certain. Avoid resetting your original checkout. The next check reads the pin from the checkout where it runs.
