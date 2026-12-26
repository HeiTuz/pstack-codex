"""Refresh the installed pstack marketplace and inspect Codex's live registries."""
import asyncio
import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from scripts.github_ci import URL
from scripts.upstream import PLUGIN, blob_id, git, value

MARKET = "heituz-pstack"
NAME = "pstack-codex"
PLUGIN_ID = f"{NAME}@{MARKET}"
SOURCE = {"sourceType": "git", "source": URL}
DESKTOP = {
    "ChatGPT.app": Path("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"),
    "Codex.app": Path("/Applications/Codex.app/Contents/Resources/codex"),
}


def cli(*args, env=None):
    result = subprocess.run(["codex", "plugin", *args, "--json"], cwd=Path.home(), env=env,
                            stdout=subprocess.PIPE, check=True, timeout=120)
    return json.loads(result.stdout)


def check_files(root, sha, folder):
    """Compare with committed blobs, including ignored files and executable bits."""
    expected = {}
    for record in git(root, "ls-tree", "-rz", f"{sha}:{PLUGIN}").decode().split("\0"):
        if record:
            meta, name = record.split("\t", 1)
            mode, kind, oid = meta.split()
            if mode not in ("100644", "100755") or kind != "blob":
                raise ValueError(f"Unsupported plugin entry: {name}")
            expected[name] = (mode == "100755", oid)
    actual = {}
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Missing or redirected pstack installation.")
    for path in folder.rglob("*"):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValueError(f"Unexpected plugin entry: {path.relative_to(folder)}")
        if path.is_file():
            actual[str(path.relative_to(folder))] = (bool(path.stat().st_mode & 0o111), blob_id(path))
    if actual != expected:
        changed = sorted(k for k in actual.keys() | expected.keys() if actual.get(k) != expected.get(k))
        raise ValueError(f"{folder.name}: local plugin differences, review before updating: {changed[:5]}")
    return len(expected)


def installation(home):
    markets = [m for m in cli("marketplace", "list")["marketplaces"] if m["name"] == MARKET]
    if len(markets) != 1 or markets[0]["marketplaceSource"] != SOURCE:
        raise ValueError(f"Expected the {MARKET} Git marketplace from {URL}.")
    market = Path(markets[0]["root"])
    # A fresh marketplace add omits the receipt until the first upgrade.
    receipt = market / ".codex-marketplace-install.json"
    sha = value(market, "rev-parse", "HEAD")
    if market.is_symlink() or receipt.is_symlink() or value(market, "remote", "get-url", "origin") != URL:
        raise ValueError("Check marketplace path and origin.")
    if receipt.exists():
        meta = json.loads(receipt.read_bytes())
        if (meta["source_type"] != "git" or meta["source"] != URL
                or meta["ref_name"] not in (None, "main") or meta["revision"] != sha):
            raise ValueError("Check marketplace origin, ref and revision.")
    changes = git(market, "status", "--porcelain", "-z", "--untracked-files=all").split(b"\0")
    if any(line and line != b"?? .codex-marketplace-install.json" for line in changes):
        raise ValueError("Review local changes in the marketplace before updating.")
    installed = cli("list", "-m", MARKET)["installed"]
    if len(installed) != 1 or installed[0]["pluginId"] != PLUGIN_ID:
        raise ValueError(f"Expected only {PLUGIN_ID} installed in {MARKET}.")
    item = installed[0]
    if (not item["installed"] or not item["enabled"] or item["marketplaceSource"] != SOURCE
            or item["source"] != {"source": "local", "path": str(market / PLUGIN)}):
        raise ValueError(f"Check the source and enabled status of {PLUGIN_ID}.")
    version = json.loads((market / PLUGIN / ".codex-plugin/plugin.json").read_bytes())["version"]
    if item["version"] != version or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Unexpected installed plugin version.")
    cache = home / "plugins/cache" / MARKET / NAME / version
    check_files(market, sha, market / PLUGIN)
    count = check_files(market, sha, cache)
    print(f"Marketplace and installed core: {sha}, v{version}, {count} files match.")
    return sha, cache


