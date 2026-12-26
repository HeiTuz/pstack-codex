"""Update the official port, require GitHub CI and verify an existing Mac installation."""
import argparse
import fcntl
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from scripts import github_ci as github
from scripts import upstream
from scripts.sync_mac import sync_mac
from scripts.upstream import ROOT, PLUGIN, LOCK, git, value

MANIFESTS = {".cursor-plugin/plugin.json", "plugin.json"}
CORE_META = PLUGIN + "/.codex-plugin/plugin.json"


def prose_only(before, after):
    """Only typographic edits to ordinary lines. Skill wording itself controls behavior."""
    def typography(line):
        normalized = line.translate(str.maketrans({"‘": "'", "’": "'", "“": '"', "”": '"'}))
        return re.sub(r" +", " ", normalized.removesuffix("."))

    left, right = before.splitlines(), after.splitlines()
    if len(left) != len(right):
        return False
    fenced = False
    frontmatter = left[:1] == ["---"]
    for index, (old, new) in enumerate(zip(left, right)):
        if old.lstrip().startswith(("```", "~~~")):
            fenced = not fenced
        if old == new:
            if frontmatter and index and old == "---":
                frontmatter = False
            continue
        if fenced or frontmatter or any(re.search(r"^\s|[`~$<>\[\]{}\\]|https?://", line)
                                         for line in (old, new)):
            return False
        if typography(old) != typography(new):
            return False
    return True


def review_reasons(repo, base, latest, wording):
    old, before = base
    new, after = latest
    if tuple(map(int, new["version"].split("."))) < tuple(map(int, old["version"].split("."))):
        yield "upstream version decreased"
    for code, name in upstream.changes(before, after):
        if code != "M" or before[name][0] != "100644" or after[name][0] != "100644":
            yield name
            continue
        if name in MANIFESTS:
            previous, current = (json.loads(git(repo, "cat-file", "blob", files[name][1]))
                                 for files in (before, after))
            if (previous.pop("version") != old["version"] or current.pop("version") != new["version"]
                    or previous != current):
                yield name
        elif name == "README.md" or re.fullmatch(r"docs/guide/[a-z0-9-]+\.md", name):
            # These host guides are never copied to the port.
            continue
        elif (re.fullmatch(r"skills/[a-z0-9-]+/(?:SKILL|(?:references|playbooks)/[a-z0-9-]+)\.md", name)
              and not name.startswith("skills/setup-pstack/") and "agent" not in name):
            original, updated = (git(repo, "cat-file", "blob", files[name][1]).decode()
                                 for files in (before, after))
            if not prose_only(original, updated):
                wording.append(name)
        else:
            yield name


def replace_one(folder, name, before, after):
    file = folder / name
    text = file.read_text()
    if text.count(before) != 1:
        raise ValueError(f"Review the version or link in {name}")
    file.write_text(text.replace(before, after))
    git(folder, "add", "--", name)


def release_metadata(folder, old, new):
    replace_one(folder, "README.md", f"/tree/{old['commit']}/pstack", f"/tree/{new['commit']}/pstack")
    if old["version"] != new["version"]:
        for name, key in [("README.md", "pstack "), ("README.ko.md", "공식 ")]:
            replace_one(folder, name, key + old["version"], key + new["version"])
    if git(folder, "diff", "--cached", "--name-only", "--", PLUGIN):
        previous = json.loads((folder / "package.json").read_text())["version"]
        major, minor, patch = map(int, previous.split("."))
        version = f"{major}.{minor}.{patch + 1}"
        for name in ("package.json", CORE_META):
            replace_one(folder, name, f'"version": "{previous}"', f'"version": "{version}"')
        print(f"Core {previous} -> {version}")


def clean_main(root, expected=None):
    if (value(root, "branch", "--show-current") != "main"
            or git(root, "status", "--porcelain", "--untracked-files=all")):
        raise ValueError("Use a clean main checkout. Local work was preserved.")
    if value(root, "remote", "get-url", "origin") != github.URL:
        raise ValueError(f"Expected origin {github.URL}")
    head = value(root, "rev-parse", "HEAD")
    if expected and head != expected:
        raise ValueError("Local main changed during update. Retry from a clean checkout.")
    return head


def green_main(root, expected=None, tree=None):
    start = clean_main(root)
    sha = github.main_sha()
    if expected and sha != expected:
        raise ValueError("Remote main moved after the merge. Retry the update.")
    github.wait_ci(sha)
    if start != sha:
        git(root, "fetch", "-q", "--no-tags", "origin", "refs/heads/main")
        if value(root, "rev-parse", "FETCH_HEAD") != sha:
            raise ValueError("Fetched main does not match the tested revision.")
    if tree and value(root, "rev-parse", sha + "^{tree}") != tree:
        raise ValueError("Merged main differs from the tested candidate.")
    if start != sha:
        clean_main(root, start)
        git(root, "merge", "--ff-only", "--no-overwrite-ignore", sha)
    clean_main(root, sha)
    return sha


def validate(folder):
    subprocess.run(["git", "diff", "--cached", "--check"], cwd=folder, check=True)
    subprocess.run(["npm", "test"], cwd=folder, check=True)
    subprocess.run(["npm", "run", "test:install"], cwd=folder, check=True)


def release_branch(parent, latest):
    return f"sync/auto-{latest[0]['tree'][:12]}-{parent[:12]}"


