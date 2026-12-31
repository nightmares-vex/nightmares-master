#!/usr/bin/env bash
set -euo pipefail

readonly repository=nightmares-vex/nightmares-master
readonly branch=refs/heads/qualification/r5.3.01-wp1-audit-remediation-r01
readonly pin=564ebd67421941b1ddae2db213a71faba0e4b3d5
readonly pin_tree=afdf3a7ba7e40a4f61b0f57b003aa47f2749815c
readonly wp1=e6d64d6801d1d57fede7641b7b3d7406317722bb
readonly wp1_tree=90998e48b6b8ded80a4dfe23ab4bf0ae53aff7f7
readonly boundary=812d0d888a5c7302874c97fc425688980eadb3a3
readonly boundary_tree=33c0bd614205044ea3fa71fad4d938e85a1ddafe
readonly restore_candidate=35736b5c37c278e7e8488e6413c5c61dd878ee85
readonly restore_tree=1c3e1f827034068f67543a0a8840a662d3d86ef0
readonly audit_candidate=1f70cfeb66783fc32a1b669b8c8145a4f1379b4e
readonly accepted_tree=a88abd552a03ca86cde312bd1b49f8bd60343270
readonly lock=ci/firebase/package-lock.json
readonly old_lock_sha=975b4bc2bdcca4449cd8c9d3a8ef0efdb46579a68c7ace1bccdbf02f720eb473
readonly new_lock_sha=fae676b87cd0769f0f66522e7b272c044bfe8a9237373f10fcf728b9fc08adeb

[[ "$GITHUB_ACTIONS" == true && "$GITHUB_REPOSITORY" == "$repository" &&
   "$GITHUB_EVENT_NAME" == push && "$GITHUB_REF" == "$branch" ]]
[[ "$(pwd -P)" == "$(realpath "$GITHUB_WORKSPACE")" && -d .git && ! -L .git ]]
export GIT_OPTIONAL_LOCKS=0 GIT_NO_REPLACE_OBJECTS=1 GIT_NO_LAZY_FETCH=1
export GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=file
export GIT_LFS_SKIP_SMUDGE=1
for path in .git/commondir .git/objects/info/alternates .git/info/grafts; do
    [[ ! -e "$path" && ! -L "$path" ]]
done
[[ "$(git rev-parse --is-shallow-repository)" == false ]]
[[ -z "$(git for-each-ref refs/replace)" && -z "$(git status --porcelain=v1 --untracked-files=all)" ]]
[[ "$(git ls-files -v | cut -c1 | sort -u)" == H ]]

head=$(git rev-parse --verify HEAD)
candidate=$(git rev-parse --verify HEAD^)
[[ "$head" == "$GITHUB_SHA" ]]
[[ "$(git rev-list --parents -1 "$head")" == "$head $candidate" ]]
[[ "$candidate" == "$audit_candidate" ]]
[[ "$(git rev-list --parents -1 "$candidate")" == "$candidate $restore_candidate" ]]
[[ "$(git rev-list --parents -1 "$restore_candidate")" == "$restore_candidate $boundary" ]]
[[ "$(git rev-parse "$restore_candidate^{tree}")" == "$restore_tree" ]]
[[ "$(git diff --name-status --no-renames "$restore_candidate" "$candidate")" == "$(printf 'M\t%s' "$lock")" ]]
[[ "$(git show "$restore_candidate:$lock" | sha256sum | cut -d' ' -f1)" == "$old_lock_sha" ]]
[[ "$(git show "$candidate:$lock" | sha256sum | cut -d' ' -f1)" == "$new_lock_sha" ]]
[[ "$(git rev-list --parents -1 "$boundary")" == "$boundary $wp1" ]]
[[ "$(git rev-parse "$boundary^{tree}")" == "$boundary_tree" ]]
[[ "$(git rev-list --parents -1 "$wp1")" == "$wp1 $pin" ]]
[[ "$(git rev-parse "$wp1^{tree}")" == "$wp1_tree" ]]
[[ "$(git rev-parse "$pin^{tree}")" == "$pin_tree" ]]
[[ "$(git rev-parse "$candidate^{tree}")" == "$accepted_tree" ]]
expected=$(printf 'A\t%s\n' .github/workflows/nightmares-r5301-wp1-audit-remediation.yml \
    ci/r5301/export-import-edge.mjs ci/r5301/recode-v3.mjs ci/r5301/wp1-gate.sh)
[[ "$(git diff --name-status --no-renames "$candidate" "$head")" == "$expected" ]]
for path in .github/workflows/nightmares-r5301-wp1-audit-remediation.yml ci/r5301/export-import-edge.mjs ci/r5301/recode-v3.mjs ci/r5301/wp1-gate.sh; do
    [[ "$(git ls-tree "$head" -- "$path" | cut -d' ' -f1-2)" == '100644 blob' ]]
done