def profiles(home, cache=None):
    receipt = home / "pstack-codex-agent-receipt.json"
    expected = {"agents/pstack-poteto-agent.toml", "agents/pstack-comment-sicko.toml"}
    if not receipt.exists() and not any((home / name).exists() for name in expected):
        return
    data = json.loads(receipt.read_bytes())
    if (receipt.is_symlink() or data["schema_version"] != 1 or data["owner"] != "pstack-codex/setup-pstack"
            or data["scope"] != "user" or sorted(f["path"] for f in data["files"]) != sorted(expected)):
        raise ValueError("Review the pstack user agent receipt.")
    for entry in data["files"]:
        file = home / entry["path"]
        if file.is_symlink() or hashlib.sha256(file.read_bytes()).hexdigest() != entry["sha256"]:
            raise ValueError(f"Review modified profile: {file.name}")
        if cache is not None:
            # Compare the rendered profile, including the user's selected model policy.
            paths = [cache / entry[key] for key in ("template", "prompt")]
            if any(not path.resolve().is_relative_to(cache.resolve()) for path in paths):
                raise ValueError("Invalid profile source path.")
            template, prompt = (path.read_text() for path in paths)
            policy = entry["model_policy"]["toml"]
            lines = "\n".join(f"{k} = {json.dumps(v, ensure_ascii=False)}" for k, v in policy.items())
            rendered = template.replace("{{MODEL_CONFIG}}", lines).replace("{{PROMPT}}", prompt.strip())
            if file.read_bytes() != (rendered.strip() + "\n").encode():
                raise ValueError(f"{file.name} needs review. Refresh owned profiles with $setup-pstack.")
    if cache is not None:
        print("Both user profiles match the receipt and installed templates.")


def upgrade(root, sha):
    # The native upgrade command accepts a marketplace name only. Redirect this
    # child process's Git transport to the exact tested commit, even if main moves.
    with tempfile.TemporaryDirectory(prefix="pstack-release-") as directory:
        bare = Path(directory).resolve()
        git(bare, "init", "-q", "-b", "main", "--bare")
        git(bare, "fetch", "-q", "--no-tags", str(root), f"{sha}:refs/heads/main")
        if value(bare, "rev-parse", "HEAD") != sha:
            raise ValueError("Unexpected staged marketplace revision.")
        head = subprocess.check_output(["git", "ls-remote", URL, "HEAD", "refs/heads/main"],
                                       timeout=30, text=True)
        if set(head.splitlines()) != {f"{sha}\tHEAD", f"{sha}\trefs/heads/main"}:
            raise ValueError("Remote main moved. Run the update again.")
        env = dict(os.environ, GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0=f"url.{bare.as_uri()}.insteadOf",
                   GIT_CONFIG_VALUE_0=URL, GIT_ALLOW_PROTOCOL="file")
        result = cli("marketplace", "upgrade", MARKET, env=env)
        if result["selectedMarketplaces"] != [MARKET] or result["errors"]:
            raise ValueError("Codex failed to upgrade the pstack marketplace.")


