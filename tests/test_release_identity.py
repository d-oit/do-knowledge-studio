"""Hermetic tests for scripts/release_identity.py.

Covers the fail-closed control plane the release workflows depend on:
tag/SHA validation, resolve modes (dry-run/candidate/tagged), require-main,
receipt, and existing-release classification. Every test uses in-memory fakes;
nothing touches the network, git, or gh.
"""

import importlib.util
from pathlib import Path

import pytest

SPEC = importlib.util.spec_from_file_location(
    "release_identity",
    str(Path(__file__).resolve().parent.parent / "scripts" / "release_identity.py"),
)
assert SPEC is not None and SPEC.loader is not None
ri = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ri)

SHA_A = "a" * 40
SHA_B = "b" * 40
REPO = "owner/name"
RUN_URL = "https://github.com/owner/name/actions/runs/123"


class FakeRefs:
    def __init__(self, refs=None, oids=None):
        self.refs = dict(refs or {})
        self.oids = dict(oids or {})

    def commit_of_ref(self, ref):
        return self.refs.get(ref)

    def commit_of_oid(self, oid):
        if oid in self.oids:
            return self.oids[oid]
        if len(oid) == 40 and all(c in "0123456789abcdef" for c in oid):
            return oid
        return None


class FakeApi:
    def __init__(
        self,
        green_shas=(),
        release=None,
        statuses=(),
        run=None,
    ):
        self.green_shas = set(green_shas)
        self._release = release
        self._statuses = list(statuses)
        self._run = run

    def green_main_push(self, sha):
        return sha in self.green_shas

    def release(self, tag):
        return self._release

    def statuses(self, ref):
        return list(self._statuses)

    def run(self, run_id):
        if self._run is None:
            raise ri.FactsError(f"workflow run {run_id} does not exist")
        return dict(self._run)


def good_release():
    return {
        "draft": False,
        "immutable": True,
        "assets": {"build-info.json", "checksums.txt"},
    }


def good_status(run_id="123"):
    return {
        "context": "release/verified/v0.3.0",
        "state": "success",
        "creator": {"login": "github-actions[bot]"},
        "target_url": f"https://github.com/{REPO}/actions/runs/{run_id}",
    }


def test_require_tag_accepts_plain_version():
    ri.require_tag("v0.3.0")


def test_require_tag_rejects_bad_shapes():
    for bad in ["0.3.0", "v0.3", "v0.3.0-rc1", "latest", ""]:
        with pytest.raises(ri.Refusal):
            ri.require_tag(bad)


def test_require_sha_rejects_short_and_uppercase():
    with pytest.raises(ri.Refusal):
        ri.require_sha("abc", "the candidate commit")
    with pytest.raises(ri.Refusal):
        ri.require_sha("A" * 40, "the candidate commit")
    ri.require_sha(SHA_A, "the candidate commit")


def test_resolve_dry_run_names_no_tag_or_commit():
    refs = FakeRefs()
    api = FakeApi()
    facts = ri.resolve(
        REPO, "workflow_dispatch", "refs/heads/main", SHA_A, "", "", False, refs, api
    )
    assert facts == {"mode": "dry-run", "release_sha": SHA_A, "release_tag": ""}


def test_resolve_dry_run_rejects_short_sha():
    with pytest.raises(ri.Refusal):
        ri.resolve(
            REPO,
            "workflow_dispatch",
            "refs/heads/main",
            "abc",
            "",
            "",
            False,
            FakeRefs(),
            FakeApi(),
        )


def test_resolve_dry_run_rejects_publish_without_tag():
    with pytest.raises(ri.Refusal):
        ri.resolve(
            REPO,
            "workflow_dispatch",
            "refs/heads/main",
            SHA_A,
            "",
            "",
            True,
            FakeRefs(),
            FakeApi(),
        )


def test_resolve_candidate_needs_current_green_main():
    refs = FakeRefs(refs={"refs/heads/main": SHA_A})
    api = FakeApi(green_shas={SHA_A})
    facts = ri.resolve(
        REPO,
        "workflow_dispatch",
        "refs/heads/main",
        SHA_A,
        "v0.3.0",
        SHA_A,
        False,
        refs,
        api,
    )
    assert facts == {
        "mode": "candidate",
        "release_sha": SHA_A,
        "release_tag": "v0.3.0",
    }


def test_resolve_candidate_refuses_without_green_ci():
    refs = FakeRefs(refs={"refs/heads/main": SHA_A})
    with pytest.raises(ri.Refusal):
        ri.resolve(
            REPO,
            "workflow_dispatch",
            "refs/heads/main",
            SHA_A,
            "v0.3.0",
            SHA_A,
            False,
            refs,
            FakeApi(green_shas=set()),
        )


def test_resolve_candidate_refuses_when_main_advanced():
    refs = FakeRefs(refs={"refs/heads/main": SHA_B})
    api = FakeApi(green_shas={SHA_A})
    with pytest.raises(ri.Refusal):
        ri.resolve(
            REPO,
            "workflow_dispatch",
            "refs/heads/main",
            SHA_B,
            "v0.3.0",
            SHA_A,
            False,
            refs,
            api,
        )


