## LESSON-071: Codacy-only findings cost a CI round trip each — the patterns need a local guard and the credentials need write scope

**Problem**: PR #1516 added a ~400-line Playwright fixture. It passed
`pnpm lint`, all three typechecks and the full quality gate locally, then cost
**four** CI round trips for static-analysis findings alone: three Codacy issues
(two `Generic Object Injection Sink`, one void-expression arrow shorthand), a
CodeQL issue (exception text reflected into a response body), and finally a
Semgrep `node-ssrf` finding that survived the first fix. Every one was a push →
~2–4 min commit gate → ~10–15 min CI → read annotations loop, and the last one
was a genuine false positive that could not be suppressed at all.

**Root Cause**: Three separate gaps, not one.

1. **The patterns were documented but not executable.** `agents-docs/GIT-WORKFLOW.md`
   already carries a table of exactly these Codacy findings and their fixes. A
   table in a document does not fail a build, and `pnpm lint` (ESLint with this
   repo's config) does not include the engines that flag them — Codacy runs
   ESLint8 plus Opengrep rules the local config never loads.
2. **Suppression was unavailable, and that is a credentials fact, not a CLI bug.**
   Reads on the PR succeed, while *every* write 404s:
   `codacy pull-request … --ignore-issue <resultDataId>` →
   `Resource not found (HTTP 404)`; `--reanalyze` → `Failed to request
   reanalysis: Not Found`; and the skill's discriminating probe
   `codacy repository gh <org> <repo> --reanalyze` fails the same way while
   `codacy repository` reads fine. That is a read-only token. The CLI is
   working; the stored credentials cannot write. So the sanctioned
   false-positive path (the `codacy` skill) was closed, and a finding that is
   false *by construction* still had to become a code change.
3. **The fixture had no fast test of its own mechanics.** It was e2e-only, and
   its only consumer needs a production build, `pnpm run start` and a browser.
   When the proxy was restructured for the scanner, two real regressions landed
   (dropped `content-encoding`; `http.request` rejecting a header array with a
   400) and each was detectable only by the slow path. A one-second node test
   against a stub upstream would have caught both at once.

**Solution**:

- A local guard, `scripts/check-static-analysis-hotspots.mjs`, wired into
  `scripts/lib/language-checks.sh` so the quality gate (and therefore the
  pre-commit hook) runs it. Three narrow detectors: settle-callback arrow
  shorthand, a computed-key write whose key comes from `Object.entries`, and an
  HTTP client called with a URL template interpolating request data.
- `--self-test` runs *before* the scan in the gate. Each detector must flag its
  own sample and leave a benign sample alone, so a regex that silently stops
  matching fails the gate instead of passing everything (LESSON-046/047).
- Changed-lines scope (`git diff <base>` of the **working tree**, not
  `base...HEAD`), mirroring Codacy's "new issues" semantics. Diffing commits
  alone makes a pre-commit run vacuous — the first version of this guard did
  exactly that and reported a clean tree with three planted defects committed
  to the index.

**Prevention (needs a human, recorded here)**:

- Give the agent environment a Codacy **account token with write scope**
  (`CODACY_API_TOKEN`) so `--ignore-issue … --ignore-reason FalsePositive`
  works. Until then, any finding that is genuinely a false positive must be
  triaged in the Codacy UI or fixed with a code change.
- Do **not** edit `.codacy.yml` to quiet a finding: it is an ignore config and
  `AGENTS.md` requires explicit approval. A suppression that costs one approval
  is cheaper than restructuring correct code, but it is not the agent's call.

**Prevention (process)**: when a change introduces an HTTP client, a header
bag, or a promise-settling callback, push a draft PR immediately and keep
working — static analysis runs while the rest of the change is written, instead
of serialising behind it.
