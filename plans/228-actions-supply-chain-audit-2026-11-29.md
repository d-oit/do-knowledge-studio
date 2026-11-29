# Plan 228: Actions supply-chain audit — zizmor in CI and the actions.lock evaluation (2026-11-29)

**Goal**: Close the two 2026-era supply-chain gaps above the existing SHA pinning
(issue #1213): static analysis of the workflow files themselves, and an
evaluation of GitHub's workflow dependency lockfile while it is in public
preview.

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Add zizmor static analysis to the security workflow | Done | `actions-audit` job in `.github/workflows/security-scan.yml` runs `zizmorcore/zizmor-action` (SHA-pinned) over the workflow files with annotation output |
| 2 | Evaluate `.github/workflows/actions.lock` | Recorded | Adopt when the lockfile reaches GA (see evaluation below); a spike is not warranted while the preview requires per-repository opt-in with no API for automated refresh |
| 3 | Dependabot grouping to cut dev-dependency PR noise | Done | `dev-minor-and-patch` groups (dependency-type `development`, patch + minor) on the root and all three workspace package entries in `.github/dependabot.yml` |

## Wave 1 — zizmor

The repo already pins every `uses:` ref to a full commit SHA and enforces that
in `scripts/validate-github-actions-shas.sh`; every workflow declares a
`permissions:` block. What SHA-pinning cannot catch is the pattern class above
the pin:

- **impostor-commit** — a SHA that only exists in an attacker's fork still
  resolves under the parent repository's name;
- **expression injection** — `${{ }}` interpolation into `run:` from
  attacker-controlled context;
- **dangerous permissions / `pull_request_target` misuse**;
- **ref-confusion** — a ref that resolves differently between checkout and use.

The `actions-audit` job runs `zizmorcore/zizmor-action@<sha>` with
`advanced-security: false` and `annotations: true`, so findings appear as PR
annotations without a code-scanning upload dependency. `online-audits` stays
enabled so the impostor-commit audit can run against the GitHub API.

`actionlint` is deliberately not added: `yaml-lint.yml` already runs
`reviewdog/action-actionlint` (SHA-pinned), which covers the syntax/schema gap.

## Wave 2 — `.github/workflows/actions.lock` (evaluation, recorded)

GitHub's workflow dependency lockfile (public preview, October 2026) records
the commit of every direct *and transitive* action dependency; Actions then
runs the recorded commit even if a tag moves. That closes the transitive-trust
gap a direct-dependency SHA pin cannot.

- **Adopt when GA.** The preview requires per-repository opt-in with no API for
  automated refresh; locking a preview format into CI now adds a maintenance
  surface for no gain over the existing SHA pins plus zizmor.
- **Re-evaluate at GA**: generate `actions.lock`, wire `scripts/validate-github-actions-shas.sh`
  to also verify the lockfile, and re-run `check-workflow-hygiene.sh`.
- Follow-up recorded here rather than in a spike, because the preview offers no
  migration path worth automating before GA.

## Wave 3 — Dependabot grouping

`dev-minor-and-patch` groups (`dependency-type: "development"`, patch + minor)
on the root npm entry and the three workspace package entries, cutting dev PR
noise to one weekly PR per manifest. Security updates bypass groups and the
cooldown entirely (Dependabot semantics), so the security posture is unchanged.
`scripts/check-dependency-downgrades.sh` and its BATS suite are unaffected:
grouping changes PR grouping, not version resolution.
