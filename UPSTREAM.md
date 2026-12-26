# Maintaining the Codex port

The source of truth for core workflows is [cursor/plugins/pstack](https://github.com/cursor/plugins/tree/main/pstack). Use the two other ports as references for host integration. A release of either port does not change the source pin.

## One-command update

From a clean `main` checkout of `https://github.com/HeiTuz/pstack-codex.git`, run this command **only if you intend to publish eligible updates and refresh your Mac**.

```sh
npm run pstack:update
```

Use Git 2.39+, Python 3.11+, Node.js 22.18+, npm, a recent Codex CLI and GitHub CLI authenticated to github.com with repository write, pull request and Actions read access. The Mac must already have the Git marketplace installed with only its core plugin enabled. The tool never schedules background work. For a comparison without publication, use `npm run upstream:check`.

1. Verify CI for the public `main` commit and fast-forward the clean checkout. Compare the official Cursor subtree with the verified lock. An unchanged subtree skips publication and continues to the Mac checks.
2. Apply eligible changes to an isolated clone. Update the source pin and README links. Increment the core and package patch versions together if the installed payload changes. Run `git diff --cached --check`, `npm test` and `npm run test:install` before publishing.
3. Create a dedicated branch and PR, or reuse an identical candidate on retry. Require the latest matching `ci.yml` run and all three successful jobs. Check the PR repository, head, base and mergeability again before a squash merge. Wait up to 30 minutes per CI gate. The merged tree must match the tested candidate. Require a successful push run for the resulting `main` commit before installing.
4. Verify the marketplace source, existing files and managed profiles. When behind, run `codex plugin marketplace upgrade heituz-pstack`. The upgrade subprocess reads the checked commit from a temporary Git mirror so a moving branch cannot change the selected payload. The configured GitHub URL remains intact. Check the marketplace commit, cached files, executable bits, owned profile templates, skills and hooks with the CLI and each detected desktop CLI. No live model request or trust write is involved.

| Official change | Where the command stops |
| --- | --- |
| Version-only manifests, upstream README or guide edits, or typography in supported skill Markdown | After CI, automatic merge, Mac update and trust checks. Upstream host guides stay upstream. |
| Changed wording in existing skill instructions, playbooks or references | After preparing a PR and checking CI. Review the behavior, merge the PR if appropriate and run the command again. |
| Added or removed paths, mode changes, code, setup, agent prompts, unknown formats, conflicting edits or local test failures | At a local review worktree. Follow the steps below. No automatic push or installation. |
| Unexpected local edits, moved refs, nonmatching remote candidates or failed CI | At the affected check. Preserve the work, resolve the issue and retry. |

The most restrictive rule wins. The Markdown check compares ordinary lines after normalizing spacing, quotation marks and a final period. Unchanged words alone do not exempt frontmatter or fenced code. CI is a regression check. It cannot establish what new instructions would do in a future model session.

### Recovery

- A second run can resume a matching candidate even if unrelated Cursor directories advanced. A closed PR, replaced branch or changed base is never silently overwritten. The updater creates branches only when the remote ref is absent.
- `npm run pstack:update -- --mac-only` uses the CI-verified public `main` without attempting an upstream import. It is useful while another candidate is under review.
- `npm run pstack:update -- --verify-only` compares the installed plugin with the local commit and queries fresh registries. It does not publish, install or query remote Git branches.
- Exit code `0` means all requested checks passed. Code `2` means approval is pending. Read the changed plugin and hook handlers, approve only reviewed hooks in Codex with `/hooks`, then rerun verification. Plugin contents can invalidate trust even when handler files did not change. Code `1` means a check failed or review is required. The message identifies the stage. Once a PR has merged, a failed main check blocks the Mac upgrade without undoing the merge.

## Check for changes

[CI](https://github.com/HeiTuz/pstack-codex/actions/workflows/ci.yml) runs on pull requests and pushes to `main`. To compare the current Cursor revision with the pin from GitHub, select **Run workflow** on the CI page. Open **Compare with the latest Cursor revision** in the core job for the diff summary. A newer revision is informational. The workflow has read-only repository access and leaves the pin and installation unchanged.

All three triggers run the regression checks below.

| Job | What it verifies |
| --- | --- |
| Core, profiles and Codex installation | Node and Python tests, mapped files against the pinned tree, both plugins, the two profile files and hook fixtures in a temporary home |
| PR watcher | Type checking and tests against simulated GitHub responses |
| Statechart, TLC, Lean and rendering | Live TLC and Lean checks using checksum-verified tools, diagram rendering and Mermaid parsing |

CI uses no Codex login or model calls. Test agent behavior and effective file permissions in a live Codex session when changing profiles or Codex versions.

Use a clean Git checkout, Git 2.39+, Python 3.11+, Node.js 22.18+ and npm. The upstream comparison and staging commands need network access to the public Cursor repository. No GitHub token, additional remote or npm dependency is required.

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
| `skills/pp/`, hook handlers, profiles, Codex metadata, tests and `pstack-extras` | Maintained here. A new official file at the same path requires review. |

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
