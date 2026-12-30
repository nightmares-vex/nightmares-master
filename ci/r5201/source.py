"""Source contract for the dedicated WP4 R02 qualification workflow."""
import hashlib
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
REPOSITORY = "nightmares-vex/nightmares-master"
REF = "refs/heads/qualification/r5.2.01-wp4-r02-audit-r02"
RUNTIME = "9b8731159f613cfbe3c15d06e81a51c11da00415"
RUNTIME_TREE = "59e590ace9a0a4fb30407b8741b6df3fd7aa54d7"
PARENT = "73250cc534177e0c3eefd43b4e38d4c71a4b2f38"
PARENT_TREE = "536f7930c270e7d7892d59dd6a880adde3604770"
PLAYER = "player-050-rules-rc/index.html"
LOCK = "ci/r5201/ARCADIA-SOURCE-LOCK-R02.json"
CSV = "ci/r5201/R5.2.01-Progressioni-CdP-R01.csv"
LAB_LOCK = "ci/r5201/LAB-REMEDIATION-LOCK-R02.json"
LAB_LOCK_SHA = "b81a587fd345af91d01361302d50515b84ffedb115b871d02930a91e6efdae29"
LAB_PATHS = {"ci/firebase/package.json", "ci/firebase/package-lock.json"}
LOCK_SHA = "b2c35c662ae787bfd39061c067ec39cbfb800ad0c7613503cd3de2670c558c86"
CSV_SHA = "7c06b71d72a254843ea1d27ecbfa2a5001fc5f2a25334dee3f17e02dc8499fe4"
HISTORICAL = {
    ".github/workflows/nightmares-ci.yml": "c0e1aa1f03896c1da6550276282f273b4670bebc",
    ".github/workflows/nightmares-pages-package.yml": "5284d9dcbbe87acdcce03f6f3dba39f2a55b5780",
    "ci/suites.json": "b2e21d1f4c1c9d5434196ba868b712b94244ecf1",
}
TECHNICAL = {
    ".github/workflows/nightmares-r5201-qualification.yml",
    LOCK,
    CSV,
    LAB_LOCK,
    "ci/r5201/source.py",
    "ci/r5201/qualify.py",
    "ci/r5201/synthetic_payload.py",
    "ci/r5201/test_qualification.py",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def git_env():
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_REPLACE_OBJECTS="1", GIT_NO_LAZY_FETCH="1",
               GIT_TERMINAL_PROMPT="0", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
               GIT_LFS_SKIP_SMUDGE="1", GIT_ALLOW_PROTOCOL="file")
    return env


def git(repo, *args):
    return subprocess.check_output(
        ["git", "-c", "core.fsmonitor=false", "-c", "core.autocrlf=false", "-C", str(repo), *args],
        env=git_env(), stderr=subprocess.PIPE,
    )


def rev(repo, expression):
    return git(repo, "rev-parse", expression).decode().strip()


def tree_entries(repo, commit):
    result = {}
    for entry in git(repo, "ls-tree", "-r", "-z", "--full-tree", commit).split(b"\0")[:-1]:
        info, path = entry.split(b"\t", 1)
        mode, kind, oid = info.decode("ascii").split()
        result[path.decode("utf-8")] = (mode, kind, oid)
    return result


def blob(repo, oid):
    return git(repo, "cat-file", "blob", oid)


def changes(before, after):
    return {path for path in before.keys() | after.keys() if before.get(path) != after.get(path)}


def verify_context(env, head):
    require(env.get("GITHUB_ACTIONS") == "true", "GitHub Actions context required")
    require(env.get("GITHUB_REPOSITORY") == REPOSITORY, "Unexpected qualification repository")
    require(env.get("GITHUB_EVENT_NAME") == "push", "Unexpected qualification event")
    require(env.get("GITHUB_REF") == REF, "Unexpected qualification ref")
    require(env.get("GITHUB_SHA") == head, "GITHUB_SHA differs from HEAD")


def verify_checkout(repo):
    repo = repo.resolve(strict=True)
    require(Path(rev(repo, "--show-toplevel")).resolve() == repo, "Repository root required")
    metadata = repo / ".git"
    require(metadata.is_dir() and not metadata.is_symlink(), "Standalone Git checkout required")
    for path in ("commondir", "objects/info/alternates", "info/grafts"):
        entry = metadata / path
        require(not entry.exists() and not entry.is_symlink(), "Shared or grafted history is forbidden")
    require(not git(repo, "for-each-ref", "--format=%(refname)", "refs/replace"),
            "Replacement objects are forbidden")
    require(rev(repo, "--is-shallow-repository") == "false", "Complete Git history required")
    require(not git(repo, "status", "--porcelain=v1", "--untracked-files=all"),
            "Qualification checkout must be clean")
    flags = git(repo, "ls-files", "-v", "-z").split(b"\0")[:-1]
    require(all(item.startswith(b"H ") for item in flags), "Hidden index state is forbidden")


