"""The release gate must fail closed on stale, incomplete or unrelated CI evidence."""
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import patch

from scripts import github_ci as gh


class Github(unittest.TestCase):
    def setUp(self):
        self.enterContext(redirect_stdout(StringIO()))
        self.api = self.enterContext(patch.object(gh, "api"))
        self.run_info = {
            "head_sha": "a", "head_branch": "sync/demo", "event": "pull_request",
            "head_repository": {"full_name": gh.REPO}, "pull_requests": [{"number": 5}],
            "path": ".github/workflows/ci.yml", "id": 42, "run_number": 42,
            "status": "completed", "conclusion": "success", "html_url": "link",
        }
        self.jobs = [{"name": name, "status": "completed", "conclusion": "success",
                      "head_sha": "a"} for name in gh.JOBS]
        self.pr = {"number": 5, "state": "open", "draft": False, "html_url": "url",
                   "head": {"ref": "sync/demo", "sha": "a", "repo": {"full_name": gh.REPO}},
                   "base": {"ref": "main", "sha": "b", "repo": {"full_name": gh.REPO}},
                   "mergeable_state": "clean", "mergeable": True}

    def wait(self):
        return gh.wait_ci("a", "sync/demo", 5, timeout=0)

    def test_polls_until_all_required_jobs_pass(self):
        self.api.side_effect = [
            {"workflow_runs": []},
            {"workflow_runs": [dict(self.run_info, status="queued", conclusion=None)]},
            {"workflow_runs": [self.run_info]}, {"jobs": self.jobs, "total_count": 3}]
        with patch.object(gh.time, "sleep"):
            self.assertEqual(gh.wait_ci("a", "sync/demo", 5), "link")
        self.assertIn("actions/workflows/ci.yml/runs?", self.api.call_args_list[0].args[0])

    def test_ignores_other_events_repositories_revisions_and_prs(self):
        for override in [{"event": "push"}, {"head_repository": {"full_name": "other/fork"}},
                         {"head_sha": "b"}, {"head_branch": "other"}, {"path": "other.yml"},
                         {"pull_requests": [{"number": 15}]}]:
            with self.subTest(override=override), self.assertRaises(TimeoutError):
                self.api.return_value = {"workflow_runs": [dict(self.run_info, **override)]}
                self.wait()

    def test_never_falls_back_to_an_older_success(self):
        self.api.return_value = {"workflow_runs": [
            self.run_info, dict(self.run_info, run_number=43, conclusion="failure")]}
        with self.assertRaisesRegex(ValueError, "did not pass"):
            self.wait()

    def test_missing_skipped_or_wrong_commit_fails(self):
        for jobs in [self.jobs[:-1], [dict(j, conclusion="skipped") for j in self.jobs],
                     [dict(j, head_sha="wrong") for j in self.jobs]]:
            self.api.side_effect = [{"workflow_runs": [self.run_info]},
                                    {"jobs": jobs, "total_count": len(jobs)}]
            with self.assertRaisesRegex(ValueError, "CI jobs"):
                self.wait()

    def test_existing_pr_must_be_open_and_identical(self):
        self.api.return_value = [self.pr]
        self.assertEqual(gh.ensure_pr("sync/demo", "a", "b", "title", "body"), 5)
        self.api.assert_called_once()
        for change in [{"state": "closed"}, {"draft": True}, {"base": dict(self.pr["base"], sha="c")},
                       {"head": dict(self.pr["head"], repo={"full_name": "fork/a"})}]:
            self.api.return_value = [dict(self.pr, **change)]
            with self.assertRaises(ValueError):
                gh.ensure_pr("sync/demo", "a", "b", "title", "body")

    def test_rechecks_main_and_matches_head_on_merge(self):
        with patch.object(gh, "wait_ci") as wait:
            self.api.side_effect = [self.pr, {"object": {"sha": "changed"}}]
            with self.assertRaisesRegex(ValueError, "mergeable"):
                gh.merge_after_ci(5, "sync/demo", "a", "b")
            wait.assert_called_once_with("a", "sync/demo", 5)
            self.api.side_effect = [self.pr, {"object": {"sha": "b"}}, {"merged": True, "sha": "c"}]
            self.assertEqual(gh.merge_after_ci(5, "sync/demo", "a", "b"), "c")
            self.api.assert_called_with("pulls/5/merge", "PUT", sha="a", merge_method="squash")
