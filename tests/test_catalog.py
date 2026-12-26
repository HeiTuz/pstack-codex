import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.upstream import LOCK, ORIGIN, ROOT, PLUGIN, git

CORE = ROOT / PLUGIN
EXTRAS = ROOT / "plugins/pstack-extras"
PIN = json.loads((ROOT / LOCK).read_text())


class Catalog(unittest.TestCase):
    def test_official_inventory_and_playbook_routing(self):
        self.assertEqual(PIN["repository"], ORIGIN)
        self.assertEqual(PIN["path"], "pstack")
        for field in ("tree", "commit"):
            self.assertRegex(PIN[field], r"^[0-9a-f]{40}$")
        self.assertNotIn("pp", PIN["skills"], "Review the upstream and Codex skill name collision")
        expected = sorted(PIN["skills"] + ["pp"])
        self.assertEqual(sorted(p.name for p in (CORE / "skills").iterdir() if p.is_dir()), expected)
        mode = CORE / "skills/poteto-mode"
        self.assertEqual(sorted(p.stem for p in (mode / "playbooks").glob("*.md")), PIN["playbooks"])
        text = (mode / "SKILL.md").read_text().split("## Playbooks\n")[-1].lower()
        for name in PIN["playbooks"]:
            self.assertIn(name.replace("-", " "), text.replace("-", " "))
        help_text = (CORE / "skills/poteto-help/SKILL.md").read_text()
        for skill in expected:
            if not skill.startswith("principle-"):
                self.assertIn("$" + skill, help_text)

    def test_manifests_and_activation(self):
        market = json.loads((ROOT / ".agents/plugins/marketplace.json").read_text())
        self.assertEqual(market["name"], "heituz-pstack")
        self.assertEqual([i["name"] for i in market["plugins"]], [CORE.name, EXTRAS.name])
        for entry in market["plugins"]:
            plugin = ROOT / entry["source"]["path"]
            meta = json.loads((plugin / ".codex-plugin/plugin.json").read_text())
            self.assertEqual(meta["name"], entry["name"])
            self.assertEqual(meta["repository"], "https://github.com/HeiTuz/pstack-codex")
            self.assertEqual(meta["skills"], "./skills/")
            self.assertTrue((plugin / "LICENSE").is_file())
            self.assertTrue((plugin / "NOTICE").is_file())
            if plugin == CORE:
                self.assertEqual(meta["version"], json.loads((ROOT / "package.json").read_text())["version"])
                self.assertTrue((plugin / meta["hooks"]).is_file())
            else:
                self.assertNotIn("hooks", meta)
            for skill in (plugin / "skills").iterdir():
                if not skill.is_dir():
                    continue
                with self.subTest(name=skill.name):
                    body = (skill / "SKILL.md").read_text()
                    self.assertTrue(body.startswith("---\n"))
                    header = body.split("\n---\n", 1)[0]
                    self.assertRegex(header, r"(?m)^name: " + re.escape(skill.name) + "$")
                    self.assertRegex(header, r"(?m)^description: .+")
                    self.assertNotRegex(header, r"(?m)^(disable-model-invocation|icon|color|paths):")
                    metadata = (skill / "agents/openai.yaml").read_text()
                    implicit = "true" if skill.name == "setup-pstack" else "false"
                    self.assertIn("allow_implicit_invocation: " + implicit, metadata)
                    self.assertIn('default_prompt: "$' + skill.name + '"', metadata)

    def test_local_links_and_runtime_references(self):
        for plugin in [CORE, EXTRAS]:
            for doc in plugin.rglob("*.md"):
                if "node_modules" in doc.parts or "test" in doc.parts:
                    continue
                text = doc.read_text()
                self.assertNotRegex(text, r"\.cursor/|\.claude/|\bAskUserQuestion\b|\bsubagent_type\b|\.codex/sessions/|orchestrate\.md|check-plan\.mjs|pstack-for-codex:", str(doc))
                for match in re.findall(r"\]\(([^\s)]+)\)", text):
                    path = match.split("#")[0]
                    if path and not re.match(r"[a-z]+:|<", path):
                        destination = (doc.parent / path).resolve()
                        self.assertTrue(destination.is_relative_to(plugin) and destination.exists(), (doc, path))

    def test_worktree_audit_handles_explicit_base_and_paths_with_spaces(self):
        with tempfile.TemporaryDirectory(prefix="pstack fixture ") as directory:
            repo = Path(directory) / "primary"
            repo.mkdir()
            git(repo, "init", "-q", "-b", "main")
            git(repo, "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
                "commit", "--allow-empty", "-qm", "fixture")
            second = repo.parent / "second tree"
            git(repo, "worktree", "add", "-q", "-b", "topic", str(second))
            (second / "draft").write_text("untracked")
            script = CORE / "skills/poteto-mode/scripts/worktree-audit.sh"
            output = subprocess.check_output(["bash", str(script), "--base", "main", str(repo)],
                env=dict(os.environ, PSTACK_SKIP_GITHUB="1"), text=True)
            self.assertIn("YES\tscratch:1", output)
            self.assertIn("unknown\thold-wip\t", output)
            self.assertIn("second tree", output)
            self.assertEqual((second / "draft").read_text(), "untracked")

    def test_log_keeps_evidence_on_one_row(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "task.tsv"
            tool = CORE / "skills/show-me-your-work/scripts/log.sh"
            subprocess.run(["bash", str(tool), str(log), "design", "choice", "why", "=1+1\nsecond\tcolumn", "ok"], check=True)
            rows = log.read_text().splitlines()
            self.assertEqual(len(rows), 2)
            self.assertEqual(len(rows[1].split("\t")), 6)
            self.assertIn("'=1+1", rows[1])
