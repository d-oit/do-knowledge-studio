## LESSON-068: Parallel sessions duplicate plan numbers — the consistency guard only polices ADRs and LESSONS

**Problem**: Two plans landed on the same number in one day, twice. The
skill-catalog record was filed as `plans/260-skill-catalog-cleanup` while
`260-verified-only-graph-filter` already existed, and PR #1366 carried its own
`plans/259-ladybird-compatibility` colliding with the parallel session's
`259-ci-green-run-invariant`. `node scripts/check-doc-consistency.mjs` passed
both times, so nothing flagged the collision before merge.

**Root Cause**: The guard enforces unique numbering for ADRs and LESSONS
headings but not for `plans/NNN-*.md` files. With multiple agents/sessions
working the same repo, each takes "next number" from its own local view of
`plans/`, and a squash-merged parallel PR can consume the number in between.

**Solution**: Before merging any plan record, enumerate `plans/` and take the
highest existing number + 1. On a discovered collision, renumber as a follow-up
change touching all four places together: the file name, the in-file `# Plan
NNN` heading, the INDEX active-work heading + its `See [Plan NNN](...)` link,
and the INDEX registry row — and note the renumber inside the record so the
history explains the duplicate reference it may leave in discussion threads
(#1377 → renumbered 260→261; #1366 → 259→262).

**Prevention**: The guard gap is recorded as a follow-up in
`plans/261-skill-catalog-cleanup-2026-12-15.md`; extend
`check-doc-consistency.mjs` to enforce unique `plans/NNN-` prefixes instead of
relying on session discipline.
