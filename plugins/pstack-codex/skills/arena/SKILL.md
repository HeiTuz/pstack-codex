---
name: arena
description: "Spawn N parallel candidates at the same task, pick a base, graft the strongest parts of the losers into it. Use for $arena, 'arena this', 'throw it in the arena', or when one attempt at a non-trivial artifact would lock in the wrong shape."
---

# Arena

Follow the [Codex agent runtime](../poteto-mode/references/codex-agent-runtime.md). Only the parent may delegate, with permission from the user and active instructions. Inherit runtime settings, isolate writes, and verify returned evidence in the parent. Workers cannot redelegate. Without delegation, sketch distinct alternatives sequentially and label them as one author’s work. If independence is required, report the missing capability.

Track one item per phase (Frame, Fan out, Cross-judge, Pick, Graft, Verify).

## Phase A: Frame

Every candidate gets the same prompt, so the prompt is the contract.

1. State the artifact each candidate is producing.
2. Derive the rubric, 3-6 concrete gradeable criteria for what success looks like on *this* task. It is the picker's tool in Phase D. Candidates only see the task.
3. Choose at least two independent candidates, normally three. Use available authorized roles. Repeat a role for generation-heavy tasks or add seats for distinct design directions. Claim model diversity only when verified.
4. Give each candidate an isolated worktree or unique private output directory, per **principle-separate-before-serializing-shared-state**.

## Phase B: Fan out

Dispatch candidates concurrently within capacity, queue the rest. Give each the task, shared grounding, its own output path, forbidden paths and verification instructions. Request the artifact and a short rationale listing alternatives considered and rejected.

If a candidate produces no output, note the dropout. With fewer than two outputs report an incomplete comparison.

## Phase C: Cross-judge

After all candidates finish, assign a fresh read-only judge to score each path against every rubric criterion and recommend a base while you perform Phase D. Prefer an independently verified different provider only within the authorized runtime. If unavailable, disclose the missing diversity or skipped review. Never send artifacts to another service for this step.

## Phase D: Pick a base

Read every candidate end to end before picking. Score each against the rubric criterion by criterion, not on holistic feel, and compare with the cross-judge when Phase C ran one. Agreement on the base confirms the pick. Disagreement means one of you is biased or the rubric was ambiguous. Read both rationales before deciding.

Pick the base a future maintainer can extend most easily without breaking invariants. When two feel tied, prefer the cleaner boundary or smaller API, per the Laziness Protocol.

## Phase E: Graft

Walk each losing candidate once more for what is worth porting into the base, usually one or two things per candidate, not most of it. Fold each graft in by hand, per the **redesign-from-first-principles** principle skill, so the result stays coherent under one mental model. Don't paste mechanically.

If the candidates converge on one shape, that is strong agreement. Note it and ship the consensus shape. No graft is needed. If they wildly diverge, Phase A was under-specified. Reframe and re-run rather than averaging the divergence.

## Phase F: Verify

Verify the synthesized artifact like any other output, per the **prove-it-works** principle skill. If verification finds a problem the arena missed, either Phase A was wrong (re-frame and re-run) or a candidate caught it and you missed the graft (go back to Phase E). Don't paper over it.

## Outputs

One synthesized artifact, with a short synthesis note alongside naming the base and why, the cross-judge's verdict or that Phase C skipped the judge, each graft with its source candidate, what was rejected and why, any convergence or dropouts, and the verification result.
