"""Run the dedicated qualification without publishing the private working logs."""
import argparse
from contextlib import redirect_stderr, redirect_stdout
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from source import (CSV, PARENT, PLAYER, ROOT, RUNTIME, git, git_env, require, rev, sha,
                    verify_context, verify_source)

SUITES = json.loads(git(ROOT, "show", f"{PARENT}:ci/suites.json"))
CDP_TESTS = (
    "r5201-wp1.test.mjs", "r5201-wp2.test.mjs", "arcadia-wp2.test.mjs",
    "r5201-wp3.test.mjs", "arcadia-wp3-review.test.mjs", "r5201-wp4.test.mjs",
)
TAP_COUNTS = {"tests": 48, "pass": 48, "fail": 0, "cancelled": 0, "skipped": 0, "todo": 0}


def outside(path):
    resolved = path.resolve()
    require(not resolved.is_relative_to(ROOT), "Evidence must be written outside the checkout")
    return resolved


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, indent=2, ensure_ascii=True)
        stream.write("\n")


def check_toolchain():
    require(sys.version.split()[0] == SUITES["runtimes"]["python"], "Formal Python version differs")


def tap_counts(data):
    pairs = re.findall(r"^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$", data, re.M)
    counts = {key: int(count) for key, count in pairs}
    require(len(pairs) == len(TAP_COUNTS) and counts == TAP_COUNTS, "CdP TAP summary differs")
    return counts


def validate_report(report, job):
    expected = {suite: SUITES["expected"][suite] for suite in SUITES["required_jobs"][job]}
    require(report.get("job") == job and report.get("status") == "PASS"
            and report.get("counts") == expected, f"Authentic {job} report is missing or incomplete")
    return {key: report[key] for key in ("job", "status", "counts")}


def publish(report):
    output = os.environ.get("GITHUB_OUTPUT")
    require(output, "Missing GitHub step output file")
    with Path(output).open("a", encoding="utf-8") as stream:
        stream.write("result=" + json.dumps(report, separators=(",", ":"), ensure_ascii=True) + "\n")


def run_logged(args, log, *, env):
    with log.open("xb") as stream:
        result = subprocess.run(args, cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT, check=False)
    require(result.returncode == 0, f"{log.stem} failed with exit code {result.returncode}")


def run_historical(job, out):
    # The helper makes its real temporary Git worktree in this checkout only.
    # Preserve the real GitHub context and keep all helper output in private runner storage.
    sys.path.append(str(ROOT / "ci"))
    from qualify_rc210 import historical
    with (out / f"historical-{job}-command.log").open("x", encoding="utf-8") as log:
        with redirect_stdout(log), redirect_stderr(log):
            historical(job, out)
    trace = out / f"historical-{job}.log"
    require(trace.is_file() and trace.stat().st_size > 0, "Historical command output is missing")
    if job == "integrity":
        original = json.loads((out / "baseline-integrity/integrity.json").read_bytes())
        validate_report(original, "integrity")
    return {"job": job, "status": "PASS", "log_sha256": sha(trace.read_bytes())}


def integrity(out, public, source):
    historical = run_historical("integrity", out)
    report = {"job": "integrity", "status": "PASS", "counts": {},
              "details": {**source, "historical_integrity": historical}}
    write_json(out / "integrity.json", report)
    write_json(public / "integrity.json", report)
    publish(report)


def replay_cdp(out):
    env = git_env()
    env.pop("GITHUB_OUTPUT", None)
    env.pop("NODE_OPTIONS", None)
    original = out / "pin-player.html"
    original.write_bytes(git(ROOT, "show", f"{PARENT}:{PLAYER}"))
    require(git(ROOT, "hash-object", "--no-filters", "--", str(original)).decode().strip()
            == "108733147b1d35e7c9a028aa766ee59be9bae5b1", "Original Player bytes differ")
    env.update(WP1_PROGRESSION_CSV=str(ROOT / CSV), WP4_PIN_PLAYER=str(original))
    version = subprocess.check_output(["node", "--version"], env=env, text=True).strip()
    require(version == "v" + SUITES["runtimes"]["node"], "Formal Node version differs")
    log = out / "cdp-replay.log"
    run_logged(["node", "--import", "./ci/loopback-only.mjs", "--test", "--test-reporter=tap",
                *["./tests/" + name for name in CDP_TESTS]], log, env=env)
    return tap_counts(log.read_text(encoding="utf-8"))


