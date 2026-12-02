---
name: plans-index-hygiene
description: "Record and audit work in plans/ correctly: plan-file naming and wave tables, SHA citations that survive squash merges, the ADR register, and the guards that keep plans/INDEX.md truthful. Trigger on 'update INDEX', 'add a plan record', 'ADR register', 'SHA does not resolve', 'plans audit'."
category: knowledge-management
version: 1.0.0
compatibility: Repository-specific to do-knowledge-studio. Needs read access to plans/, git history, and `node scripts/check-doc-consistency.mjs`.
---

# Plans Index Hygiene

> The rule: **plans/INDEX.md is read as the delivery record of the whole
> repository.** A row that names a deleted file, a SHA that never merged, or a
> status the record contradicts is not a typo \u2014 it directs the next agent at
> work that does not exist (or at finished work as if it were open).

This skill distills Plans 222\u2013227: six consecutive plans each spent a wave
repairing the same drift class by hand \u2014 orphaned branch SHAs, missing ADR
register rows, statuses the record itself contradicts, and index rows pointing
at nonexistent plan files. LESSON-053 (GitHub's squash message comes from the
first commit, not the final state) is the root cause of most orphaned SHAs.

## When to Use

- Adding or updating a plan record in `plans/`
- Citing a commit SHA in a plan, INDEX row, or review reply
- Adding, accepting, or superseding an ADR in `plans/ADRs/`
- Anything that changes which plan files exist (renumbering, archiving)
- Before claiming "this was delivered in plan N" from the INDEX alone

## Recording a plan record

1. **Name**: `plans/NNN-slug-YYYY-MM-DD.md`. Take the next free number (numbers
   are unique per record; duplicates like the two 214s are tolerated as
   history but not created on purpose). Never write planning markdown in the
   repo root.
2. **Cite the merge, not the branch.** A squash merge keeps only the squash
   commit on `main`; branch SHAs stop resolving. Cite the squash commit, and
   if you must cite a branch SHA, say it is a branch SHA.
3. **Status vocabulary**: each wave row gets a real status word (Done,
   Rejected, Open, In review, Recorded). A plan whose waves are all Done moves
   to the "Completed plans" table, not the "Active work" section.
4. **Falsifiable close criteria**: end with criteria a command can falsify,
   and check them off only after running that command.

## Citing SHAs safely

- A SHA citation is **verified** when `git merge-base --is-ancestor <sha>
  main` (or `git cat-file -t <sha>`) resolves it. Cite what you verified.
- Squash merges orphan branch commits by design (Plans 225/226: 48 branch
  commits erased across 18 records). If a citation does not resolve, check
  whether the PR merged as a squash before assuming the history is wrong.
- Not every hex string is a commit: Actions run ids and fast-check seeds
  look like SHAs (Plan 225 found both). Name what the value actually is.
- A pushed head built on a stale base can silently revert `main`; bless a
  head with `git merge-base` + diff before treating its SHAs as landed
  (LESSON-043).

## ADR register rules

- Every decision record `plans/ADRs/NNN-slug.md` needs a row in an INDEX
  register table, and every row must point at its own file with a matching
  number (the `docs:check` guard fails otherwise, for records 058+ and,
  via the backfilled tables, 001\u2013057).
- The register's status must agree with the record's own `## Status` line.
  "Proposed" in the INDEX after the record says "Accepted" is the classic
  drift (Plan 223 caught ADR 048).
- A new ADR is not done until: the record file exists, the INDEX register has
  its row, `pnpm run docs:check` is green, and the status words match.

## The guards (run them; do not trust memory)

```bash
node scripts/check-doc-consistency.mjs   # register rows, status words, plan files exist
```

The guard fails on: a decision record with no register row, a row pointing at
a missing file, a wrong or duplicate file number, a status word disagreeing
with the record, and an index row naming a plan file that does not exist.
Anything the guard cannot see (e.g. a stale prose claim in PRODUCT.md) is a
guard gap \u2014 file it in `plans/`, do not silently fix and forget.

## Audit checklist (when the INDEX is suspected stale)

1. Every row's plan/ADR file exists and its number matches.
2. Every SHA cited resolves in git history, or is named as what it really is.
3. Every status word matches its record's own status line.
4. Every "open work" claim is re-checked against `main` (Plans 222/223 found
   rows claiming unmerged PRs that had merged nine days earlier).
5. `pnpm run docs:check` green after edits.

## Anti-patterns

- ❌ "The plan file is probably still there." → the guard exists because it
  was not
- ❌ Citing the branch commit you have checked out as the delivery SHA
- ❌ Writing "Done" in the INDEX while the record says "Open"
- ❌ Adding an ADR without a register row (fails `docs:check`)

## Related

- `verify-before-asserting` \u2014 a documented "finding" is a hypothesis until a
  command proves it (LESSON-055)
- `goap-planning` \u2014 decomposition before the plan record is written
- `agents-docs/LESSONS.md` \u2014 LESSON-043, LESSON-053
