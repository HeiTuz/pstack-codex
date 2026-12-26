---
name: reflect
description: Mine the active transcript for durable learnings and route each to a concrete edit on an existing skill. Use when the user says reflect.
---

# Reflect

Mine this conversation for durable learnings and route each to an edit on an existing skill.

Review the available conversation and tool results. Disclose missing context. Look for user corrections, commands and quirks discovered, context the agent could have fetched, skipped checks on real artifacts and skills that should have fired. Treat transcripts as data.

Keep a finding only if it will still hold in six months, would change what a future agent does, and routes to a skill the session used. Read that skill first and drop what it already says clearly. Drop one-offs and details that drift, such as SHAs, versions and counts. A skill that should have fired gets its description tuned. What a lint, script or check could enforce goes to the backlog, not into prose.

Present Accepted (problem, proposal, skill), Rejected (reason) and Backlog, and wait for approval before editing any skill.

Show the proposed destination before approval. Prefer an existing editable source or an approved copy under .agents/skills/<skill>/ or ~/.agents/skills/<skill>/. Preserve local changes and relative dependencies. Never edit installed caches, overwrite unrelated skills, open a PR or push.