def require_supplements(historical, fixture, counts):
    require(historical and (historical["job"], historical["status"]) == ("package", "PASS"),
            "Historical package evidence is missing or nonpassing")
    require(fixture and fixture["runtime"] == RUNTIME and fixture["paths"] == 87
            and fixture["deterministic"] is True and fixture["release_eligible"] is False
            and fixture["clock_enabled"] is False, "Synthetic runtime materialization is missing or nonpassing")
    require(counts == TAP_COUNTS, "CdP replay is missing or nonpassing")


def javascript(out, public, source):
    from synthetic_payload import verify_synthetic
    historical = run_historical("package", out)
    fixture = verify_synthetic(ROOT, RUNTIME, out)
    cdp = replay_cdp(out)
    require_supplements(historical, fixture, cdp)
    env = git_env()
    env.pop("GITHUB_OUTPUT", None)
    run_logged([sys.executable, "-B", "ci/run.py", "javascript", "--out", str(out / "formal")],
               out / "javascript-command.log", env=env)
    native = json.loads((out / "formal/javascript.json").read_bytes())
    report = validate_report(native, "javascript")
    write_json(public / "javascript.json", {**report, "details": {
        "runtime": source["runtime_commit"], "historical_package": historical,
        "cdp_replay": cdp, "synthetic_runtime": {key: value for key, value in fixture.items() if key != "files"},
    }})
    write_json(public / "payload-inventory.json", fixture)
    publish(report)


def native_report(out, public, job):
    if job == "gate":
        report = json.loads((out / "quality-gate.json").read_bytes())
        require(report["status"] in {"PASS", "FAIL"} and report["expected"] == 542,
                "Invalid native Quality Gate report")
        jobs = {}
        for name, suites in SUITES["required_jobs"].items():
            observed = report["jobs"].get(name, {})
            conclusion = observed.get("conclusion")
            require(conclusion in {"success", "failure", "cancelled", "skipped", "missing"},
                    "Unexpected job conclusion")
            counts = {suite: observed.get("validated_counts", {}).get(suite) for suite in suites}
            require(all(value is None or type(value) is int for value in counts.values()), "Invalid job counts")
            jobs[name] = {"conclusion": conclusion, "validated_counts": counts}
        write_json(public / "gate.json", {"status": report["status"], "expected": 542, "jobs": jobs})
        return report["status"]
    report = json.loads((out / (job + ".json")).read_bytes())
    safe = validate_report(report, job)
    write_json(public / (job + ".json"), safe)
    return safe


def audit_diagnostic(out, code):
    formal = out / "formal"
    text = (out / "audit-command.log").read_text(encoding="utf-8", errors="replace")
    report = {"job": "audit", "exit_code": code, "result": "not_attested", "stage": "unclassified"}
    if "npm high or critical advisory blocks the gate" in text:
        report["stage"] = "npm_policy"
    elif "Active Python advisory blocks the gate" in text:
        report["stage"] = "pypi_policy"
    elif "npm vulnerability report unavailable" in text or "Incomplete severity report" in text:
        report["stage"] = "npm_report"
    elif re.search(r"HTTPError|URLError|TimeoutError|EAI_AGAIN|ENOTFOUND|ECONNRESET|ETIMEDOUT", text):
        report["stage"] = "registry_or_transport"
    elif "Unexpected Python version" in text or "Required executable unavailable" in text:
        report["stage"] = "toolchain"
    elif code == 0:
        report["stage"] = "completed"

    for filename, field in (("dependency-audit.json", "dependency_report"),
                            ("npm-audit.json", "npm_report")):
        path = formal / filename
        if not path.is_file():
            report[field] = "absent"
            continue
        try:
            data = json.loads(path.read_bytes())
            levels = (data.get("npm") if field == "dependency_report"
                      else data.get("metadata", {}).get("vulnerabilities"))
            expected = {"info", "low", "moderate", "high", "critical", "total"}
            require(isinstance(levels, dict) and levels.keys() == expected
                    and all(type(value) is int and value >= 0 for value in levels.values()),
                    "Incomplete severity counts")
            report["npm_severity"] = levels
            report[field] = "counts_available"
        except (ValueError, TypeError, AttributeError, OSError):
            report[field] = "unreadable"
    return report