def test_resolve_candidate_refuses_existing_tag():
    refs = FakeRefs(
        refs={"refs/heads/main": SHA_A, "refs/tags/v0.3.0": SHA_B},
    )
    api = FakeApi(green_shas={SHA_A})
    with pytest.raises(ri.Refusal):
        ri.resolve(
            REPO,
            "workflow_dispatch",
            "refs/heads/main",
            SHA_A,
            "v0.3.0",
            SHA_A,
            False,
            refs,
            api,
        )


def test_resolve_push_requires_tag_push():
    with pytest.raises(ri.Refusal):
        ri.resolve(
            REPO,
            "push",
            "refs/heads/main",
            SHA_A,
            "",
            "",
            False,
            FakeRefs(),
            FakeApi(),
        )


def test_resolve_tag_push_peels_to_pushed_commit():
    refs = FakeRefs(
        refs={"refs/tags/v0.3.0": SHA_A},
        oids={SHA_A: SHA_A},
    )
    api = FakeApi(release=None)
    facts = ri.resolve(
        REPO, "push", "refs/tags/v0.3.0", SHA_A, "", "", False, refs, api
    )
    assert facts["mode"] == "tagged"
    assert facts["release_sha"] == SHA_A


def test_resolve_tag_push_refuses_peel_mismatch():
    refs = FakeRefs(
        refs={"refs/tags/v0.3.0": SHA_B},
        oids={SHA_A: SHA_A},
    )
    with pytest.raises(ri.Refusal):
        ri.resolve(
            REPO,
            "push",
            "refs/tags/v0.3.0",
            SHA_A,
            "",
            "",
            False,
            refs,
            FakeApi(release=None),
        )


def test_resolve_recovery_dispatch_uses_existing_tag():
    refs = FakeRefs(refs={"refs/tags/v0.3.0": SHA_A})
    api = FakeApi(release=None)
    facts = ri.resolve(
        REPO,
        "workflow_dispatch",
        "refs/heads/main",
        SHA_A,
        "v0.3.0",
        "",
        False,
        refs,
        api,
    )
    assert facts == {
        "mode": "tagged",
        "release_sha": SHA_A,
        "release_tag": "v0.3.0",
    }


def test_require_main_accepts_current_green_commit():
    ri.require_main(
        SHA_A,
        FakeRefs(refs={"refs/heads/main": SHA_A}),
        FakeApi(green_shas={SHA_A}),
    )


def test_require_main_refuses_advanced_main():
    with pytest.raises(ri.Refusal):
        ri.require_main(
            SHA_A,
            FakeRefs(refs={"refs/heads/main": SHA_B}),
            FakeApi(green_shas={SHA_A}),
        )


def test_require_main_refuses_red_ci():
    with pytest.raises(ri.Refusal):
        ri.require_main(
            SHA_A,
            FakeRefs(refs={"refs/heads/main": SHA_A}),
            FakeApi(green_shas=set()),
        )


def test_receipt_returns_tag_when_complete():
    api = FakeApi(
        release=good_release(),
        statuses=[good_status()],
        run={"conclusion": "success", "path": ".github/workflows/release.yml"},
    )
    assert ri.receipt(REPO, "v0.3.0", api) == "v0.3.0"


def test_receipt_is_none_when_unfinished():
    # No release yet.
    assert ri.receipt(REPO, "v0.3.0", FakeApi(release=None)) is None
    # Draft releases never count.
    draft = good_release()
    draft["draft"] = True
    api = FakeApi(release=draft, statuses=[good_status()])
    assert ri.receipt(REPO, "v0.3.0", api) is None
    # A failed status never counts.
    failed = good_status()
    failed["state"] = "failure"
    api = FakeApi(
        release=good_release(),
        statuses=[failed],
        run={"conclusion": "success", "path": ".github/workflows/release.yml"},
    )
    assert ri.receipt(REPO, "v0.3.0", api) is None


def test_receipt_is_none_when_run_did_not_succeed():
    api = FakeApi(
        release=good_release(),
        statuses=[good_status()],
        run={"conclusion": "failure", "path": ".github/workflows/release.yml"},
    )
    assert ri.receipt(REPO, "v0.3.0", api) is None


def test_receipt_rejects_status_pointing_at_another_workflow():
    api = FakeApi(
        release=good_release(),
        statuses=[good_status()],
        run={"conclusion": "success", "path": ".github/workflows/ci-and-labels.yml"},
    )
    with pytest.raises(ri.FactsError):
        ri.receipt(REPO, "v0.3.0", api)


def test_existing_release_absent_and_reusable():
    assert ri.validate_existing_release(FakeApi(release=None), "v0.3.0") == "absent"
    api = FakeApi(release=good_release())
    assert ri.validate_existing_release(api, "v0.3.0") == "reusable"


def test_existing_release_refuses_draft_mutable_or_wrong_assets():
    draft = good_release()
    draft["draft"] = True
    with pytest.raises(ri.Refusal):
        ri.validate_existing_release(FakeApi(release=draft), "v0.3.0")
    mutable = good_release()
    mutable["immutable"] = False
    with pytest.raises(ri.Refusal):
        ri.validate_existing_release(FakeApi(release=mutable), "v0.3.0")
    wrong = good_release()
    wrong["assets"] = {"build-info.json"}
    with pytest.raises(ri.Refusal):
        ri.validate_existing_release(FakeApi(release=wrong), "v0.3.0")
