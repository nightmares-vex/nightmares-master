
"""Run the unchanged historical functional cases on already available local runtimes."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "ci"))
from common import CI, NETWORK_GUARD, SUITES, capture
from run import project_js_tests, python_rules, tap

parser = argparse.ArgumentParser()
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("--node", type=Path, required=True)
args = parser.parse_args()
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)
node = args.node.resolve()
counts = {}
version = subprocess.check_output([node, "--version"], text=True).strip()
command = [node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap"]

with TemporaryDirectory(prefix="nightmares-m012-2-js-") as directory:
    work = Path(directory)
    project_js_tests(work)
    log = out / "javascript.tap"
    files = [work / SUITES["tools"] / file for file in SUITES["javascript_files"]]
    capture([*command, *files], log)
    counts["javascript"] = tap(log, SUITES["expected"]["javascript"])

extra = {
    "javascript_calendar": "calendar/test-calendar.mjs",
    "javascript_combat": "combat/test-combat.mjs",
    "javascript_world": "rules/test-domain.mjs",
    "travel_engine": "rules/test-travel.mjs",
    "utility_engine": "rules/test-utility.mjs",
    "npc_domain": "rules/test-npcs.mjs",
    "ritual_domain": "rules/test-rituals.mjs",
}
for suite, file in extra.items():
    log = out / (suite + ".tap")
    capture([*command, CI / file], log)
    counts[suite] = tap(log, SUITES["expected"][suite])

python_count, toolchain = python_rules(out)
counts.update(python_count)
result = {
    "execution": "historical_test_cases_on_local_toolchain",
    "pinned_job_certification": False,
    "node": version,
    **toolchain,
    "counts": counts,
    "passed": sum(counts.values()),
}
(out / "historical-local.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
print(json.dumps(result))
