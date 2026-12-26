"""Qualification for the exact, separately approved 2.1.0 RC1 branch."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from common import ROOT, SUITES, clean_env, git, hash_bytes, require, write_json

BASE = "63f4fd8e05bceeefbbe361873f08b19658c6a0e4"
BASE_TREE = "f76fbfe7c780d8352bc3fe7b869de019ba8c2b58"
INITIAL_RC = "d0d2b0bde4fdd43cb97646481e6c34cc4eb79664"
INITIAL_RC_TREE = "c6ab6535202663f3e40ceafd5afca72ef7f81c6a"
ARCHIVE_PORTABILITY_PATHS = {"ci/package_rc210.py", "ci/qualify_rc210.py"}
BRANCH = "develop/wp-14b1-rc210"
REPO = "nightmares-vex/nightmares-master"
LOCK = "ci/rc210-source-lock.json"
LOCK_SHA256 = "38bbe5e5776cb91965ddea2fb2bc3d0a601692d3c346dbf71170e34a9d5ab155"
TECHNICAL = {
    ".github/workflows/nightmares-ci.yml", "ci/package_rc210.py", "ci/qualify_rc210.py", LOCK,
}

def expected_workflow(baseline):
    checks = [
        ('python -B ci/run.py integrity --out "$RUNNER_TEMP/nightmares-integrity"',
         'python -B ci/qualify_rc210.py integrity --out "$RUNNER_TEMP/nightmares-integrity"'),
        ('python -B ci/test_operational_package.py --out "$RUNNER_TEMP/nightmares-definitive-fixture"',
         'python -B ci/qualify_rc210.py package --out "$RUNNER_TEMP/nightmares-definitive-fixture"'
         '\n            mkdir -p ci-results'
         '\n            cp "$RUNNER_TEMP/nightmares-definitive-fixture/package-result.json" ci-results/rc210-package.json'
         '\n            cp "$RUNNER_TEMP/nightmares-definitive-fixture/rc210-first/INVENTARIO-PAYLOAD.json" ci-results/rc210-inventory.json'
         '\n            cp "$RUNNER_TEMP/nightmares-definitive-fixture/rc210-first/NIGHTMARES-2.1.0-RC1-LOCAL.zip" ci-results/'),
    ]
    text = baseline.decode()
    for old, new in checks:
        step = "        run: " + old
        require(text.count(step) == 1, "Historical CI command differs")
        text = text.replace(step, f'''        run: |
          if [ "$GITHUB_REPOSITORY" = "{REPO}" ] && [ "$GITHUB_REF" = "refs/heads/{BRANCH}" ]; then
            {new}
          else
            {old}
          fi''')
    return text.encode()

def verify_source(commit, tree):
    require(git("rev-parse", "HEAD").decode().strip() == commit, "Expected commit differs")
    require(git("rev-parse", "HEAD^{tree}").decode().strip() == tree, "Expected tree differs")
    require(not git("status", "--porcelain=v1", "--untracked-files=all"), "RC1 checkout is dirty")
    parents = git("rev-list", "--parents", "-1", commit).decode().split()
    if parents == [commit, INITIAL_RC]:
        require(git("rev-list", "--parents", "-1", INITIAL_RC).decode().split() == [INITIAL_RC, BASE]
                and git("rev-parse", INITIAL_RC + "^{tree}").decode().strip() == INITIAL_RC_TREE,
                "Initial RC1 qualification pin differs")
        paths = set(filter(None, git("diff", "--name-only", "-z", INITIAL_RC, commit).decode().split("\0")))
        require(paths == ARCHIVE_PORTABILITY_PATHS, "Archive portability commit exceeded its scope")
    else:
        require(parents == [commit, BASE], "RC1 must follow the authorized 2.0.1 commit")
    require(git("rev-parse", BASE + "^{tree}").decode().strip() == BASE_TREE, "2.0.1 tree differs")
    if os.environ.get("GITHUB_ACTIONS") == "true":
        require(os.environ.get("GITHUB_REPOSITORY") == REPO
                and os.environ.get("GITHUB_REF") == "refs/heads/" + BRANCH
                and os.environ.get("GITHUB_SHA") == commit, "Unexpected CI context")
    else:
        require(git("branch", "--show-current").decode().strip() == BRANCH
                or not git("branch", "--show-current").strip(), "Unexpected local branch")
    raw = git("show", f"{commit}:{LOCK}")
    require(hash_bytes(raw) == LOCK_SHA256, "WP-14A source lock differs")
    lock = json.loads(raw)
    require((lock["baseline"], lock["baseline_tree"]) == (BASE, BASE_TREE), "Unexpected source lock baseline")
    approved = {row["path"]: row for row in lock["files"]}
    require(len(approved) == len(lock["files"]) == 27, "WP-14A inventory differs")
    changed = set(filter(None, git("diff", "--name-only", "-z", BASE, commit).decode().split("\0")))
    require(changed == set(approved) | TECHNICAL, "Unexpected candidate delta")
    for path in sorted(changed):
        entry = git("ls-tree", commit, "--", path).decode().strip()
        require(bool(entry), f"Missing candidate path {path}")
        meta, entry_path = entry.split("\t")
        mode, kind, oid = meta.split()
        require((entry_path, mode, kind) == (path, "100644", "blob"), f"Unexpected mode or path {path}")
        data = git("cat-file", "blob", oid)
        if path not in TECHNICAL:
            row = approved[path]
            require((oid, hash_bytes(data), mode) == (row["blob"], row["sha256"], row["mode"]),
                    f"Approved WP-14A bytes differ: {path}")
        if path == ".github/workflows/nightmares-ci.yml":
            require(data == expected_workflow(git("show", f"{BASE}:{path}")), "CI branch routing differs")
    return {"commit": commit, "tree": tree, "parent": parents[1], "baseline": BASE, "baseline_tree": BASE_TREE,
            "approved_wp14a_paths": len(approved), "technical_paths": sorted(TECHNICAL),
            "source_lock_sha256": LOCK_SHA256}

def historical(job, logs):
    env = clean_env()
    for key in ("GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", "CI_NEEDS"):
        env.pop(key, None)
    with TemporaryDirectory(prefix="nightmares-rc210-base-") as directory:
        root = Path(directory).resolve()
        checkout = root / "baseline"
        require(checkout.parent == root and not checkout.exists(), "Unexpected historical checkout")
        subprocess.run(["git", "worktree", "add", "--detach", str(checkout), BASE], cwd=ROOT, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            if job == "integrity":
                command = ["ci/run.py", "integrity", "--out", str(logs / "baseline-integrity")]
            else:
                command = ["ci/test_operational_package.py", "--out", str(root / "historical-packaging")]
            with (logs / f"historical-{job}.log").open("wb") as stream:
                subprocess.run([sys.executable, "-B", *command], cwd=checkout, env=env, check=True,
                               stdout=stream, stderr=subprocess.STDOUT)
        finally:
            subprocess.run(["git", "worktree", "remove", str(checkout)], cwd=ROOT, check=True)

def qualify_payload(logs, commit, tree):
    for directory in ("rc210-first","rc210-second"):
        subprocess.run([sys.executable,"-B","ci/package_rc210.py",
                        "--out",str(logs/directory),"--commit",commit,"--tree",tree],
                       cwd=ROOT, env=clean_env(), check=True)
    name = "NIGHTMARES-2.1.0-RC1-LOCAL.zip"
    first = (logs/"rc210-first"/name).read_bytes()
    second = (logs/"rc210-second"/name).read_bytes()
    require(first == second, "RC1 package lost determinism")
    with ZipFile(logs/"rc210-first"/name) as archive:
        manifest = json.loads(archive.read("INVENTARIO-PAYLOAD.json"))
        require((manifest["source_commit"], manifest["source_tree"]) == (commit,tree), "Package pin differs")
        require(manifest["clock_enabled"] is False and manifest["release_eligible"] is False, "Unsafe package metadata")
        files = manifest["files"]
        require(len(files) == 87, "Unexpected file count")
        expected = ["nightmares-master/" + row["path"] for row in files]
        require(archive.namelist() == [*expected, "INVENTARIO-PAYLOAD.json"], "Unexpected ZIP entries")
        for path, row in zip(expected, files, strict=True):
            data = archive.read(path)
            require((len(data),hash_bytes(data)) == (row["bytes"],row["sha256"]), f"Package hash differs: {path}")
    write_json(logs/"package-result.json", {"status": "PASS","commit":commit,"tree":tree,
             "sha256":hash_bytes(first),"files":len(files),"clock_enabled":False,"release_eligible":False})

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=("integrity","package"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    logs = args.out.resolve()
    require(logs != ROOT and ROOT not in logs.parents, "Evidence must be written outside the checkout")
    logs.mkdir(parents=True, exist_ok=True)
    commit = git("rev-parse","HEAD").decode().strip()
    tree = git("rev-parse","HEAD^{tree}").decode().strip()
    details = verify_source(commit,tree)
    historical(args.job,logs)
    if args.job == "package":
        qualify_payload(logs,commit,tree)
        return
    require(SUITES["required_jobs"]["integrity"] == [], "Unexpected historical gate contract")
    result = {"status":"PASS","job":"integrity","counts":{},
              "details":{**details,"historical_integrity":"PASS"}}
    write_json(logs/"integrity.json",result)
    print(json.dumps(result,ensure_ascii=False))
    if os.environ.get("GITHUB_OUTPUT"):
        with Path(os.environ["GITHUB_OUTPUT"]).open("a",encoding="utf-8") as file:
            file.write("result=" + json.dumps(result,separators=(",",":")) + "\n")

if __name__ == "__main__":
    main()