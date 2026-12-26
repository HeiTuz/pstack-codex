#!/usr/bin/env python3
"""Compare the official pstack subtree or stage a three-way update in a new worktree."""
import argparse
from contextlib import contextmanager
import difflib
import json
import hashlib
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://github.com/cursor/plugins.git"
PLUGIN = "plugins/pstack-codex"
LOCK = "upstream.lock.json"
AGENTS = {
    "agents/poteto-agent.md": "skills/poteto-mode/references/poteto-agent-prompt.md",
    "agents/comment-sicko.md": "skills/no-comments/references/comment-sicko-prompt.md",
}


def git(repo, *args, data=None):
    return subprocess.run(["git", "-C", str(repo), *args], input=data,
                          stdout=subprocess.PIPE, check=True).stdout


def value(repo, *args, **kwargs):
    return git(repo, *args, **kwargs).decode().strip()


def target(name):
    if name in AGENTS:
        return AGENTS[name]
    if name.startswith(("skills/", "assets/")) or name == "LICENSE":
        return name
    return None


def inventory(repo, rev):
    entries = {}
    for row in git(repo, "ls-tree", "-rz", rev + ":pstack").split(b"\0"):
        if not row:
            continue
        meta, name = row.decode().split("\t", 1)
        mode, kind, oid = meta.split()
        if mode not in ("100644", "100755") or kind != "blob":
            raise ValueError(f"Review non-regular upstream file: {name!r}")
        forbidden = {".git", ".gitmodules", ".gitattributes", ".gitignore", "node_modules", "..", "."}
        unsafe = any(part.lower() in forbidden for part in name.split("/"))
        if any(ord(c) < 32 or c == "\\" for c in name) or (target(name) and unsafe):
            raise ValueError(f"Review unsafe upstream path: {name!r}")
        entries[name] = (mode, oid)
    return entries


def snapshot(repo, rev):
    rev = value(repo, "rev-parse", "--verify", rev + "^{commit}")
    files = inventory(repo, rev)
    manifest = json.loads(git(repo, "show", rev + ":pstack/.cursor-plugin/plugin.json"))
    if manifest.get("name") != "pstack" or not re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"]):
        raise ValueError("Unexpected upstream pstack manifest")
    lock = {
        "repository": ORIGIN,
        "path": "pstack",
        "commit": rev,
        "tree": value(repo, "rev-parse", rev + ":pstack"),
        "version": manifest["version"],
        "files": len(files),
        "skills": sorted(p.split("/")[1] for p in files if re.fullmatch(r"skills/[^/]+/SKILL.md", p)),
        "playbooks": sorted(Path(p).stem for p in files if re.fullmatch(r"skills/poteto-mode/playbooks/[^/]+\.md", p)),
    }
    return lock, files


def encode(lock):
    return (json.dumps(lock, indent=2) + "\n").encode()


def fetch(repo, ref):
    if ref != "main" and not re.fullmatch("[0-9a-f]{40}", ref):
        raise ValueError("Specify main or a full Cursor commit SHA")
    git(repo, "fetch", "-q", "--no-tags", "--depth=1", "--filter=blob:none", "origin", ref)
    return value(repo, "rev-parse", "FETCH_HEAD")


def changes(before, after):
    for path in sorted(before.keys() | after.keys()):
        if before.get(path) != after.get(path):
            action = "A" if path not in before else "D" if path not in after else "M"
            yield action, path


def project(repo, lock, files, parent=None):
    # Use Git blobs directly. No extraction, checkout, clean filters or execution of upstream code.
    paths = {LOCK: ("100644", value(repo, "hash-object", "-w", "--stdin", data=encode(lock)))}
    seen = set()
    for name, entry in files.items():
        destination = target(name)
        if destination is None:
            continue
        if destination.casefold() in seen:
            raise ValueError(f"Duplicate destination: {destination}")
        seen.add(destination.casefold())
        paths[f"{PLUGIN}/{destination}"] = entry
    git(repo, "read-tree", "--empty")
    records = "".join(f"{mode} {oid}\t{name}\0" for name, (mode, oid) in sorted(paths.items()))
    git(repo, "update-index", "-z", "--index-info", data=records.encode())
    tree = value(repo, "write-tree")
    parents = ["-p", parent] if parent else []
    return value(repo, "-c", "user.name=pstack sync", "-c", "user.email=sync@example.invalid",
                 "commit-tree", tree, *parents, "-m", "Cursor pstack " + lock["commit"])


def scaffold(worktree, base, latest):
    """Add explicit-only metadata to newly introduced skills. Keep edits reviewable."""
    added = sorted(set(latest["skills"]) - set(base["skills"]))
    for name in added:
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", name):
            print("Review skill name:", name)
            continue
        folder = worktree / PLUGIN / "skills" / name
        skill = folder / "SKILL.md"
        metadata = folder / "agents/openai.yaml"
        if not skill.is_file() or metadata.exists() or metadata.parent.is_symlink():
            continue
        text = skill.read_text()
        if not text.startswith("---\n") or "\n---\n" not in text:
            continue
        header, body = text.split("\n---\n", 1)
        if "name: " + name not in header.splitlines():
            continue
        header = re.sub(r"(?m)^disable-model-invocation: true$", "", header).rstrip()
        skill.write_text(header + "\n---\n" + body)
        label = name.replace("-", " ").title()
        metadata.parent.mkdir(exist_ok=True)
        metadata.write_text(
            f'interface:\n  display_name: "{label}"\n  short_description: "Run the {label} workflow."\n'
            f'  default_prompt: "${name}"\npolicy:\n  allow_implicit_invocation: false\n'
        )
        git(worktree, "add", "--", str(metadata), str(skill))
        print("New skill: review Codex tools, activation, UI text and poteto-help for", name)
    for name in sorted(set(base["skills"]) - set(latest["skills"])):
        print("Removed skill: check remaining Codex files and references for", name)


