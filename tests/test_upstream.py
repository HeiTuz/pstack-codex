"""Offline tests using small real Git repositories."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import json
import tempfile
import unittest

from scripts.upstream import LOCK, PLUGIN, encode, git, run, snapshot, target, value


def save(folder, name, content):
    path = folder / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)


def commit(repo):
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "fixture")
    return value(repo, "rev-parse", "HEAD")


class Upstream(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="pstack test ")
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "source"
        self.root = Path(tmp.name) / "port"
        for repo in (self.source, self.root):
            repo.mkdir()
            git(repo, "init", "-q", "-b", "main")
            git(repo, "config", "user.name", "Fixture")
            git(repo, "config", "user.email", "fixture@example.invalid")
            git(repo, "config", "uploadpack.allowFilter", "true")
            git(repo, "config", "uploadpack.allowAnySHA1InWant", "true")
        self.pstack = self.source / "pstack"
        self.plugin = self.root / PLUGIN
        save(self.pstack, ".cursor-plugin/plugin.json", '{"name":"pstack","version":"1.2.3"}')
        save(self.pstack, "skills/demo/SKILL.md", "Cursor\nline2\nline3\nline4\nold\n")
        save(self.pstack, "skills/to-delete/SKILL.md", "remove")
        save(self.pstack, "agents/poteto-agent.md", "old prompt")
        save(self.pstack, "README.md", "source guide")
        self.before = commit(self.source)
        lock, files = snapshot(self.source, self.before)
        for name in files:
            if target(name):
                save(self.plugin, target(name), (self.pstack / name).read_text())
        (self.root / LOCK).write_bytes(encode(lock))
        save(self.plugin, "skills/demo/SKILL.md", "Codex\nline2\nline3\nline4\nold\n")
        save(self.plugin, "hooks/hooks.json", "local hook")
        save(self.root, "README.md", "local guide")
        self.head = commit(self.root)

    def sync(self, action="update", ref="main"):
        capture = StringIO()
        with redirect_stdout(capture):
            status = run(self.root, action, ref, origin=self.source.as_uri())
        self.assertEqual(value(self.root, "rev-parse", "HEAD"), self.head)
        self.assertEqual(json.loads((self.root / LOCK).read_text())["commit"], self.before)
        self.assertEqual(value(self.root, "status", "--porcelain"), "")
        return status, capture.getvalue()

    def candidate(self, sha):
        return self.root.with_name("port-sync-" + sha[:12])

    def test_only_subtree_matters(self):
        save(self.source, "other/plugin.md", "other")
        tip = commit(self.source)
        status, output = self.sync()
        self.assertEqual(status, 0)
        self.assertIn("Already current", output)
        self.assertFalse(self.candidate(tip).exists())

    def test_check_and_pinned_three_way_update(self):
        save(self.pstack, "skills/demo/SKILL.md", "Cursor\nline2\nline3\nline4\nnew\n")
        save(self.pstack, "skills/new/SKILL.md", "---\nname: new\ndescription: test\ndisable-model-invocation: true\n---\nnew skill")
        (self.pstack / "skills/to-delete/SKILL.md").unlink()
        save(self.pstack, "agents/poteto-agent.md", "new prompt")
        save(self.pstack, "README.md", "new source guide")
        save(self.pstack, "assets/image.png", "a\0b")
        save(self.pstack, "skills/demo/entry", "executable")
        (self.pstack / "skills/demo/entry").chmod(0o755)
        tip = commit(self.source)
        candidate = self.candidate(tip)
        status, output = self.sync("check")
        self.assertEqual(status, 0)
        self.assertIn("A merge  skills/new/SKILL.md", output)
        self.assertIn("D merge  skills/to-delete/SKILL.md", output)
        self.assertIn("M review README.md", output)
        self.assertFalse(candidate.exists())
        save(self.pstack, "skills/new/SKILL.md", "later head")
        commit(self.source)
        self.assertEqual(self.sync(ref=tip)[0], 0)
        plugin = candidate / PLUGIN
        self.assertEqual((plugin / "skills/demo/SKILL.md").read_text(), "Codex\nline2\nline3\nline4\nnew\n")
        self.assertEqual((plugin / "skills/new/SKILL.md").read_text(), "---\nname: new\ndescription: test\n---\nnew skill")
        self.assertIn('default_prompt: "$new"', (plugin / "skills/new/agents/openai.yaml").read_text())
        self.assertTrue((plugin / "skills/demo/entry").stat().st_mode & 0o111)
        self.assertFalse((plugin / "skills/to-delete/SKILL.md").exists())
        self.assertEqual((plugin / target("agents/poteto-agent.md")).read_text(), "new prompt")
        self.assertEqual((plugin / "assets/image.png").read_bytes(), b"a\0b")
        self.assertEqual((plugin / "hooks/hooks.json").read_text(), "local hook")
        self.assertEqual((candidate / "README.md").read_text(), "local guide")
        lock = json.loads((candidate / LOCK).read_text())
        self.assertEqual(lock["commit"], tip)
        self.assertEqual(lock["skills"], ["demo", "new"])
        self.assertEqual(value(candidate, "rev-parse", "HEAD"), self.head)
        self.assertTrue(git(candidate, "diff", "--cached", "--name-only"))
        with self.assertRaisesRegex(ValueError, "Existing update preserved"):
            self.sync(ref=tip)

    def test_conflicts_leave_both_versions_in_candidate_only(self):
        save(self.pstack, "skills/demo/SKILL.md", "New upstream\nline2\nline3\nline4\nold\n")
        tip = commit(self.source)
        self.assertNotEqual(self.sync()[0], 0)
        candidate = self.candidate(tip)
        path = PLUGIN + "/skills/demo/SKILL.md"
        self.assertTrue(value(candidate, "show", ":2:" + path).startswith("Codex"))
        self.assertTrue(value(candidate, "show", ":3:" + path).startswith("New upstream"))
        self.assertTrue((self.root / path).read_text().startswith("Codex"))

    def test_delete_modify_requires_review(self):
        (self.pstack / "skills/demo/SKILL.md").unlink()
        tip = commit(self.source)
        self.assertNotEqual(self.sync()[0], 0)
        self.assertIn("UD " + PLUGIN, value(self.candidate(tip), "status", "--porcelain"))

    def test_reject_dirty_or_wrong_pin(self):
        save(self.pstack, "skills/new/SKILL.md", "new")
        tip = commit(self.source)
        save(self.root, "local.txt", "preserve")
        with self.assertRaisesRegex(ValueError, "local changes"):
            self.sync()
        self.assertFalse(self.candidate(tip).exists())
        self.assertEqual((self.root / "local.txt").read_text(), "preserve")
        pin = json.loads((self.root / LOCK).read_text())
        pin["version"] = "9.9.9"
        (self.root / LOCK).write_bytes(encode(pin))
        with self.assertRaisesRegex(ValueError, "Lock does not match"):
            self.sync()

    def test_refuses_symlinks(self):
        (self.pstack / "skills/link").symlink_to("../../outside")
        tip = commit(self.source)
        with self.assertRaisesRegex(ValueError, "non-regular"):
            self.sync()
        self.assertFalse(self.candidate(tip).exists())
