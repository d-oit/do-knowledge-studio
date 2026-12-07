#!/usr/bin/env python3
"""Control-plane facts for the release pipeline (do-knowledge-studio tooling).

Adapted from d-o-hub/do-harness `scripts/release_identity.py`. Same four
fail-closed entry points; the green-main gate reads this repo's `CI` workflow
(`.github/workflows/ci-and-labels.yml`) instead of `verify.yml`, and the
expected Release asset set is the build-provenance pair this pipeline
publishes (no registry exists — every package is private and Vercel deploys
`main`).

Entry points:

  resolve          --repo --event --event-ref --event-sha --tag --candidate-sha
                   [--publish]     -> JSON {mode, release_sha, release_tag}
  require-main     --repo --sha     -> 0 only for the current, green `main` push
  receipt          --repo --tag     -> the tag when the release is complete,
                                       nothing when it is proved incomplete,
                                       exit 2 when the facts are unreadable
  existing-release --repo --tag     -> `absent` or `reusable`; refuses a draft,
                                       mutable, or differently-asseted release

Modes: `dry-run` (dispatch naming neither tag nor candidate; never publishes,
never tags), `candidate` (dispatch naming the already-green `main` commit the
new tag will point at), `tagged` (a `v*` tag push, or a dispatch naming an
existing tag for recovery).
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess  # nosec B404 - read-only git/gh children with fixed argv
import sys

TAG_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
MAIN_REF = "refs/heads/main"
TAG_PREFIX = "refs/tags/"
STATUS_PREFIX = "release/verified/"
# Workflow *file name* backing the `CI` run (ci-and-labels.yml). The API
# addresses workflows by file name, not by the display `name:`.
GREEN_WORKFLOW = "ci-and-labels.yml"
RELEASE_WORKFLOW = "release.yml"
VERIFIED_BY = "github-actions[bot]"
# The exact asset names a complete Release for `tag` must carry. Provenance
# only: `build-info.json` binds tag->commit->version, `checksums.txt` covers
# both files. Anything else means a different artifact set than this pipeline
# builds, and a recovery must not reuse it.
ASSETS = ("build-info.json", "checksums.txt")
RUN_URL_RE = re.compile(r"^https://[^/]+/[^/]+/[^/]+/actions/runs/(\d+)$")
HTTP_STATUS_RE = re.compile(r"HTTP (\d{3})")


class FactsError(Exception):
    """The remote state could not be read: never reported as a verdict."""


class Refusal(Exception):
    """The inputs or the observed state forbid the requested operation."""


def expected_assets(tag: str) -> set[str]:
    return set(ASSETS)


def require_tag(tag: str) -> None:
    if not TAG_RE.match(tag):
        raise Refusal(f"tag {tag!r} is not a plain vMAJOR.MINOR.PATCH release tag")


def require_sha(value: str, label: str) -> None:
    if not SHA_RE.match(value):
        raise Refusal(f"{label} {value!r} is not a full 40-hex commit SHA")


class GitRefs:
    """Fully qualified ref lookups against one remote (local path or URL)."""

    def __init__(self, remote: str, cwd: str = ".") -> None:
        self.remote = remote
        self.cwd = cwd

    def _ls(self, ref: str) -> dict[str, str]:
        proc = subprocess.run(  # nosec B603 B607 - fixed argv, no shell
            ["git", "ls-remote", self.remote, ref, f"{ref}^{{}}"],
            cwd=self.cwd,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise FactsError(f"git ls-remote {ref} failed: {proc.stderr.strip()}")
        rows: dict[str, str] = {}
        for line in proc.stdout.splitlines():
            sha, _, name = line.partition("\t")
            if name:
                rows[name] = sha
        return rows

    def commit_of_ref(self, ref: str) -> str | None:
        rows = self._ls(ref)
        return rows.get(f"{ref}^{{}}") or rows.get(ref)

    def commit_of_oid(self, oid: str) -> str | None:
        proc = subprocess.run(  # nosec B603 B607 - fixed argv, no shell
            ["git", "rev-parse", "--verify", f"{oid}^{{commit}}"],
            cwd=self.cwd,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            return None
        return proc.stdout.strip() or None


class GithubApi:
    """Read-only GitHub API facts, through `gh api` so auth stays in one place."""

    def __init__(self, repo: str) -> None:
        if not re.match(r"^[^/\s]+/[^/\s]+$", repo):
            raise Refusal(f"repository {repo!r} is not OWNER/NAME")
        self.repo = repo

    def _get(self, path: str) -> tuple[int, object | None]:
        proc = subprocess.run(  # nosec B603 B607 - fixed argv, no shell
            ["gh", "api", "--method", "GET", path],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0:
            try:
                return 200, json.loads(proc.stdout)
            except json.JSONDecodeError as err:
                raise FactsError(f"gh api {path} returned unparsable JSON: {err}") from err
        match = HTTP_STATUS_RE.search(proc.stderr)
        status = int(match.group(1)) if match else 0
        if status == 404:
            return 404, None
        raise FactsError(
            f"gh api {path} failed (status {status or 'unknown'}): {proc.stderr.strip()}"
        )

    def _object(self, status: int, body: object | None, label: str) -> dict:
        if not isinstance(body, dict):
            raise FactsError(f"{label} is not a JSON object")
        return body

    def workflow_runs(self, workflow: str, query: str) -> list[dict]:
        status, body = self._get(
            f"repos/{self.repo}/actions/workflows/{workflow}/runs?{query}&per_page=100"
        )
        if status == 404:
            return []
        runs = self._object(status, body, f"{workflow} runs").get("workflow_runs")
        if not isinstance(runs, list):
            raise FactsError(f"{workflow} runs response has no workflow_runs array")
        return [run for run in runs if isinstance(run, dict)]

    def green_main_push(self, sha: str) -> bool:
        """Whether `sha` completed a successful `CI` *push* run on main."""
        return any(
            run.get("head_sha") == sha
            and run.get("event") == "push"
            and run.get("head_branch") == "main"
            and run.get("conclusion") == "success"
            for run in self.workflow_runs(GREEN_WORKFLOW, f"head_sha={sha}&event=push")
        )

    def release(self, tag: str) -> dict | None:
        status, body = self._get(f"repos/{self.repo}/releases/tags/{tag}")
        if status == 404:
            return None
        release = self._object(status, body, f"release {tag}")
        assets = release.get("assets")
        if not isinstance(assets, list):
            raise FactsError(f"release {tag} response has no assets array")
        names = set()
        for asset in assets:
            if not isinstance(asset, dict) or not isinstance(asset.get("name"), str):
                raise FactsError(f"release {tag} has a malformed asset entry")
            names.add(asset["name"])
        return {
            "draft": release.get("draft") is True,
            "immutable": release.get("immutable") is True,
            "assets": names,
        }

    def statuses(self, ref: str) -> list[dict]:
        status, body = self._get(f"repos/{self.repo}/commits/{ref}/statuses")
        if status == 404:
            return []
        if not isinstance(body, list):
            raise FactsError(f"commit statuses for {ref} are not a JSON array")
        return [entry for entry in body if isinstance(entry, dict)]

    def run(self, run_id: str) -> dict:
        status, body = self._get(f"repos/{self.repo}/actions/runs/{run_id}")
        if status == 404:
            raise FactsError(f"workflow run {run_id} does not exist")
        return self._object(status, body, f"workflow run {run_id}")


def validate_existing_release(api: GithubApi, tag: str) -> str:
    release = api.release(tag)
    if release is None:
        return "absent"
    if release["draft"]:
        raise Refusal(f"release {tag} is a draft; publish or delete it before releasing")
    if not release["immutable"]:
        raise Refusal(f"release {tag} is mutable; an immutable release is required")
    expected = expected_assets(tag)
    if release["assets"] != expected:
        missing = ", ".join(sorted(expected - release["assets"])) or "none"
        extra = ", ".join(sorted(release["assets"] - expected)) or "none"
        raise Refusal(
            f"release {tag} carries a different asset set (missing: {missing}; "
            f"extra: {extra}); an immutable release cannot be repaired, so a "
            "forward version is required"
        )
    return "reusable"


def resolve(
    repo: str,
    event: str,
    event_ref: str,
    event_sha: str,
    tag: str,
    candidate_sha: str,
    publish: bool,
    refs: GitRefs,
    api: GithubApi,
) -> dict[str, str]:
    if event == "push":
        if not event_ref.startswith(TAG_PREFIX):
            raise Refusal(f"a push release must be a tag push, not {event_ref!r}")
        pushed = event_ref[len(TAG_PREFIX):]
        if tag and tag != pushed:
            raise Refusal(f"--tag {tag!r} disagrees with the pushed tag {pushed!r}")
        require_tag(pushed)
        if candidate_sha:
            raise Refusal("--candidate-sha is a dispatch input; a tag push names its own commit")
        return _tagged(pushed, event_sha, refs, api)

    if event != "workflow_dispatch":
        raise Refusal(f"event {event!r} is not a release trigger")
    if event_ref != MAIN_REF:
        raise Refusal(f"a release dispatch must run on {MAIN_REF}, not {event_ref!r}")
    if publish and not tag:
        raise Refusal("--publish requires a tag; a dry run never publishes")
    if candidate_sha:
        return _candidate(tag, candidate_sha, refs, api)
    if tag:
        return _tagged(tag, "", refs, api)
    require_sha(event_sha, "the dispatched commit")
    return {"mode": "dry-run", "release_sha": event_sha, "release_tag": ""}


def _tagged(tag: str, event_sha: str, refs: GitRefs, api: GithubApi) -> dict[str, str]:
    require_tag(tag)
    peeled = refs.commit_of_ref(TAG_PREFIX + tag)
    if peeled is None:
        raise Refusal(f"tag {tag} does not exist; a recovery dispatch cannot invent it")
    if event_sha:
        require_sha(event_sha, "the pushed commit")
        as_commit = refs.commit_of_oid(event_sha) or event_sha
        if as_commit != peeled:
            raise Refusal(f"tag {tag} peels to {peeled}, but this push carries {as_commit}")
    validate_existing_release(api, tag)
    return {"mode": "tagged", "release_sha": peeled, "release_tag": tag}


def _candidate(tag: str, candidate_sha: str, refs: GitRefs, api: GithubApi) -> dict[str, str]:
    require_tag(tag)
    require_sha(candidate_sha, "the candidate commit")
    if not api.green_main_push(candidate_sha):
        raise Refusal(f"{candidate_sha} has no successful CI push run on main")
    head = refs.commit_of_ref(MAIN_REF)
    if head is None:
        raise FactsError("refs/heads/main does not resolve")
    if head != candidate_sha:
        raise Refusal(f"main is at {head}, not the candidate {candidate_sha}")
    if refs.commit_of_ref(TAG_PREFIX + tag) is not None:
        raise Refusal(f"tag {tag} already exists; a candidate release never moves a tag")
    return {"mode": "candidate", "release_sha": candidate_sha, "release_tag": tag}


def require_main(sha: str, refs: GitRefs, api: GithubApi) -> None:
    require_sha(sha, "the candidate commit")
    head = refs.commit_of_ref(MAIN_REF)
    if head is None:
        raise FactsError("refs/heads/main does not resolve")
    if head != sha:
        raise Refusal(f"main advanced to {head}; the candidate {sha} is no longer current")
    if not api.green_main_push(sha):
        raise Refusal(f"{sha} has no successful CI push run on main")


def receipt(repo: str, tag: str, api: GithubApi) -> str | None:
    require_tag(tag)
    release = api.release(tag)
    if release is None or release["draft"] or not release["immutable"]:
        return None
    if release["assets"] != expected_assets(tag):
        return None
    context = STATUS_PREFIX + tag
    matching = [entry for entry in api.statuses(tag) if entry.get("context") == context]
    if not matching:
        return None
    status = matching[0]
    if status.get("state") != "success":
        return None
    creator = status.get("creator") or {}
    if not isinstance(creator, dict) or creator.get("login") != VERIFIED_BY:
        return None
    target = status.get("target_url")
    if not isinstance(target, str):
        raise FactsError(f"status {context} carries no target_url")
    match = RUN_URL_RE.match(target)
    if not match or f"/{repo}/" not in target:
        raise FactsError(f"status {context} targets {target!r}, not a run of {repo}")
    run = api.run(match.group(1))
    if run.get("conclusion") != "success":
        return None
    workflow_path = str(run.get("path") or "")
    if workflow_path.rsplit("/", 1)[-1] != RELEASE_WORKFLOW:
        raise FactsError(f"status {context} targets {workflow_path!r}, not {RELEASE_WORKFLOW}")
    return tag


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    def common(command: argparse.ArgumentParser) -> None:
        command.add_argument("--repo", required=True, help="OWNER/NAME of the released repository")
        command.add_argument("--remote", default="origin", help="git remote or path for ref facts")
        command.add_argument("--root", default=".", help="checkout the ref queries run in")

    resolve_cmd = sub.add_parser("resolve", help="decide mode, release commit and tag")
    common(resolve_cmd)
    for flag in ("--event", "--event-ref", "--event-sha", "--tag", "--candidate-sha"):
        resolve_cmd.add_argument(flag, default="")
    resolve_cmd.add_argument("--publish", action="store_true")

    main_cmd = sub.add_parser("require-main", help="assert a current, green main commit")
    common(main_cmd)
    main_cmd.add_argument("--sha", default="")

    receipt_cmd = sub.add_parser("receipt", help="report whether a release is complete")
    common(receipt_cmd)
    receipt_cmd.add_argument("--tag", default="")

    existing_cmd = sub.add_parser("existing-release", help="classify an existing Release")
    common(existing_cmd)
    existing_cmd.add_argument("--tag", default="")

    args = parser.parse_args(argv)
    refs = GitRefs(args.remote, cwd=args.root)
    api = GithubApi(args.repo)
    try:
        if args.command == "resolve":
            facts = resolve(
                args.repo,
                args.event,
                args.event_ref,
                args.event_sha,
                args.tag,
                args.candidate_sha,
                args.publish,
                refs,
                api,
            )
            print(json.dumps(facts))
            return 0
        if args.command == "require-main":
            require_main(args.sha, refs, api)
            return 0
        if args.command == "receipt":
            settled = receipt(args.repo, args.tag, api)
            if settled:
                print(settled)
            return 0
        print(validate_existing_release(api, args.tag))
        return 0
    except Refusal as err:
        print(f"release_identity: {err}", file=sys.stderr)
        return 1
    except FactsError as err:
        print(f"release_identity: unreadable state: {err}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
