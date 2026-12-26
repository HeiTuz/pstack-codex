---
name: thermo-nuclear-code-quality-review
description: Perform a thermo-nuclear code quality review of a branch or PR. Use for strict maintainability audits, structural simplification, oversized modules, tangled branching and abstraction boundaries.
---

# Thermo-nuclear code quality review

Follow the [diff review procedure](../thermo-nuclear-review/references/diff-review.md). Evaluate the cost of changing this implementation while preserving its behavior.

## Review the design

- For each new concept, try a simpler representation. Show how reusing the existing owner or changing the state model could delete a layer, mode, helper or set of branches. Compare the actual paths a maintainer would need to update before and after.
- Trace new booleans, nullable modes, repeated conditionals and feature checks scattered across shared flows. Look for a single policy, explicit state or direct default path that eliminates special cases.
- Inspect casts, broad types, silent fallbacks and unnecessary optional fields. Identify the invariant they obscure and the boundary that could express it. Check for duplicate canonical utilities, pass-through wrappers and feature logic leaking across packages.
- Measure old and new file sizes from the actual snapshots, following renames. For example, count lines with `git show <revision>:<path> | awk 'END {print NR}'` after confirming the blob exists. Explicitly challenge a hand-written file crossing 1,000 lines. Name a cohesive extraction or document the structural justification for keeping it together. Identify generated output separately.
- Check whether related writes can leave partial state. Consider parallel execution only where ordering, error handling and resource limits allow simpler independent work.

Treat unjustified structural regressions, obvious missed simplifications, tangled branching, unnecessary indirection and boundary leaks as reasons to request changes. Check counterexamples and project constraints before recommending decomposition. Give a local verdict only.

## Deliver a layered review

Lead with the verdict and short evidence-backed paragraphs in this order: structural regressions, major simplifications, branching, contracts, file growth, modularity and readability. Skip cosmetic noise. Give a remediation sequence and point each finding to its subsystem detail.

Include detailed sections in the response by default. When the user requests report files, the parent writes a summary and numbered subsystem reports in a fresh requested directory, preserving existing files. Link the details from the summary. For each subsystem, include changed file and line, measurements and commands, verification status, a concrete before/after design and the tests that protect behavior. Preserve useful reviewer evidence and consolidate duplicate conclusions.
