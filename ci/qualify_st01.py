"""Repository Integrity for the consolidated ST-03 candidate."""
import argparse
import json
from pathlib import Path

from common import ROOT, git, hash_bytes, require
from qualify_rc210 import historical, verify_context

BASE = "73250cc534177e0c3eefd43b4e38d4c71a4b2f38"
TREE = "536f7930c270e7d7892d59dd6a880adde3604770"
BRANCH = "develop/st-03-220-candidate"
RULES_SHA = "fd511787260e8fca514f46971e305f88db74ca448b3f29c830f3455fbc7f95e1"
RULES_PATH = "ci/rules/st01-candidate.rules.json"
FUNCTIONAL = {
    "alpha-020-b06d2-rc/js/backup.js": "29015ca2112b59743ccc242a29a7f56dec5a1061260a9fff15a7e88fc5d0ae8b",
    "alpha-020-b06d2-rc/js/cloud-store.js": "c2f3efc8c7a12801999fdb2e3531e90d29bb0fb657979e2d9401646b87fb19d0",
    "alpha-020-b06d2-rc/js/session-domain.js": "b35766d5b42a24d8a117ea54932269174c6aeb3abb61a1c3851ed8682593c0aa",
    "alpha-020-b06d2-rc/js/shared-session.js": "a262a030015daa896bbc497914cb68c9a2c677c35d2d2a9b9710f2ef7114978e",
    "alpha-020-b06d2-rc/js/transaction.js": "d8689993d61666c62f4223446d83afdd9778457b887b2477afa291aded60fe2c",
    "alpha-050-rules-rc/js/app.js": "9ca7818258c4df289b9bb103a1281d4ae538c3b95ad927161affb18b84fefa42",
    "alpha-050-rules-rc/js/campaign-clock.mjs": "73dd8aba6a34c1afcf4f538f02841792d96802981b28d49b54b8dce7b1863ae5",
}
RUNTIME = set(FUNCTIONAL) | {
    f"{role}/{name}" for role in ("alpha-050-rules-rc", "player-050-rules-rc")
    for name in ("index.html", "sw.js")
}
WORKFLOW = ".github/workflows/nightmares-ci.yml"
BROWSER_FIX = {"ci/b06d3/test_player.py", "ci/rules/test_assisted_ritual_ui.py"}
MODIFIED = RUNTIME | {"ci/run.py", "ci/suites.json", WORKFLOW} | BROWSER_FIX
ADDED = {
    RULES_PATH, "ci/rules/test-st01-rules.mjs", "build06d2-tools/test_st01_sessions.mjs",
    "ci/rules/test_st01_session_ui.py", "ci/package_st01.py", "ci/qualify_st01.py",
}


