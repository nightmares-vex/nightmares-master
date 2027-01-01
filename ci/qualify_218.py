"""Verify the exact 2.1.8 candidate and qualify it on the dedicated DEV ref."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

from common import CI, ROOT, SUITES, clean_env, hash_bytes, require, write_json

REPOSITORY = "nightmares-vex/nightmares-master"
REF = "refs/heads/develop/2.1.8-qg-r02"
WORKFLOW = ".github/workflows/nightmares-218-qualification.yml"
LEGACY_WORKFLOW = ".github/workflows/nightmares-ci.yml"
WORKFLOW_SHA = "b21fe0eb4f9791e77f5e3940c3df70ad815adde2e14efbe1cd91c3e0df8171e1"
LINEAGE = (
    ("2.1.7 PROD", "1f70cfeb66783fc32a1b669b8c8145a4f1379b4e", "a88abd552a03ca86cde312bd1b49f8bd60343270"),
    ("WP1", "8d73fa291219ad4897459389174310cc1bd2ebe6", "db82c28b7ddecc0d95be93cc7afec583cbb6903d"),
    ("WP2", "90f354664b8f0767eec2e4a0ed8e906fef1126c5", "d6fb92fbbf967e639ff2a2f81b2511a0579ae63f"),
    ("WP3", "8406f735eff85a46eed1a8a91752d52113c62f51", "9d6a6b2979a53b23cebaec57489f85fb57ff1744"),
    ("R02", "024eef0b360325e67cf0d06266e7dbd0407644e3", "ab38b0ccbbe6c52a7912a009ea5feec32e71e9ce"),
)
BASELINE = dict(zip(("label", "commit", "tree"), LINEAGE[0], strict=True))
PARENT = LINEAGE[-1][1]
DELTA = {
    LEGACY_WORKFLOW: "M",
    WORKFLOW: "A",
    "ci/browser_218.py": "A",
    "ci/package_218.py": "A",
    "ci/qualify_218.py": "A",
    "ci/release-218-inventory.json": "A",
    "ci/test_218.py": "A",
}


def git(*args):
    return subprocess.check_output(["git", "--no-replace-objects", "-c", "core.fsmonitor=false", *args], cwd=ROOT)


def revision(ref):
    return git("rev-parse", "--verify", ref).decode("ascii").strip()


def read_blob(commit, name):
    return git("cat-file", "blob", f"{commit}:{name}")


def tree_entries(commit):
    records = {}
    for row in git("ls-tree", "-r", "-z", commit).decode("utf-8").split("\0")[:-1]:
        mode_kind_oid, name = row.split("\t", 1)
        records[name] = tuple(mode_kind_oid.split())
    return records


def verify_identity(source, parent, actual_tree, delta, entries):
    require(parent == PARENT, "Candidate must have the exact R02 parent")
    require(source["tree"] == actual_tree, "Candidate Git tree differs")
    require(delta == DELTA, "Unexpected R03 technical delta")
    require(all(entries.get(name, ())[:2] == ("100644", "blob") for name in DELTA), "Unexpected R03 file mode")


def verify_context(source, env, local):
    if local:
        require(not any(env.get(key) for key in ("GITHUB_ACTIONS", "GITHUB_EVENT_NAME", "GITHUB_SHA")),
                "Local lane cannot run in GitHub Actions")
        require(git("symbolic-ref", "--quiet", "HEAD").decode("ascii").strip() == REF, "Wrong local DEV ref")
    else:
        expected = {
            "GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": REPOSITORY, "GITHUB_REF": REF,
            "GITHUB_EVENT_NAME": "push", "GITHUB_SHA": source["commit"],
            "GITHUB_WORKFLOW_REF": f"{REPOSITORY}/{WORKFLOW}@{REF}",
        }
        require(all(env.get(key) == value for key, value in expected.items()), "Wrong 2.1.8 CI context")


def verify_source(local):
    source = {"commit": revision("HEAD"), "tree": revision("HEAD^{tree}")}
    verify_context(source, os.environ, local)
    chain = LINEAGE + (("R03", source["commit"], source["tree"]),)
    for index, (_, commit, tree) in enumerate(chain):
        require(revision(f"{commit}^{{tree}}") == tree, "A pinned lineage tree differs")
        if index:
            require(git("show", "-s", "--format=%P", commit).decode().strip() == chain[index - 1][1],
                    "A pinned lineage parent differs")
    fields = git("diff", "--name-status", "--no-renames", "-z", PARENT, source["commit"]).decode().split("\0")[:-1]
    delta = dict(zip(fields[1::2], fields[::2], strict=True))
    require(len(fields) == 2 * len(delta), "Duplicate paths in technical delta")
    verify_identity(source, revision("HEAD^"), revision("HEAD^{tree}"), delta, tree_entries(source["commit"]))
    require(not git("status", "--porcelain=v1", "--untracked-files=all"), "R03 worktree must be clean")
    git("diff", "--check", PARENT, source["commit"])
    old = read_blob(PARENT, LEGACY_WORKFLOW)
    branch_list = b"    branches: [infra/ci-cd-automation, 'develop/**', 'release/**']"
    require(old.count(branch_list) == 1, "Historical workflow trigger differs")
    exclusion = branch_list[:-1] + b", '!develop/2.1.8-qg-r02']"
    require(read_blob(source["commit"], LEGACY_WORKFLOW) == old.replace(branch_list, exclusion),
            "Unexpected change to historical workflow")
    require(hash_bytes(read_blob(source["commit"], WORKFLOW)) == WORKFLOW_SHA, "Dedicated workflow digest differs")
    return source


def verify_runtime(source):
    import package_218 as packager

    entries = packager.source_inventory(source, BASELINE, tree_entries, read_blob)
    player_name = packager.phase.PLAYER_HTML
    before = read_blob(LINEAGE[-2][1], player_name).decode("utf-8-sig")
    after = read_blob(source["commit"], player_name).decode("utf-8-sig")
    original = "apri Rituali in Campagna per dichiararla"
    corrected = "apri Rituali nella barra superiore per dichiararla"
    require(before.count(original) == after.count(corrected) == 2 and original not in after,
            "R02 toast text differs")
    require(after.replace(corrected, original).replace(packager.csp(after), packager.csp(before)) == before,
            "Unexpected change to accepted WP3 runtime")
    return entries


def publish(reports, name, details, counts=None):
    report = {"job": name, "status": "PASS", "counts": counts or {}, "details": details}
    write_json(reports / f"{name}.json", report)
    if os.environ.get("GITHUB_OUTPUT"):
        with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as file:
            file.write("result=" + json.dumps({"status": "PASS", "counts": report["counts"]}) + "\n")


def run_logged(args, log, *, keep_needs=False):
    env = clean_env()
    for key in ("GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY"):
        env.pop(key, None)
    if not keep_needs:
        env.pop("CI_NEEDS", None)
    with log.open("xb") as file:
        status = subprocess.run([sys.executable, "-B", *map(str, args)], cwd=ROOT, env=env, stdout=file,
                                stderr=subprocess.STDOUT, check=False).returncode
    return status


def historical(job, out, reports):
    from qualify_rc210 import BASE, BASE_TREE, historical as qualify
    from contextlib import redirect_stderr, redirect_stdout

    require(revision(f"{BASE}^{{tree}}") == BASE_TREE, "Historical qualification pin differs")
    log = out / f"historical-{job}-command.log"
    with log.open("x", encoding="utf-8") as stream, redirect_stdout(stream), redirect_stderr(stream):
        qualify(job, out)
    trail = out / f"historical-{job}.log"
    require(trail.is_file() and trail.stat().st_size, "Historical qualification transcript missing")
    write_json(reports / f"historical-{job}.json", {
        "job": job, "status": "PASS", "commit": BASE, "tree": BASE_TREE, "log_sha256": hash_bytes(trail.read_bytes()),
    })


def native(job, source, out, reports):
    formal = out / "formal"
    status = run_logged(["ci/run.py", job, "--out", formal], out / f"{job}-command.log", keep_needs=job == "gate")
    if job == "audit":
        for name in ("npm-audit.json", "dependency-audit.json"):
            path = formal / name
            if path.is_file():
                write_json(reports / name, json.loads(path.read_bytes()))
    if job == "gate":
        report = formal / "quality-gate.json"
        if report.is_file():
            write_json(reports / "quality-gate.json", {**json.loads(report.read_bytes()), **source})
        require(status == 0, "Integrated Quality Gate failed")
        return
    require(status == 0, f"Native {job} failed, see private runner log")
    native_report = json.loads((formal / f"{job}.json").read_bytes())
    expected = {name: SUITES["expected"][name] for name in SUITES["required_jobs"][job]}
    require(native_report["job"] == job and native_report["status"] == "PASS"
            and native_report["counts"] == expected, "Native report differs from the suite contract")
    publish(reports, job, source, native_report["counts"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lane", choices=("local", "integrity", "javascript", "native"))
    parser.add_argument("job", nargs="?", choices=("python", "firebase", "playwright", "audit", "gate"))
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--reports", required=True, type=Path)
    args = parser.parse_args()
    require((args.lane == "native") == (args.job is not None), "Unexpected native job selector")
    require(sys.version.split()[0] == SUITES["runtimes"]["python"], "Unexpected Python version")
    source = verify_source(local=args.lane == "local")
    out, reports = args.out.resolve(), args.reports.resolve()
    require(all(path != ROOT and not path.is_relative_to(ROOT) and not path.exists() for path in (out, reports))
            and not out.is_relative_to(reports) and not reports.is_relative_to(out), "Use distinct fresh evidence directories")
    if args.lane != "local":
        temp = Path(os.environ["RUNNER_TEMP"]).resolve()
        require(out.is_relative_to(temp) and reports.is_relative_to(temp), "CI output must stay under runner.temp")
    out.mkdir()
    reports.mkdir()
    write_json(reports / "identity.json", {**source, "parent": PARENT, "workflow_sha256": WORKFLOW_SHA, "lineage": LINEAGE})
    if args.lane in {"local", "integrity"}:
        git("fsck", "--strict", "--no-dangling")
        verify_runtime(source)
        from integrity import packaging_workflow, workflow
        workflow()
        packaging_workflow()
        if args.lane == "integrity":
            historical("integrity", out, reports)
        publish(reports, "integrity", {**source, "historical_replay": args.lane == "integrity"})
    if args.lane in {"local", "javascript"}:
        from test_218 import qualify_package
        qualify_package(source, verify_runtime(source), out, reports)
        if args.lane == "javascript":
            historical("package", out, reports)
            from test_218 import supplements
            supplements(out, reports)
            native("javascript", source, out, reports)
    if args.lane == "native":
        if args.job == "playwright":
            from test_218 import browser_supplements
            browser_supplements(source, out, reports)
        native(args.job, source, out, reports)


if __name__ == "__main__":
    main()
