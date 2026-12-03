from pathlib import PurePosixPath
import json
import re

import yaml

from common import CI, LAB, ROOT, SUITES, FIXTURES, fixture_hashes, git, require, source_identity_mapping


class UniqueKeys(yaml.BaseLoader):
    pass


def unique_mapping(loader, node):
    pairs = loader.construct_pairs(node)
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate YAML key")
    return result


UniqueKeys.add_constructor("tag:yaml.org,2002:map", unique_mapping)


def workflow():
    file = ROOT / ".github/workflows/nightmares-ci.yml"
    raw = file.read_text(encoding="utf-8")
    document = yaml.load(raw, Loader=UniqueKeys)
    jobs = document["jobs"]
    mandatory = set(SUITES["required_jobs"])
    require(set(jobs) == mandatory | {"gate"}, "Required workflow jobs missing or changed")
    require(set(jobs["gate"]["needs"]) == mandatory, "Quality Gate must depend on every mandatory job")
    require(jobs["gate"]["if"] == "${{ always() }}", "Quality Gate must evaluate failed and skipped jobs")
    require(set(document["on"]) == {"push", "pull_request"}, "Unexpected workflow trigger")
    require("main" not in document["on"]["push"]["branches"], "This workflow does not run on main pushes")
    require(document["permissions"] == {"contents": "read"}, "Workflow token permissions differ")
    require(document["concurrency"]["cancel-in-progress"] == "true", "Concurrency guard missing")
    require(not re.search(r"\bsecrets\s*\.|pull_request_target|deploy-pages|firebase\s+deploy", raw), "Forbidden CI capability")
    pins = json.loads((CI / "actions-lock.json").read_bytes())
    seen = set()
    for name, job in jobs.items():
        require(job.get("runs-on") == "ubuntu-22.04", f"Unexpected runner for {name}")
        require(name == "gate" or not ({"needs", "if", "continue-on-error"} & job.keys()), f"Required job {name} is conditional")
        require(not ({"environment", "permissions", "continue-on-error"} & job.keys()), f"Unexpected job capabilities in {name}")
        require(1 <= int(job["timeout-minutes"]) <= 15, f"Missing job timeout: {name}")
        for step in job["steps"]:
            if "uses" not in step:
                continue
            repo, separator, revision = step["uses"].partition("@")
            require(separator and re.fullmatch(r"[a-f0-9]{40}", revision) and pins.get(repo) == revision, "Unverified action pin")
            seen.add(repo)
            if repo == "actions/checkout":
                require(step["with"]["persist-credentials"] == "false", "Checkout credentials must not persist")
            if repo == "actions/upload-artifact":
                require(1 <= int(step["with"]["retention-days"]) <= 7, "Artifact retention exceeds policy")
    require(seen == set(pins), "Action manifest differs from workflow")
    return sorted(mandatory)


