---
name: no-comments
description: "Use the Comment Sicko checklist, fix accepted findings, and offer encodings for claimed constraints."
---

# No comments

Use the Comment Sicko checklist. Act on accepted findings.

Evaluate each finding against the actual code. Preserve user edits, protected notices and unapproved constraints. Revert only your own changes.

## Scope

Use the caller's files or diff. Otherwise use the current diff against the base branch, default `main`, including the working tree.

## Steps

1. Follow the [Codex agent runtime](../poteto-mode/references/codex-agent-runtime.md). Only the parent may delegate, with permission from the user and active instructions. Inherit runtime settings, isolate writes, and verify returned evidence in the parent. Workers cannot redelegate. Pass the scope and [Comment Sicko prompt](references/comment-sicko-prompt.md) to a read-only reviewer. Without delegation, apply the same checklist locally and disclose the lack of independent review. The parent applies accepted edits only when authorized. In review-only mode report proposed changes.
2. Inspect proposed deletions against the diff. Reject application-code edits, scope escapes, exception-protected deletions, misstated `MUST KILL` reasons, and flags that treat kept intentional code as guilty. Reshape flags on our-code surprises stay actionable. Do not restore those comments. A keep survives only with proof it is about something we cannot change. Audit missed scoped lint and TypeScript suppressions. Correctness or safety suppressions stay actionable `MUST KILL`s. Restore deletions only with exact exceptions and scoped proof. Before accepting thin `IMPORTANT` or `do not remove` kills or keeps, trace their symbol or run `$why` on it. If a kill is ambiguous, do not restore. If a keep is refuted or still ambiguous, delete it. Discard and rerun one rejected report with the failure named. Reject a second, report it open, and fail `$no-comments`.
3. Fix trivial accepted flags directly by deleting a dead path, dropping a parameter, or using the real API. If any fix needs a shape, run `$architect` once for the accepted set and surrounding code. Stop at the sketch. Architect shapes. Step 4 implements.
4. Implement the smallest root-cause fix in scope. Remove every named workaround. If the root cause is out of scope, land the smallest in-scope fix and report the rest open. The **principle-fix-root-causes** and **principle-redesign-from-first-principles** skills guide intent only. Neither authorizes widening the fence nor fixing instances outside it. Never bolt on symptom guards.
5. Constraint comments say `do not remove`, `do not change wording`, or `talk to X before changing`. Leave keeps about things we cannot change. Offer the cheapest in-scope type, runtime, test, or CI lint. Wait for interactive approval. Unattended and eval require caller pre-approval. If approved, encode then delete. Otherwise retain the constraint, report it open, and sketch out-of-scope work.
6. Report the deletion count, restored comments, reruns, architect sketch, fixes, encoding offers, encodings, unenforced constraints, and other open work.
