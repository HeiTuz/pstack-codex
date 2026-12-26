"""GitHub operations for this port. Never infer success from a branch badge."""
import json
import subprocess
import time
from urllib.parse import urlencode

REPO = "HeiTuz/pstack-codex"
URL = f"https://github.com/{REPO}.git"
JOBS = {"Core, profiles and Codex installation", "PR watcher", "Statechart, TLC, Lean and rendering"}


def api(endpoint, method="GET", **fields):
    command = ["gh", "api", "--hostname", "github.com", "--method", method,
               f"repos/{REPO}/{endpoint}"]
    for key, value in fields.items():
        command.extend(["-f", f"{key}={value}"])
    return json.loads(subprocess.check_output(command, timeout=60))


def main_sha():
    return api("git/ref/heads/main")["object"]["sha"]


def check_jobs(run):
    result = api(f"actions/runs/{run['id']}/jobs?filter=latest&per_page=100")
    jobs = result["jobs"]
    if (len(jobs) != result["total_count"] or not JOBS.issubset({j["name"] for j in jobs})
            or any(j["head_sha"] != run["head_sha"] or j["status"] != "completed"
                   or j["conclusion"] != "success" for j in jobs)):
        raise ValueError(f"Missing, skipped or unsuccessful CI jobs: {run['html_url']}")


def wait_ci(sha, branch="main", number=None, timeout=1800):
    """Require the latest run of ci.yml for this exact event, revision and PR."""
    event = "pull_request" if number else "push"
    query = urlencode({"event": event, "head_sha": sha, "per_page": 100})
    end = time.monotonic() + timeout
    previous = None
    while True:
        runs = api(f"actions/workflows/ci.yml/runs?{query}")["workflow_runs"]
        matching = [r for r in runs if r["head_sha"] == sha and r["head_branch"] == branch
                    and r["event"] == event and r["path"] == ".github/workflows/ci.yml"
                    and (r.get("head_repository") or {}).get("full_name") == REPO
                    and (not number or any(p["number"] == number for p in r["pull_requests"]))]
        run = max(matching, key=lambda r: r["run_number"], default=None)
        label = f"CI {event} {sha[:12]}"
        status = f"{label} waiting for a run"
        if run:
            status = f"{label} {run['conclusion'] or run['status']} {run['html_url']}"
        if status != previous:
            print(status, flush=True)
            previous = status
        if run and run["status"] == "completed":
            if run["conclusion"] != "success":
                raise ValueError(f"CI did not pass. Review or rerun it, then retry. {run['html_url']}")
            check_jobs(run)
            return run["html_url"]
        if time.monotonic() >= end:
            raise TimeoutError(f"Timed out. Check GitHub Actions and retry. {status}")
        time.sleep(15)


def check_pr(pr, branch, sha, base):
    if (pr["state"] != "open" or pr["draft"]
            or pr["head"]["ref"] != branch or pr["head"]["sha"] != sha
            or pr["base"]["ref"] != "main" or pr["base"]["sha"] != base
            or any(pr[side]["repo"]["full_name"] != REPO for side in ("head", "base"))):
        raise ValueError(f"PR changed, closed, or needs review: {pr['html_url']}")


def ensure_pr(branch, sha, base, title, body):
    query = urlencode({"head": f"{REPO.split('/')[0]}:{branch}", "state": "all"})
    existing = api("pulls?" + query)
    if len(existing) > 1:
        raise ValueError(f"Multiple PRs for {branch}. Inspect them before continuing.")
    pr = existing[0] if existing else api("pulls", "POST", base="main", head=branch,
                                           title=title, body=body)
    check_pr(pr, branch, sha, base)
    print(pr["html_url"], flush=True)
    return pr["number"]


def merge_after_ci(number, branch, sha, base):
    wait_ci(sha, branch, number)
    pr = api(f"pulls/{number}")
    check_pr(pr, branch, sha, base)
    if pr["mergeable_state"] != "clean" or not pr["mergeable"] or main_sha() != base:
        raise ValueError(f"PR is not cleanly mergeable against the tested base: {pr['html_url']}")
    result = api(f"pulls/{number}/merge", "PUT", sha=sha, merge_method="squash")
    if not result["merged"]:
        raise ValueError(f"GitHub did not merge {pr['html_url']}")
    print(f"Merged #{number} as {result['sha']}", flush=True)
    return result["sha"]