def review_new_files():
    base = SUITES["baseline"]
    git("merge-base", "--is-ancestor", base, "HEAD")
    git("diff", "--check", base)
    require(not git("diff", "--name-only", "--diff-filter=DMRT", base).strip(), "Protected baseline file modified")
    lab_dependencies = {"ci/firebase/package.json", "ci/firebase/package-lock.json"}
    adoption = "2017d650b2ed5cb69fcbaa6b4a4fb0d408b663de"
    git("merge-base", "--is-ancestor", adoption, "HEAD")
    changed = set(git("diff", "--name-only", "--diff-filter=CDMRTUXB", adoption).decode().splitlines())
    require(changed <= lab_dependencies | {".github/workflows/nightmares-ci.yml", "ci/integrity.py", "ci/run.py", "ci/suites.json"},
            "File outside the permitted CI extension modified")
    qualified = "e53c043e530101bf471bc0b06d4eafbf18dc746b"
    git("merge-base", "--is-ancestor", qualified, "HEAD")
    ux_changes = set(git("diff", "--name-only", "--diff-filter=CDMRTUXB", qualified).decode().splitlines())
    require(ux_changes <= lab_dependencies | {"ci/integrity.py", "ci/run.py", "ci/suites.json", "ci/b06d3/test_player.py",
                          "ci/b06d3/test_auth.py", "alpha-020-b06d3-rc/README.md",
                          "player-200-b06d3-rc/index.html", "player-200-b06d3-rc/campaign.mjs", "player-200-b06d3-rc/sw.js"},
            "Protected qualified file modified")
    approved_ux = "f2fd3c9f343971d23207fd5008ac9cb69d16db2b"
    git("merge-base", "--is-ancestor", approved_ux, "HEAD")
    allowed_addendum = {"ci/integrity.py", "ci/run.py", "ci/suites.json", "ci/b06d3/test_player.py", "ci/b06d3/test_ux.py",
                        "ci/b06d3/test_mail_popup.py", "player-200-b06d3-rc/index.html", "player-200-b06d3-rc/campaign.mjs",
                        "player-200-b06d3-rc/sw.js", "player-200-b06d3-rc/invite-dialog.mjs", "player-200-b06d3-rc/mail-dialog.mjs"}
    calendar_base = "5fe273a37860f840f37722e656a35193b9741ee9"
    git("merge-base", "--is-ancestor", calendar_base, "HEAD")
    require(set(git("diff", "--name-only", approved_ux, calendar_base).decode().splitlines()) <= allowed_addendum,
            "The 06D3 baseline includes changes outside UX-009")
    calendar_ci = {"ci/integrity.py", "ci/run.py", "ci/suites.json"}
    calendar_dirs = ("alpha-030-calendar-rc/", "player-030-calendar-rc/", "ci/calendar/")
    approved_calendar = "cec0317cd333005d2ecfc39c9b291173d5af882b"
    git("merge-base", "--is-ancestor", approved_calendar, "HEAD")
    calendar_delta = set(git("diff", "--name-only", calendar_base, approved_calendar).decode().splitlines())
    require(all(path in calendar_ci or path.startswith(calendar_dirs) for path in calendar_delta),
            "Consolidated release or unrelated file changed by World & Calendar")
    combat_dirs = ("alpha-040-combat-rc/", "player-040-combat-rc/", "ci/combat/")
    approved_combat = "51145209cca76da7273edefc53ceddca84aa726b"
    git("merge-base", "--is-ancestor", approved_combat, "HEAD")
    combat_delta = set(git("diff", "--name-only", approved_calendar, approved_combat).decode().splitlines())
    require(all(path in calendar_ci or path.startswith(combat_dirs) for path in combat_delta),
            "Consolidated release or unrelated file changed by Combat & Bestiary")
    rules_dirs = ("alpha-050-rules-rc/", "player-050-rules-rc/", "ci/rules/")
    p0_files = {"ci/offline_audit.py", "ci/b06d3/test_auth.py", "MISSION-008.1-REPORT.md", "MISSION-008.1-CONTINUATION.md",
                "MISSION-008.1-P0-DESIGN.md", "MISSION-008.1-P0-SECURITY-RULES.md",
                "MISSION-008.1-P0-IMPLEMENTATION.md", "MISSION-008.1-TOOLCHAIN-PLAN.md"}
    rules_delta = set(git("diff", "--name-only", approved_combat).decode().splitlines())
    require(all(path in calendar_ci | lab_dependencies | p0_files or path.startswith(rules_dirs) for path in rules_delta),
            "Consolidated release or unrelated file changed by Rules & DM Screen")
    private_assets = {"rules-data.mjs", "defects-data.mjs", "prices-data.mjs", "FONTI-REGOLE.md"}
    for path in (ROOT / 'alpha-050-rules-rc').rglob('*'):
        require(path.name not in private_assets, f"Static P0 content remains: {path.name}")
    added = set(git("diff", "--name-only", "--diff-filter=A", base).decode().splitlines())
    added.update(git("ls-files", "--others", "--exclude-standard").decode().splitlines())
    sensitive = re.compile(
        r"AIza[\w-]{35}|github_pat_[\w-]{35,}|gh[pousr]_[A-Za-z0-9]{30,}|"
        r"ya29\.[\w-]{16,}|GOCSPX-[\w-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"
        r"eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{16}"
    )
    icons = {
        "player-200-b06d3-rc/icon-192.png": "cea557049376760258b87efa49eaf14af16519e569092b1a16d5c4d671fb015b",
        "player-200-b06d3-rc/icon-512.png": "5bea8a94330b6bf35e4e11524ffb6184888dbb713d31bf6dad2be476615cad41",
    }
    icons.update({path.replace("player-200-b06d3-rc/", "player-030-calendar-rc/"): digest
                  for path, digest in tuple(icons.items())})
    icons.update({path.replace("player-200-b06d3-rc/", "player-040-combat-rc/"): digest
                  for path, digest in tuple(icons.items()) if path.startswith("player-200-b06d3-rc/")})
    icons.update({path.replace("player-200-b06d3-rc/", folder + "/"): digest
                  for folder in ("alpha-050-rules-rc", "player-050-rules-rc")
                  for path, digest in tuple(icons.items()) if path.startswith("player-200-b06d3-rc/")})
    from common import hash_bytes
    for filename in sorted(added | changed):
        path = PurePosixPath(filename)
        require(not set(path.parts) & {"node_modules", "__pycache__", ".cache", ".firebase"}, f"Unexpected build output: {filename}")
        require(path.suffix not in {".zip", ".log", ".tap", ".jar", ".bak"}, f"Unexpected artifact: {filename}")
        if filename in icons:
            require(hash_bytes((ROOT / filename).read_bytes()) == icons[filename], "Stable PWA icon changed")
            continue
        text = (ROOT / filename).read_text(encoding="utf-8-sig")
        require(not sensitive.search(text), f"Sensitive-value pattern: {filename}")
        require(not any(value in text for value in source_identity_mapping()), f"Operational UID in new file: {filename}")
    return len(added)


def verify():
    directories = (SUITES["master"], SUITES["player"], SUITES["legacy_player"], *SUITES["legacy_master"])
    require(all((ROOT / path / "index.html").is_file() for path in directories), "Application or legacy test dependency missing")
    scripts = (*SUITES["javascript_files"], "prepare_session_rules.py", "test_session_rules.py",
               "test_browser.py", "test_session_browser.py", "test_mission001_preview.py")
    require(all((ROOT / SUITES["tools"] / path).is_file() for path in scripts), "Mandatory test script missing")
    fixture_hashes()
    config = json.loads((LAB / "firebase.json").read_bytes())
    require(config == {"database": {"rules": "database.rules.json"}, "emulators": {
        "database": {"host": "127.0.0.1", "port": 9000}, "ui": {"enabled": False}, "singleProjectMode": True,
    }}, "Firebase configuration exceeds single loopback database")
    require(FIXTURES["demo_project"].startswith("demo-"), "Firebase project must be a demo")
    auth = json.loads((CI / "b06d3/firebase.json").read_bytes())
    expected = json.loads(json.dumps(config))
    expected["emulators"]["auth"] = {"host": "127.0.0.1", "port": 9099}
    require(auth == expected, "Player Authentication emulator must be isolated on loopback")
    tests = (LAB / "test-rules.mjs").read_text(encoding="utf-8-sig")
    require(f"projectId='{FIXTURES['demo_project']}'" in tests and "127.0.0.1:9000" in tests, "Firebase test isolation missing")
    return {"required_jobs": workflow(), "reviewed_new_files": review_new_files(), "loopback_fixtures": True}