def qualify():
    commit, tree = git("rev-parse", "HEAD", "HEAD^{tree}").decode().splitlines()
    verify_context(commit, BRANCH)
    require(git("rev-parse", BASE + "^{tree}").decode().strip() == TREE, "Unexpected baseline tree")
    parent = "1f0255603375b1e82605225f1bc3277df4da3457"
    require(git("rev-list", "--parents", "-1", parent).decode().split() == [parent, BASE],
            "Unexpected initial ST-03 commit")
    projected = "e3044390fd60f08f3d75a13abe4ee9f77d15e000"
    require(git("rev-list", "--parents", "-1", projected).decode().split() == [projected, parent],
            "Unexpected synthetic packaging correction parent")
    st03 = "658c02230653222ae9cde7899ef1cde04066139c"
    require(git("rev-parse", st03 + "^{tree}").decode().strip() == "dabd7b0bcac0ea07b34cb2142239570fc44ddc50",
            "Unexpected ST-03 tree")
    require(git("rev-list", "--parents", "-1", st03).decode().split() == [st03, projected],
            "ST-03 must follow the preserved qualification attempts")
    correction = set(git("diff", "--name-only", projected, st03).decode().splitlines())
    require(correction == BROWSER_FIX | {"ci/qualify_st01.py"}, "Unexpected browser qualification correction")
    require(git("rev-list", "--parents", "-1", commit).decode().split() == [commit, st03],
            "CI evidence isolation must directly follow ST-03")
    isolation = set(git("diff", "--name-status", "--no-renames", st03, commit).decode().splitlines())
    require(isolation == {"M\t" + WORKFLOW, "M\tci/qualify_st01.py"}, "Unexpected CI isolation correction")
    require(not git("--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all"),
            "Candidate worktree must be clean")
    expected = {"M\t" + path for path in MODIFIED} | {"A\t" + path for path in ADDED}
    actual = set(git("diff", "--name-status", "--no-renames", BASE, commit).decode().splitlines())
    require(actual == expected, "Candidate delta exceeds the exact whitelist")
    hashes = {}
    for path in sorted(MODIFIED | ADDED):
        entry = git("ls-tree", commit, "--", path)
        require(entry.startswith(b"100644 blob "), f"Unexpected Git entry type: {path}")
        hashes[path] = hash_bytes(git("show", f"{commit}:{path}"))
    require(hashes[RULES_PATH] == RULES_SHA, "Synthetic Rules digest mismatch")
    require(all(hashes[path] == sha for path, sha in FUNCTIONAL.items()), "Approved functional bytes differ")
    git("diff", "--check", BASE, commit)
    return {"base_commit": BASE, "base_tree": TREE, "commit": commit, "tree": tree,
            "release_eligible": False, "files_sha256": hashes}


def integrity(logs):
    details = qualify()
    baseline_suites = json.loads(git("show", f"{BASE}:ci/suites.json"))
    candidate_suites = json.loads((ROOT / "ci/suites.json").read_bytes())
    for name, count in baseline_suites["expected"].items():
        require(candidate_suites["expected"][name] == count, f"Historical count differs: {name}")
    require(sum(baseline_suites["expected"].values()) == 542, "Unexpected historical suite total")
    for job, suites in baseline_suites["required_jobs"].items():
        require(set(suites) <= set(candidate_suites["required_jobs"][job]), f"Historical job coverage differs: {job}")
    import yaml
    old = yaml.safe_load(git("show", f"{BASE}:{WORKFLOW}"))
    new = yaml.safe_load(git("show", f"HEAD:{WORKFLOW}"))
    firebase_steps = old["jobs"]["firebase"]["steps"]
    firebase_steps[0]["with"]["fetch-depth"] = 0
    firebase_check = next(step for step in firebase_steps if step["name"] == "Run Firebase Emulator Security")
    firebase_check["run"] = 'python -B ci/run.py firebase --out "$RUNNER_TEMP/nightmares-firebase"'
    firebase_upload = next(step for step in firebase_steps if step.get("with", {}).get("name") == "firebase-evidence")
    firebase_upload["with"]["path"] = "${{ runner.temp }}/nightmares-firebase/"
    routing = {
        "integrity": ("Run Repository Integrity", 'python -B ci/run.py integrity --out "$RUNNER_TEMP/nightmares-integrity"'),
        "javascript": ("Qualify definitive synthetic fixture", 'echo "ST-03 synthetic packaging verified by the Firebase job"'),
    }
    guard = ('if [ "$GITHUB_REPOSITORY" = "nightmares-vex/nightmares-master" ] '
             '&& [ "$GITHUB_REF" = "refs/heads/' + BRANCH + '" ]; then')
    for job, (name, command) in routing.items():
        previous = next(step for step in old["jobs"][job]["steps"] if step["name"] == name)
        previous["run"] = guard + "\n  " + command + "\nel" + previous["run"]
    require(new == old, "Unexpected workflow permissions, steps or triggers")
    historical("integrity", logs)
    return {**details, "historical_integrity": "PASS"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    arg = parser.parse_args()
    from definitive_rc210 import checked_path
    out = checked_path(arg.out, fresh=True)
    with out.open("x", encoding="utf-8", newline="\n") as destination:
        json.dump(qualify(), destination, indent=2)
        destination.write("\n")


if __name__ == "__main__":
    main()
