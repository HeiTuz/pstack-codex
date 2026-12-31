import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw Error(r.stderr || r.stdout || "Git failed");
  return r.stdout.trim();
}

export async function integrate(args, backlog, authorize, commit) {
  const [id, owner, sha, separator, program, ...params] = args;
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) || separator !== "--" || !program)
    throw Error("Use merge ID OWNER FULL_SHA -- PROGRAM [ARG...].");
  const root = process.cwd();
  const base = git(root, "rev-parse", "HEAD");
  const branch = git(root, "symbolic-ref", "HEAD");
  function checkTarget() {
    if (git(root, "rev-parse", "--show-prefix") || git(root, "symbolic-ref", "HEAD") !== branch ||
        git(root, "rev-parse", "HEAD") !== base ||
        git(root, "status", "--porcelain", "--", ".", ...(backlog ? [":(exclude)todos.md"] : [])))
      throw Error("Expected the original clean branch at the project root.");
  }
  checkTarget();
  if (git(root, "rev-parse", "--verify", sha + "^{commit}") !== sha) throw Error("Expected a commit.");
  const dir = mkdtempSync(join(tmpdir(), "pp-merge-"));
  const tree = join(dir, "candidate");
  let added = false;
  try {
    git(root, "worktree", "add", "--detach", tree, base);
    added = true;
    git(tree, "merge", "--no-ff", "--no-edit", sha);
    const candidate = git(tree, "rev-parse", "HEAD");
    if (backlog && git(tree, "diff", "--name-only", base, candidate, "--", "todos.md"))
      throw Error("Keep backlog edits outside worker commits.");
    const test = spawnSync(program, params, { cwd: tree, shell: false, stdio: ["ignore", 2, 2] });
    if (test.status !== 0 || git(tree, "rev-parse", "HEAD") !== candidate ||
        git(tree, "status", "--porcelain", "--untracked-files=no"))
      throw Error("Integration check failed or modified the candidate.");
    await authorize();
    return commit([id, owner, candidate], () => {
      checkTarget();
      git(root, "merge", "--ff-only", "--no-overwrite-ignore", candidate);
      if (git(root, "rev-parse", "HEAD") !== candidate) throw Error("Check target before retrying.");
    });
  } finally {
    if (added) git(root, "worktree", "remove", "--force", tree);
    rmdirSync(dir);
  }
}