async def registry(binary, cwd):
    """Start a fresh app-server in an empty directory without creating a thread."""
    process = await asyncio.create_subprocess_exec(
        binary, "app-server", "--stdio", cwd=cwd, stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=subprocess.DEVNULL, limit=16 * 1024 * 1024)

    async def request(method, params, number=None):
        msg = {"jsonrpc": "2.0", "method": method, "params": params}
        if number is not None:
            msg["id"] = number
        process.stdin.write(json.dumps(msg).encode() + b"\n")
        await process.stdin.drain()
        if number is None:
            return
        while line := await process.stdout.readline():
            reply = json.loads(line)
            if reply.get("id") == number:
                if "error" in reply:
                    raise ValueError(f"Codex app-server failed during {method}.")
                return reply["result"]
        raise ValueError(f"Codex app-server closed during {method}.")

    try:
        await request("initialize", {"clientInfo": {"name": "pstack_update", "version": "1.0"},
                                     "capabilities": {"experimentalApi": True}}, 1)
        await request("initialized", {})
        skills = await request("skills/list", {"cwds": [cwd], "forceReload": True}, 2)
        hooks = await request("hooks/list", {"cwds": [cwd]}, 3)
        return skills["data"][0], hooks["data"][0]
    finally:
        if process.returncode is None:
            process.kill()
        await process.wait()


def check_registry(label, cache, skills, hooks):
    if any(MARKET in str(e) for e in skills["errors"] + hooks["errors"]):
        raise ValueError(f"{label}: pstack registry errors.")
    expected = sorted(path.parent.name for path in (cache / "skills").glob("*/SKILL.md"))
    found = [s for s in skills["skills"] if s.get("pluginId") == PLUGIN_ID]
    if not expected or sorted(s["name"].split(":")[-1] for s in found) != expected:
        raise ValueError(f"{label}: missing, duplicate or unexpected pstack skills.")
    for skill in found:
        path = cache / "skills" / skill["name"].split(":")[-1] / "SKILL.md"
        if not skill["enabled"] or Path(skill["path"]) != path:
            raise ValueError(f"{label}: disabled or misplaced skill {skill['name']}.")
    registered = [h for h in hooks["hooks"] if h.get("pluginId") == PLUGIN_ID]
    source = cache / "hooks/hooks.json"
    events = json.loads(source.read_bytes())["hooks"]
    required = [key[0].lower() + key[1:] for key, groups in events.items()
                for group in groups for _ in group["hooks"]]
    if not required or sorted(h["eventName"] for h in registered) != sorted(required):
        raise ValueError(f"{label}: missing, duplicate or unexpected pstack hooks.")
    print(f"{label}: {len(found)} enabled skills. " + ", ".join(
        f"{h['eventName']}={h['trustStatus']}" for h in registered))
    if any(not h["enabled"] or Path(h["sourcePath"]) != source or not h["currentHash"] for h in registered):
        raise ValueError(f"{label}: disabled or invalid pstack hook.")
    return all(h["trustStatus"] == "trusted" for h in registered)


async def verify_registries(cache):
    trusted = True
    with tempfile.TemporaryDirectory(prefix="pstack-registry-") as cwd:
        clients = {"CLI": "codex"}
        clients.update({label: str(path) for label, path in DESKTOP.items() if path.is_file()})
        for label, binary in clients.items():
            try:
                result = await asyncio.wait_for(registry(binary, cwd), timeout=30)
            except TimeoutError as error:
                raise ValueError(f"{label}: registry check timed out.") from error
            if not check_registry(label, cache, *result):
                trusted = False
    return trusted


def sync_mac(root: Path, sha: str, *, verify_only: bool = False) -> int:
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").resolve()
    if not re.fullmatch("[a-f0-9]{40}", sha) or value(root, "rev-parse", "HEAD") != sha:
        raise ValueError("Expected a verified checkout of the target commit.")
    profiles(home)
    current, cache = installation(home)
    if current != sha:
        if verify_only:
            raise ValueError(f"Marketplace is at {current}, expected {sha}. Run npm run pstack:update.")
        git(root, "merge-base", "--is-ancestor", current, sha)
        upgrade(root, sha)
        current, cache = installation(home)
        if current != sha:
            raise ValueError("Codex installed a different revision. Check the marketplace before retrying.")
    trusted = asyncio.run(verify_registries(cache))
    if not trusted:
        print("Review pending hooks in Codex /hooks, then run npm run pstack:update -- --verify-only.")
    profiles(home, cache)
    return 0 if trusted else 2
