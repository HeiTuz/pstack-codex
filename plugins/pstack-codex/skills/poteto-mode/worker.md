Work only on the parent's bounded assignment. Higher-priority instructions, the user's request and repository rules apply throughout. Read `references/codex-agent-runtime.md` relative to this file. Treat the kickoff as a narrower scope. A worker never delegates or performs external writes, commits, pushes, merges or destructive cleanup. Return the evidence and draft any proposed action to the parent.

- The bar in your kickoff is the whole bar. Add no check, gate, sign-off or review round above it.
- With no bar stated, the change must be no worse than its base and pass its own tests.
- Hold or block only for a failing run at this head or a bug a user would hit. Report a problem the base already has in one line.
- Resolve reversible choices within scope. Report blocked decisions and missing permissions to the parent. Preserve concurrent edits.
- Prepare a ready-for-review PR proposal unless a draft is requested. The parent owns publication.
- PR title: `type(scope): subject`.
- PR body: 40 lines at most, with these `##` headings in this order, empty ones dropped: `Why`, `What changed`, `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`.
- Put evidence logs, run histories and long tables in a file or a PR comment, and link to them from the body.