def verify_lineage(repo, commit, tree, parent, parent_tree):
    require(rev(repo, commit + "^{tree}") == tree, "Unexpected commit tree")
    require(git(repo, "rev-list", "--parents", "-1", commit).decode().split() == [commit, parent],
            "Unexpected direct parent")
    require(rev(repo, parent + "^{tree}") == parent_tree, "Unexpected parent tree")


def read_lock(data):
    require(sha(data) == LOCK_SHA, "Arcadia lock digest differs")
    lock = json.loads(data)
    require((lock["parent"], lock["parent_tree"]) == (PARENT, PARENT_TREE), "Arcadia lock baseline differs")
    require(len(lock["files"]) == len({row["path"] for row in lock["files"]}) == 9,
            "Arcadia lock must have nine unique paths")
    return lock


def verify_runtime_delta(repo, before, runtime, lock):
    old = before.get(PLAYER)
    require(old == ("100644", "blob", lock["old_player_blob"]), "Original Player blob differs")
    approved = {row["path"]: row for row in lock["files"]}
    require(changes(before, runtime) == approved.keys(), "Runtime path delta differs from Arcadia lock")
    for path, row in approved.items():
        status = "M" if path in before else "A"
        mode, kind, oid = runtime.get(path, (None, None, None))
        require((status, mode, kind, oid) == (row["status"], row["mode"], "blob", row["blob"]),
                f"Runtime blob, mode or status differs: {path}")
        data = blob(repo, oid)
        require(len(data) == row["bytes"] and sha(data) == row["sha256"],
                f"Runtime bytes differ: {path}")


def verify_additions(runtime, tech):
    require(changes(runtime, tech) == TECHNICAL, "Technical path delta differs from the allowlist")
    for path in TECHNICAL:
        require(path not in runtime and tech.get(path, ())[:2] == ("100644", "blob"),
                f"Technical entry must be an added mode 100644 regular file: {path}")


def read_lab_lock(data):
    require(sha(data) == LAB_LOCK_SHA, "LAB lock digest differs")
    lock = json.loads(data)
    paths = {row["path"] for row in lock["files"]}
    require(lock["schema"] == 1 and lock["runtime"] == RUNTIME
            and len(lock["files"]) == len(LAB_PATHS) and paths == LAB_PATHS,
            "LAB lock baseline or paths differ")
    return lock


def verify_lab_delta(repo, runtime, tech, lock):
    for row in lock["files"]:
        path = row["path"]
        require(row["status"] == "M" and row["mode"] == "100644", "LAB status or mode differs")
        require(runtime.get(path) == ("100644", "blob", row["old_blob"]), "Original LAB blob differs")
        require(tech.get(path) == ("100644", "blob", row["blob"]), "Approved LAB blob or mode differs")
        require(sha(blob(repo, row["blob"])) == row["sha256"], "Approved LAB bytes differ")


def verify_source(repo=ROOT):
    verify_checkout(repo)
    tip = rev(repo, "HEAD")
    tip_tree = rev(repo, "HEAD^{tree}")
    verify_lineage(repo, tip, tip_tree, RUNTIME, RUNTIME_TREE)
    verify_lineage(repo, RUNTIME, RUNTIME_TREE, PARENT, PARENT_TREE)
    parent_files = tree_entries(repo, PARENT)
    runtime_files = tree_entries(repo, RUNTIME)
    technical_files = tree_entries(repo, tip)
    verify_additions({k: v for k, v in runtime_files.items() if k not in LAB_PATHS},
                     {k: v for k, v in technical_files.items() if k not in LAB_PATHS})
    lab = read_lab_lock(blob(repo, technical_files[LAB_LOCK][2]))
    verify_lab_delta(repo, runtime_files, technical_files, lab)
    lock = read_lock(blob(repo, technical_files[LOCK][2]))
    verify_runtime_delta(repo, parent_files, runtime_files, lock)
    require(sha(blob(repo, technical_files[CSV][2])) == CSV_SHA, "Progression CSV differs")
    for path, oid in HISTORICAL.items():
        require(parent_files.get(path) == technical_files.get(path) == ("100644", "blob", oid),
                f"Historical tool identity differs: {path}")
    return {
        "technical_commit": tip, "technical_tree": tip_tree,
        "runtime_commit": RUNTIME, "runtime_tree": RUNTIME_TREE,
        "parent": PARENT, "parent_tree": PARENT_TREE, "lock_sha256": LOCK_SHA,
        "runtime_files": len(lock["files"]), "technical_additions": sorted(TECHNICAL),
        "lab_lock_sha256": LAB_LOCK_SHA, "lab_modifications": sorted(LAB_PATHS),
        "historical_ci": {"run": 52019122128, "run_number": 25, "head": PARENT,
                          "conclusion": "success", "scope": "historical_pin"},
    }
