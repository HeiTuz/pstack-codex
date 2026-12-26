"""Exercise the updater with local Git fixtures and in-memory Codex responses."""
import asyncio
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from scripts import sync_mac as mac
from scripts.upstream import PLUGIN, git, value


class MacSync(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="pstack fixture ")
        self.addCleanup(tmp.cleanup)
        self.enterContext(redirect_stdout(StringIO()))
        self.home = Path(tmp.name)
        self.repo = self.home / "port"
        self.cache = self.home / "cache"
        self.source = self.repo / PLUGIN
        (self.source / "skills/demo").mkdir(parents=True)
        (self.source / "skills/demo/SKILL.md").write_text("original")
        (self.source / "hooks").mkdir()
        (self.source / "hooks/hooks.json").write_text(json.dumps({
            "hooks": {"SessionStart": [{"hooks": [{"type": "command"}]}]}
        }))
        git(self.repo, "init", "-q", "-b", "main")
        git(self.repo, "add", ".")
        git(self.repo, "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
            "commit", "-qm", "fixture")
        self.sha = value(self.repo, "rev-parse", "HEAD")
        shutil.copytree(self.source, self.cache)
        self.skills = {"errors": [], "skills": [{
            "name": "pstack-codex:demo", "pluginId": mac.PLUGIN_ID, "enabled": True,
            "path": str(self.cache / "skills/demo/SKILL.md")
        }]}
        self.hooks = {"errors": [], "hooks": [{
            "eventName": "sessionStart", "enabled": True, "pluginId": mac.PLUGIN_ID,
            "trustStatus": "trusted", "sourcePath": str(self.cache / "hooks/hooks.json"), "currentHash": "abc"
        }]}

    def test_blob_mode_membership_and_symlinks(self):
        def check():
            return mac.check_files(self.repo, self.sha, self.cache)
        self.assertEqual(check(), 2)
        file = self.cache / "skills/demo/SKILL.md"
        file.chmod(0o755)
        with self.assertRaises(ValueError):
            check()
        file.chmod(0o644)
        extra = self.cache / "extra"
        extra.write_text("new")
        with self.assertRaises(ValueError):
            check()
        extra.unlink()
        file.write_text("edited")
        with self.assertRaises(ValueError):
            check()
        file.unlink()
        with self.assertRaises(ValueError):
            check()
        file.symlink_to(self.source / "skills/demo/SKILL.md")
        with self.assertRaises(ValueError):
            check()

    def test_local_changes_and_unexpected_sources_block_upgrade(self):
        git(self.repo, "remote", "add", "origin", mac.URL)
        meta = {"source_type": "git", "source": mac.URL, "ref_name": None, "revision": self.sha}
        (self.repo / ".codex-marketplace-install.json").write_text(json.dumps(meta))
        market = {"name": mac.MARKET, "marketplaceSource": mac.SOURCE, "root": str(self.repo)}
        item = {"pluginId": mac.PLUGIN_ID, "installed": True, "enabled": True,
                "marketplaceSource": mac.SOURCE, "source": {"source": "local", "path": str(self.source)}}
        with patch.object(mac, "cli", return_value={"marketplaces": [market], "installed": [item]}):
            with patch.dict(market, marketplaceSource={}), self.assertRaisesRegex(ValueError, "Git marketplace"):
                mac.installation(self.home)
            with patch.dict(item, enabled=False), self.assertRaisesRegex(ValueError, "enabled"):
                mac.installation(self.home)
            (self.repo / "local-notes").write_text("keep")
            with self.assertRaisesRegex(ValueError, "local changes"):
                mac.installation(self.home)

    def test_fresh_add_without_receipt_still_checks_the_git_source(self):
        git(self.repo, "remote", "add", "origin", mac.URL)
        market = {"name": mac.MARKET, "marketplaceSource": mac.SOURCE, "root": str(self.repo)}
        with patch.object(mac, "cli", return_value={"marketplaces": [market], "installed": []}):
            with self.assertRaisesRegex(ValueError, "Expected only"):
                mac.installation(self.home)
            git(self.repo, "remote", "set-url", "origin", "file:///unexpected")
            with self.assertRaisesRegex(ValueError, "origin"):
                mac.installation(self.home)

    def test_post_upgrade_revision_is_checked_before_registry(self):
        old = "f" * 40
        with patch.object(mac, "installation", return_value=(old, self.cache)), \
                patch.object(mac, "upgrade") as upgrade, patch.object(mac, "verify_registries") as scan, \
                patch.object(mac, "profiles"), patch.object(mac, "git"):
            with self.assertRaisesRegex(ValueError, "different revision"):
                mac.sync_mac(self.repo, self.sha)
            upgrade.assert_called_once_with(self.repo, self.sha)
            scan.assert_not_called()

    def test_profile_receipt_preserves_edits(self):
        mac.profiles(self.home)
        files = []
        (self.home / "agents").mkdir()
        for role in ("pstack-poteto-agent", "pstack-comment-sicko"):
            path = f"agents/{role}.toml"
            (self.home / path).write_bytes(b"original\n")
            files.append({"path": path, "sha256": hashlib.sha256(b"original\n").hexdigest(),
                          "template": "template", "prompt": "prompt", "model_policy": {"toml": {}}})
        receipt = {"owner": "pstack-codex/setup-pstack", "scope": "user", "schema_version": 1, "files": files}
        (self.home / "pstack-codex-agent-receipt.json").write_text(json.dumps(receipt))
        (self.cache / "template").write_text("{{MODEL_CONFIG}}\n{{PROMPT}}")
        (self.cache / "prompt").write_text("original")
        mac.profiles(self.home, self.cache)
        (self.cache / "prompt").write_text("changed role")
        with self.assertRaisesRegex(ValueError, "Refresh owned"):
            mac.profiles(self.home, self.cache)
        file = self.home / files[0]["path"]
        file.write_text("custom")
        with self.assertRaises(ValueError):
            mac.profiles(self.home)
        self.assertEqual(file.read_text(), "custom")

    def test_live_registry_must_match_the_selected_cache(self):
        def check():
            return mac.check_registry("fixture", self.cache, self.skills, self.hooks)
        self.assertTrue(check())
        hook = self.hooks["hooks"][0]
        for status in ("modified", "untrusted", None):
            with patch.dict(hook, trustStatus=status):
                self.assertFalse(check())
        for item in (hook, self.skills["skills"][0]):
            with patch.dict(item, enabled=False), self.assertRaises(ValueError):
                check()
        for item in (self.hooks, self.skills):
            key = "hooks" if item is self.hooks else "skills"
            for entries in ([], item[key] * 2):
                with patch.dict(item, {key: entries}), self.assertRaises(ValueError):
                    check()
        with patch.dict(hook, sourcePath="/other/hooks.json"), self.assertRaises(ValueError):
            check()
        with patch.dict(self.skills, errors=[{"path": mac.MARKET}]), self.assertRaises(ValueError):
            check()

    def test_both_clients_report_pending_approval(self):
        self.hooks["hooks"][0]["trustStatus"] = "modified"
        with patch.object(mac, "DESKTOP", {"Desktop": self.repo / PLUGIN / "hooks/hooks.json"}), \
                patch.object(mac, "registry", return_value=(self.skills, self.hooks)) as scan:
            self.assertFalse(asyncio.run(mac.verify_registries(self.cache)))
            self.assertEqual(scan.await_count, 2)

    def test_verify_only_and_repeat_do_not_call_upgrade(self):
        with patch.object(mac, "installation", return_value=(self.sha, self.cache)) as state, \
                patch.object(mac, "upgrade") as upgrade, patch.object(mac, "verify_registries") as scan, \
                patch.object(mac, "profiles"):
            scan.return_value = True
            self.assertEqual(mac.sync_mac(self.repo, self.sha), 0)
            scan.return_value = False
            with redirect_stdout(StringIO()) as output:
                self.assertEqual(mac.sync_mac(self.repo, self.sha, verify_only=True), 2)
            self.assertIn("/hooks", output.getvalue())
            state.return_value = ("f" * 40, self.cache)
            with self.assertRaises(ValueError):
                mac.sync_mac(self.repo, self.sha, verify_only=True)
            upgrade.assert_not_called()

    def test_upgrade_uses_only_staged_sha_in_child_process(self):
        refs = f"{self.sha}\tHEAD\n{self.sha}\trefs/heads/main\n"
        before = dict(os.environ)
        with patch.object(subprocess, "check_output", return_value=refs) as remote, \
                patch.object(mac, "cli") as cli:
            def inspect(*args, env):
                self.assertEqual(args, ("marketplace", "upgrade", mac.MARKET))
                self.assertEqual(env["GIT_ALLOW_PROTOCOL"], "file")
                self.assertEqual(env["GIT_CONFIG_VALUE_0"], mac.URL)
                result = subprocess.run(["git", "ls-remote", mac.URL, "HEAD", "refs/heads/main"],
                                        env=env, text=True, check=True, stdout=subprocess.PIPE)
                self.assertEqual(set(result.stdout.splitlines()), set(refs.splitlines()))
                return {"selectedMarketplaces": [mac.MARKET], "errors": []}
            cli.side_effect = inspect
            mac.upgrade(self.repo, self.sha)
            self.assertEqual(dict(os.environ), before)
            remote.return_value = refs.replace(self.sha, "f" * 40)
            with self.assertRaisesRegex(ValueError, "Remote main moved"):
                mac.upgrade(self.repo, self.sha)
            cli.assert_called_once()
