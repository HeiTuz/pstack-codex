---
name: thermo-nuclear-review
description: Audit a branch or PR diff for correctness, security regressions, breaking changes, developer workflow failures and feature leaks. Use for a thermo-nuclear or deep correctness review.
---

# Thermo-nuclear review

Follow the [diff review procedure](references/diff-review.md). Keep discussion and previous findings out of the initial audit.

1. Trace each changed behavior through actual callers, package boundaries, persistence, error handling and consumers. Compare old and new outcomes for normal, empty, concurrent, retry and partial-failure paths. Check compatibility during mixed-version deployments.
2. Examine changed trust boundaries defensively. Verify authorization and tenant isolation at the enforcing layer, validation of external inputs, handling of sensitive data and safe failure defaults. Check actual upstream and downstream protections before drawing conclusions.
3. Trace gated features from entry points to enforcement. Check direct API access, alternate routes, cached results, background work and disabled or missing flag defaults against the intended audience.
4. Compare established developer setup, build and run paths. Check renamed environment variables, secret sources, ports, required scripts and manual prerequisites. Distinguish optional alternatives from broken existing workflows.
5. Validate each candidate against the base revision and intended contract. Exclude pre-existing defects and deliberate, tightly scoped removals. Report unintended spillover or material risks that the stated intent overlooks. Calibrate priority by demonstrated impact and likelihood.
6. Finish the fresh audit first. If a PR or MR exists and there is a medium-or-higher finding, then read discussion and bot feedback via the provider or [get-pr-comments](../get-pr-comments/SKILL.md). Recheck claims against this revision, merge duplicates and attribute incorporated feedback with links. Disclose inaccessible discussion or prior exposure.

Lead with findings in descending severity. For each, cite a changed file and line, triggering conditions, execution path, observed or traceable consequence and a focused correction or regression check. List coverage gaps separately. If nothing qualifies, state that and identify the evidence examined.