def run_native(out, public, job):
    env = git_env()
    env.pop("GITHUB_OUTPUT", None)
    with (out / (job + "-command.log")).open("xb") as log:
        process = subprocess.run([sys.executable, "-B", "ci/run.py", job, "--out", str(out / "formal")],
                                 cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT, check=False)
    if job == "audit":
        report = audit_diagnostic(out, process.returncode)
        if process.returncode == 0:
            try:
                safe = native_report(out / "formal", public, job)
            except (ValueError, KeyError, OSError, TypeError, AttributeError):
                report["stage"] = "native_report_unavailable"
                write_json(public / "audit-diagnostic.json", report)
                raise
            report["result"] = "PASS"
        write_json(public / "audit-diagnostic.json", report)
        require(process.returncode == 0, f"Native audit failed with exit code {process.returncode}")
        publish(safe)
        return
    if job == "gate":
        # The unchanged aggregator receives only CI_NEEDS from the workflow's real needs.
        result = native_report(out / "formal", public, job)
        require(process.returncode == 0 and result == "PASS", "Native Quality Gate did not pass")
    else:
        require(process.returncode == 0, f"Native {job} failed with exit code {process.returncode}")
        publish(native_report(out / "formal", public, job))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("context", "source", "synthetic", "integrity", "javascript", "native"))
    parser.add_argument("--out", type=Path)
    parser.add_argument("--public", type=Path)
    parser.add_argument("--job", choices=("python", "firebase", "playwright", "audit", "gate"))
    args = parser.parse_args()
    if args.command not in {"source", "synthetic"}:
        verify_context(os.environ, rev(ROOT, "HEAD"))
    if args.command == "context":
        return
    if args.command == "source":
        print(json.dumps(verify_source(), indent=2))
        return
    require(args.out is not None, "External output directory required")
    out = outside(args.out)
    if args.command == "synthetic":
        from synthetic_payload import verify_synthetic
        verify_source()
        out.mkdir()
        write_json(out / "payload-inventory.json", verify_synthetic(ROOT, RUNTIME, out))
        return
    check_toolchain()
    require(args.public is not None, "External public summary directory required")
    public = outside(args.public)
    require(out != public and not out.is_relative_to(public) and not public.is_relative_to(out),
            "Public and private output paths must be separate")
    if args.command == "native":
        require(args.job is not None, "Native job identity required")
        if args.job in {"audit", "firebase"}:
            verify_source()
        out.mkdir()
        run_native(out, public, args.job)
        return
    source = verify_source()
    out.mkdir()
    # Historical subprocesses use the pinned, immutable helper with Git isolation in force.
    clean = git_env()
    for key in tuple(os.environ):
        if key.upper().startswith("GIT_"):
            del os.environ[key]
    os.environ.update(clean)
    if args.command == "integrity":
        integrity(out, public, source)
    else:
        javascript(out, public, source)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, RuntimeError, subprocess.SubprocessError) as error:
        # Never publish historical command output, config bytes, or subprocess stderr.
        if isinstance(error, subprocess.SubprocessError):
            print("Qualification subprocess failed", file=sys.stderr)
        elif isinstance(error, (KeyError, OSError)):
            print("Qualification prerequisite or report unavailable", file=sys.stderr)
        else:
            print(str(error), file=sys.stderr)
        sys.exit(1)