def resume_revision(folder, repo, parent, latest):
    """Preserve a pending pin across unrelated commits in the Cursor monorepo."""
    branch = release_branch(parent, latest)
    ref = "refs/heads/" + branch
    if not git(folder, "ls-remote", "--refs", github.URL, ref):
        return latest
    git(folder, "fetch", "-q", "--no-tags", github.URL, ref)
    prior = json.loads(git(folder, "show", "FETCH_HEAD:" + LOCK))
    if prior == latest[0]:
        return latest
    if prior["tree"] == latest[0]["tree"] and re.fullmatch("[0-9a-f]{40}", prior["commit"]):
        saved = upstream.snapshot(repo, upstream.fetch(repo, prior["commit"]))
        if saved[0] == prior:
            print(f"Resuming the same official tree at {prior['commit']}.")
            return saved
    raise ValueError(f"Existing remote branch differs. Preserved {branch}.")


def push_candidate(folder, branch, parent, tree, title):
    """A retry can reuse only the exact independently reconstructed tree and parent."""
    ref = "refs/heads/" + branch
    if git(folder, "ls-remote", "--refs", github.URL, ref):
        git(folder, "fetch", "-q", "--no-tags", github.URL, ref)
        head = value(folder, "rev-parse", "FETCH_HEAD")
        if value(folder, "show", "-s", "--format=%P %T", head) != f"{parent} {tree}":
            raise ValueError(f"Existing remote branch differs. Preserved {branch}.")
        return head
    head = value(folder, "-c", "user.name=HeiTuz", "-c", "user.email=HeiTuz@users.noreply.github.com",
                 "commit-tree", tree, "-p", parent, "-m", title)
    # Empty expected value makes this a create-only push, including during a race.
    git(folder, "push", "--quiet", f"--force-with-lease={ref}:", github.URL, f"{head}:{ref}")
    return head


def publish(root, folder, parent, base, latest, wording):
    old, new = base[0], latest[0]
    tree = value(folder, "write-tree")
    try:
        validate(folder)
    except subprocess.CalledProcessError:
        return None
    if (value(folder, "write-tree") != tree or git(folder, "diff", "--name-only")
            or value(folder, "rev-parse", "HEAD") != parent):
        raise ValueError("Candidate changed while testing. Nothing was pushed.")
    clean_main(root, parent)
    if github.main_sha() != parent:
        raise ValueError("Remote main changed while testing. Retry the update.")
    branch = release_branch(parent, latest)
    title = f"Sync official pstack {new['version']} ({new['commit'][:12]})"
    body = (f"[Official changes](https://github.com/cursor/plugins/compare/{old['commit']}...{new['commit']})\n\n"
            "The maintainer update command prepared this candidate. Local tests and an isolated "
            "Codex installation passed. Merge requires CI on this PR and installation requires CI on main.")
    if wording:
        body += "\n\nReview the changed skill instructions before merging. This PR will not auto-merge."
    head = push_candidate(folder, branch, parent, tree, title)
    number = github.ensure_pr(branch, head, parent, title, body)
    if wording:
        github.wait_ci(head, branch, number)
        print("Review changed skill instructions:", *wording, sep="\n  ")
        raise ValueError(f"PR #{number} passed CI. Review and merge it, then rerun npm run pstack:update.")
    merged = github.merge_after_ci(number, branch, head, parent)
    return green_main(root, merged, tree)


def integrate(root, parent, repo, base, latest):
    wording = []
    reasons = list(review_reasons(repo, base, latest, wording))
    folder, branch = upstream.candidate(root, latest)
    if folder.exists() or git(root, "branch", "--list", branch):
        raise ValueError(f"Existing review preserved: {branch} / {folder}")
    if not reasons:
        # Rebuild from a clean base each time. No untracked work or prior edits can be published.
        with tempfile.TemporaryDirectory(prefix="pstack-candidate-") as directory:
            scratch = Path(directory)
            git(root, "clone", "-q", "--no-local", "--single-branch", "-b", "main", str(root), directory)
            if value(scratch, "rev-parse", "HEAD") != parent:
                raise ValueError("Local main moved while preparing the candidate.")
            latest = resume_revision(scratch, repo, parent, latest)
            if upstream.apply_update(scratch, repo, base, latest):
                reasons = ["three-way merge conflict"]
            else:
                release_metadata(scratch, base[0], latest[0])
                merged = publish(root, scratch, parent, base, latest, wording)
                if merged:
                    return merged
                reasons = ["local validation failed"]
    print("Review required:", *reasons, sep="\n  ")
    clean_main(root, parent)
    upstream.stage(root, repo, base, latest)
    raise ValueError("Candidate preserved for review. No automatic publication or installation.")


def update(root, verify_only=False, mac_only=False):
    if verify_only:
        return sync_mac(root, value(root, "rev-parse", "HEAD"), verify_only=True)
    sha = green_main(root)
    if not mac_only:
        with upstream.source(root) as (repo, base):
            latest = upstream.snapshot(repo, upstream.fetch(repo, "main"))
            if upstream.describe(base, latest):
                sha = integrate(root, sha, repo, base, latest)
    clean_main(root, sha)
    if github.main_sha() != sha:
        raise ValueError("Remote main moved. Retry before installing.")
    return sync_mac(root, sha)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    flags = parser.add_mutually_exclusive_group()
    flags.add_argument("--verify-only", action="store_true", help="Check the installation against local HEAD only")
    flags.add_argument("--mac-only", action="store_true", help="Use CI-verified main without importing Cursor changes")
    args = parser.parse_args()
    try:
        lock = Path(value(ROOT, "rev-parse", "--path-format=absolute", "--git-common-dir")) / "pstack-update.lock"
        with lock.open("a") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise ValueError("Another pstack update is running.") from error
            return update(ROOT, **vars(args))
    except (OSError, ValueError, KeyError, TypeError, IndexError, subprocess.SubprocessError) as error:
        print(f"pstack:update stopped: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