[[ "$(git rev-parse "$head:ci/r5301/export-import-edge.mjs")" == 7e25a11c5dbf5823433da0ca9b9ef96def9a614f ]]
[[ "$(git rev-parse "$head:ci/r5301/recode-v3.mjs")" == 5df191ec9806a3f5c541696c48d6a85214259a95 ]]

job=$1
case "$job" in
    context) printf 'WP1 accepted restore baseline, targeted audit lock and isolated qualification carrier verified.\n'; exit 0 ;;
    integrity|javascript|python|firebase|playwright|audit|gate) ;;
    *) exit 2 ;;
esac
out=$2
public=$3
[[ "$out" == "$RUNNER_TEMP/r5301-wp1-private-$job" &&
   "$public" == "$RUNNER_TEMP/r5301-wp1-public-$job" &&
   ! -e "$out" && ! -e "$public" ]]
cd "$GITHUB_WORKSPACE"
git -c advice.detachedHead=false checkout --detach "$candidate" > /dev/null 2>&1
[[ "$(git rev-parse HEAD^{tree})" == "$accepted_tree" &&
   -z "$(git status --porcelain=v1 --untracked-files=all)" ]]

if [[ "$job" == javascript ]]; then
    extra=$(mktemp -d "$RUNNER_TEMP/wp1-tests.XXXXXXXX")
    git show "$head:ci/r5301/export-import-edge.mjs" > "$extra/export-import-edge.mjs"
    git show "$head:ci/r5301/recode-v3.mjs" > "$extra/recode-v3.mjs"
    if ! node --import ./ci/loopback-only.mjs --test --test-reporter=tap \
        ./tests/r5301-wp1-assisted-backup.test.mjs > "$extra/wp1.tap" 2>&1; then
        printf 'WP1 targeted suite failed.\n' >&2
        exit 1
    fi
    if ! node --import ./ci/loopback-only.mjs "$extra/export-import-edge.mjs" > "$extra/boundary.log" 2>&1; then
        printf 'WP1 boundary characterization differed.\n' >&2
        exit 1
    fi
else
    extra=
fi

python -B - "$job" "$out" "$public" "$candidate" "$head" "$extra" <<'PY'
import json
from pathlib import Path
import re
import subprocess
import sys

sys.path.insert(0, "ci/r5201")
import qualify

job, private, public, candidate, carrier, extra = sys.argv[1:]
out, safe = Path(private), Path(public)
try:
    qualify.check_toolchain()
    out.mkdir()
    if job == "integrity":
        qualify.integrity(out, safe, {
            "candidate_commit": candidate,
            "candidate_tree": "a88abd552a03ca86cde312bd1b49f8bd60343270",
            "npm_lock_sha256": "fae676b87cd0769f0f66522e7b272c044bfe8a9237373f10fcf728b9fc08adeb",
            "qualification_carrier": carrier,
            "release_eligible": False,
        })
    elif job == "javascript":
        summary = dict(re.findall(r"^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$",
                                  (Path(extra) / "wp1.tap").read_text(encoding="utf-8"), re.M))
        qualify.require(summary == {"tests": "6", "pass": "6", "fail": "0", "cancelled": "0",
                                   "skipped": "0", "todo": "0"}, "WP1 targeted counts differ")
        rows = [json.loads(line) for line in (Path(extra) / "boundary.log").read_text(encoding="utf-8").splitlines()
                if line.startswith("{")]
        qualify.require([row.get("case") for row in rows] == [
            "metadata-cap", "ordinary", "ritual-pending", "ritual-completed",
            "generation-width", "generation-ceiling", "pc-compaction"], "Boundary evidence incomplete")
        qualify.require(all(row.get("result") == "PASS" for row in rows if row["case"] != "generation-ceiling"),
                        "Restore outcome differs")
        qualify.require(rows[0].get("maxBytes") == 88 and rows[0].get("allowance") == 128,
                        "Recovery headroom differs")
        qualify.require(all(row.get("restores") == 3 for row in rows[1:4]), "Repeated recovery outcome differs")
        qualify.require(rows[3].get("ordinaryWrite") == "REJECTED_AS_EXPECTED",
                        "Ritual reserve isolation differs")
        qualify.require(rows[5].get("result") == "EXISTING_SAFE_INTEGER_GUARD" and rows[6].get("originalUntouched") is True,
                        "Generation or PC evidence differs")
        safe.mkdir(parents=True, exist_ok=True)
        qualify.write_json(safe / "wp1-supplement.json", {
            "candidate_commit": candidate, "targeted_pass": 6, "boundary": rows,
            "boundary_disposition": "DIMENSIONAL_RESTORE_PASS", "release_eligible": False,
        })
        qualify.javascript(out, safe, {"runtime_commit": qualify.RUNTIME})
    else:
        qualify.run_native(out, safe, job)
except (ValueError, KeyError, OSError, RuntimeError, subprocess.SubprocessError):
    print(f"WP1 qualification job {job} failed. Private output stays in the isolated runner.", file=sys.stderr)
    sys.exit(1)
PY