def candidate(root, latest):
    suffix = latest[0]["commit"][:12]
    return root.with_name(f"{root.name}-sync-{suffix}"), "sync/pstack-" + suffix


def stage(root, repo, base, latest):
    if git(root, "status", "--porcelain"):
        raise ValueError("Commit or set aside local changes before preparing an update.")
    worktree, branch = candidate(root, latest)
    if worktree.exists() or git(root, "branch", "--list", branch):
        raise ValueError(f"Existing update preserved. Inspect {branch} / {worktree}")
    git(root, "worktree", "add", "-q", "-b", branch, str(worktree), "HEAD")
    print(f"Candidate: {branch}\ncd {shlex.quote(str(worktree))}", flush=True)
    result = apply_update(worktree, repo, base, latest)
    if not result:
        print("Review git diff --cached, including host-specific changes. Run npm test before committing.")
    return result


def apply_update(worktree, repo, base, latest):
    old = project(repo, *base)
    new = project(repo, *latest, parent=old)
    # Batch-fetch only missing blobs of the two projected trees before packing.
    for revision in (old, new):
        git(repo, "archive", "--format=tar", revision)
    pack = git(repo, "pack-objects", "--stdout", "--revs", data=(new + "\n").encode())
    git(worktree, "index-pack", "--stdin", data=pack)
    pick = subprocess.run(["git", "-C", str(worktree), "-c", "rerere.enabled=false",
                             "cherry-pick", "--no-commit", "-Xno-renames", new],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if pick.returncode:
        print(pick.stdout.rstrip())
        print("Update needs review. Check git status in the candidate and resolve any conflicts there.")
        return pick.returncode
    scaffold(worktree, base[0], latest[0])
    return 0


def blob_id(file):
    data = file.read_bytes()
    header = f"blob {len(data)}\0".encode()
    return hashlib.sha1(header + data, usedforsecurity=False).hexdigest()


def audit(root, repo, lock, files, requested):
    mapped = {target(name): name for name in files if target(name)}
    if requested:
        if requested not in mapped:
            raise ValueError("Expected a mapped path such as skills/architect/SKILL.md")
        raw = git(repo, "show", lock["commit"] + ":pstack/" + mapped[requested])
        local = (root / PLUGIN / requested).read_bytes()
        for line in difflib.unified_diff(raw.decode().splitlines(), local.decode().splitlines(),
                                         "Cursor/" + mapped[requested], "Codex/" + requested, lineterm=""):
            print(line)
        return 0
    changed = missing = 0
    for path, name in sorted(mapped.items()):
        local = root / PLUGIN / path
        if local.is_symlink() or not local.is_file():
            missing += 1
            print("missing", path)
        elif (blob_id(local) != files[name][1]
              or bool(local.stat().st_mode & 0o111) != (files[name][0] == "100755")):
            changed += 1
            print("adapted", path)
    print(f"{len(mapped)} mapped, {len(mapped)-missing-changed} exact, {changed} adapted, {missing} missing")
    return int(bool(missing))


@contextmanager
def source(root, origin=ORIGIN):
    pinned = json.loads((root / LOCK).read_text())
    with tempfile.TemporaryDirectory(prefix="pstack-source-") as directory:
        repo = Path(directory)
        git(repo, "init", "-q")
        git(repo, "remote", "add", "origin", origin)
        git(repo, "config", "remote.origin.promisor", "true")
        git(repo, "config", "remote.origin.partialclonefilter", "blob:none")
        base = snapshot(repo, fetch(repo, pinned["commit"]))
        if pinned != base[0]:
            raise ValueError("Lock does not match the pinned upstream tree. Check the source before updating.")
        yield repo, base


def describe(base, latest):
    new = latest[0]
    print(f"Cursor pstack {base[0]['version']} ({base[0]['commit'][:12]}) -> {new['version']} ({new['commit']})")
    if base[0]["tree"] == new["tree"]:
        print("Already current. The official pstack subtree is unchanged.")
        return False
    for code, path in changes(base[1], latest[1]):
        print(code, "merge " if target(path) else "review", path)
    print(f"https://github.com/cursor/plugins/compare/{base[0]['commit']}...{new['commit']}")
    return True


def run(root, action, ref="main", requested=None, origin=ORIGIN):
    with source(root, origin) as (repo, base):
        if action == "audit":
            return audit(root, repo, *base, requested)
        latest = snapshot(repo, fetch(repo, ref))
        if not describe(base, latest):
            return 0
        if action == "check":
            print("To prepare this exact candidate: npm run upstream:update -- --ref " + latest[0]["commit"])
            return 0
        return stage(root, repo, base, latest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "update", "audit"))
    parser.add_argument("path", nargs="?", help="Audit one path relative to the plugin root")
    parser.add_argument("--ref", default="main", help="main or a full Cursor commit SHA")
    args = parser.parse_args()
    if args.path and args.action != "audit":
        parser.error("A path is only valid for audit")
    try:
        return run(ROOT, args.action, args.ref, args.path)
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        print(f"upstream: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
