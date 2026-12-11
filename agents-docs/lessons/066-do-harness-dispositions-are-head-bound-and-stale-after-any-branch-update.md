## LESSON-066: do-harness dispositions are head-bound — any branch update stales them and re-blocks the sweep

**Problem**: A PR unblocked by dispositioning bot comments (`do-harness pr
disposition … --head <sha>`) flipped back to
`blocked: conversation_needs_triage` after the sweep updated its base or after
new commits were pushed, even though nothing new was said.

**Root Cause**: Dispositions are recorded against a full head commit SHA. A
base update, a dependabot recreate, or a lockfile push changes the head; every
disposition bound to the old head stops counting as assessed, and the
disposition marker comments the tool posts (`<!-- do-harness-disposition:v1 -->`,
authored as `d-oit`) become triage items *themselves*.

**Solution**: Re-read `needs_triage` from `do-harness pr ready --format json`,
re-disposition every item bound to the *current* head (including the stale
marker comments — they resolve as `non-actionable`), and only then re-run
`do-harness pr sweep`. The new marker comments for the current head are
recognised automatically, so the loop converges after one extra pass.

**Prevention**:
- After any push to a PR branch, expect `conversation_needs_triage` to return
  and budget one re-triage pass before the merge sweep.
- Triage order: resolve review threads via GraphQL first, then disposition
  comments — a resolved thread can still leave its comment in `needs_triage`.
