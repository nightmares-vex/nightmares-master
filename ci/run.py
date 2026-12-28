from importlib.metadata import version
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys

from common import (
    CI, FIXTURES, LAB, NETWORK_GUARD, ROOT, SUITES, binary, capture, clean_env,
    exact_version, fixture_hashes, hash_bytes, require, source_identity_mapping, write_json,
)

EMULATOR_VERSION = "4.11.2"
EMULATOR_SHA = "b70d99344caf17c98b6f910fa8f6edf32a7c016cb1035e8915f70d38901eb97f"
BASELINE_RULES_DIGEST = "69a4fcdb552f6f84353c361415ee728706597a2363317017eed4b494769fec1c"


def tap(log, expected):
    summary = dict(re.findall(r"^# (tests|pass|fail|skipped|cancelled|todo) (\d+)$", log.read_text(encoding="utf-8"), re.M))
    want = {"tests": str(expected), "pass": str(expected), "fail": "0", "skipped": "0", "cancelled": "0", "todo": "0"}
    require(summary == want, f"Incomplete or nonpassing TAP report in {log.name}")
    return expected


def player_checks(log, *suites):
    lines = log.read_text(encoding="utf-8").splitlines()
    counts = {suite: SUITES["expected"][suite] for suite in suites}
    count = sum(counts.values())
    summary = {"PASS": count, "FAIL": 0, "SKIPPED": 0, "BLOCKED": 0}
    require(json.dumps(summary) in lines and sum(line.startswith("PASS | ") for line in lines) == count,
            f"Incomplete Player 06D3 report: {', '.join(suites)}")
    return counts


def project_js_tests(work):
    source = ROOT / SUITES["master"] / "js" / "firebase-config.js"
    config = source.read_text(encoding="utf-8-sig")
    metadata = dict(re.findall(r"\b(projectId|databaseURL)\s*:\s*['\"]([^'\"]+)['\"]", config))
    require(set(metadata) == {"projectId", "databaseURL"}, "Cannot identify configuration guards for test projection")
    synthetic = {"projectId": FIXTURES["demo_project"], "databaseURL": "https://rtdb.example.invalid"}
    patterns = {metadata[key]: value for key, value in synthetic.items()}
    patterns.update(source_identity_mapping())
    for name in (SUITES["master"], SUITES["tools"], *SUITES["legacy_master"]):
        for file in (ROOT / name).rglob("*"):
            if not file.is_file() or file.suffix not in (".js", ".mjs") or file.name == "firebase-config.js":
                continue
            text = file.read_text(encoding="utf-8-sig")
            for before, after in sorted(patterns.items(), key=lambda pair: -len(pair[0])):
                text = text.replace(before, after)
            copied = work / file.relative_to(ROOT)
            copied.parent.mkdir(parents=True, exist_ok=True)
            copied.write_text(text, encoding="utf-8")
    synthetic["apiKey"] = "AI" + "za" + "0" * 35
    text = ("export const firebaseConfig = " + json.dumps(synthetic) + ";\n"
            + "export const masterUid = " + json.dumps(FIXTURES["identities"]["master"]) + ";\n")
    for name in (SUITES["master"], *SUITES["legacy_master"]):
        if (ROOT / name / "js/firebase-config.js").is_file():
            (work / name / "js/firebase-config.js").write_text(text, encoding="utf-8")


def javascript(logs):
    node = binary("node")
    node_version = exact_version([node, "--version"], "v" + SUITES["runtimes"]["node"])
    with TemporaryDirectory(prefix="nightmares-ci-js-") as directory:
        work = Path(directory)
        project_js_tests(work)
        args = [work / SUITES["tools"] / name for name in SUITES["javascript_files"]]
        log = logs / "javascript.tap"
        capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap", *args], log)
    calendar_log = logs / "javascript-calendar.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             CI / "calendar/test-calendar.mjs"], calendar_log)
    combat_log = logs / "javascript-combat.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             CI / "combat/test-combat.mjs"], combat_log)
    world_log = logs / "javascript-world.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             CI / "rules/test-domain.mjs"], world_log)
    travel_log = logs / "javascript-travel.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             CI / "rules/test-travel.mjs"], travel_log)
    utility_log = logs / "javascript-utility.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             CI / "rules/test-utility.mjs"], utility_log)
    npc_log = logs / "javascript-npcs.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             CI / "rules/test-npcs.mjs"], npc_log)
    ritual_log = logs / "javascript-rituals.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             CI / "rules/test-rituals.mjs"], ritual_log)
    st_log = logs / "javascript-st.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap",
             ROOT / SUITES["tools"] / "test_st01_sessions.mjs"], st_log)
    return {"st_domain": tap(st_log, SUITES["expected"]["st_domain"]),
            "javascript": tap(log, SUITES["expected"]["javascript"]),
            "javascript_calendar": tap(calendar_log, SUITES["expected"]["javascript_calendar"]),
            "javascript_combat": tap(combat_log, SUITES["expected"]["javascript_combat"]),
            "javascript_world": tap(world_log, SUITES["expected"]["javascript_world"]),
            "travel_engine": tap(travel_log, SUITES["expected"]["travel_engine"]),
            "utility_engine": tap(utility_log, SUITES["expected"]["utility_engine"]),
            "npc_domain": tap(npc_log, SUITES["expected"]["npc_domain"]),
            "ritual_domain": tap(ritual_log, SUITES["expected"]["ritual_domain"])}, {"node": node_version}


def python_rules(logs):
    fixtures = fixture_hashes()
    substitutions = source_identity_mapping()
    substitutions[BASELINE_RULES_DIGEST] = fixtures["rules-b06d1-reference.json"]["fixture_sha256_canonical"]
    with TemporaryDirectory(prefix="nightmares-ci-rules-") as directory:
        work = Path(directory)
        for file in ("test_session_rules.py", "prepare_session_rules.py"):
            script = (ROOT / SUITES["tools"] / file).read_text(encoding="utf-8-sig")
            for before, after in substitutions.items():
                script = script.replace(before, after)
            (work / file).write_text(script, encoding="utf-8")
        log = logs / "python-rules.txt"
        capture([sys.executable, "-B", work / "test_session_rules.py",
                 LAB / "rules-b06d1-reference.json", LAB / "database.rules.json"], log)
    report = log.read_text(encoding="utf-8")
    count = SUITES["expected"]["python"]
    require(re.search(rf"^Ran {count} tests in", report, re.M) and report.strip().endswith("OK"), "Incomplete structural report")
    return {"python": count}, {"python": sys.version.split()[0]}


def place_emulator(dest, lab=None):
    filename = f"firebase-database-emulator-v{EMULATOR_VERSION}.jar"
    cache = lab / "emulators" if lab else Path(os.environ.get("FIREBASE_EMULATORS_PATH", Path.home() / ".cache/firebase/emulators"))
    local = cache / filename
    destination = dest / filename
    if local.is_file():
        shutil.copyfile(local, destination)
    elif lab:
        raise RuntimeError("Offline RTDB emulator missing")
    else:
        with urlopen("https://storage.googleapis.com/firebase-preview-drop/emulator/" + filename, timeout=80) as response:
            with destination.open("wb") as out:
                shutil.copyfileobj(response, out)
    require(hash_bytes(destination.read_bytes()) == EMULATOR_SHA, "RTDB emulator JAR does not match pinned digest")


def firebase(logs, lab=None, chrome=None):
    from audit import npm_environment

    fixture_hashes()
    node = binary("node")
    actual_node = exact_version([node, "--version"], "v" + SUITES["runtimes"]["node"])
    java = subprocess.check_output([binary("java"), "-version"], stderr=subprocess.STDOUT, text=True).splitlines()[0]
    require(re.search(r'version "21(?:\.|")', java), "Java 21 is required")
    with TemporaryDirectory(prefix="nightmares-ci-firebase-") as directory:
        work = Path(directory)
        for name in ("package.json", "package-lock.json", "firebase.json", "database.rules.json", "rules-b06d1-reference.json", "test-rules.mjs"):
            shutil.copyfile(LAB / name, work / name)
        lock = (work / "package-lock.json").read_bytes()
        env = npm_environment(work)
        npm_options = []
        cache = work / "emulators"
        cache.mkdir()
        if lab:
            require((lab / "npm-cache" / "_cacache").is_dir(), "Offline npm cache missing")
            place_emulator(cache, lab)
            shutil.copytree(lab / "npm-cache" / "_cacache", work / "npm-cache" / "_cacache")
            npm_options.append("--offline")
        capture([binary("npm.cmd", "npm"), "ci", "--ignore-scripts", "--no-audit", "--no-fund", *npm_options], logs / "npm-ci.log",
                cwd=work, env=env, timeout=200)
        require(lock == (work / "package-lock.json").read_bytes(), "npm ci changed the lockfile")
        package_versions = {}
        for name, expected in json.loads((work / "package.json").read_bytes())["devDependencies"].items():
            actual = json.loads((work / "node_modules" / name / "package.json").read_bytes())["version"]
            require(actual == expected, f"Dependency installation version differs: {name}")
            package_versions[name] = actual
        if not lab:
            place_emulator(cache)
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
            env.pop(key, None)
        env.update(XDG_CONFIG_HOME=str(work / "config"), FIREBASE_EMULATORS_PATH=str(cache),
                   NODE_OPTIONS="--import=" + NETWORK_GUARD.as_uri(), NO_PROXY="127.0.0.1,localhost")
        if chrome:
            env["CHROMIUM_PATH"] = str(chrome)
        executable = work / "node_modules/firebase-tools/lib/bin/firebase.js"
        log = logs / "firebase-emulator.tap"
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "database", "--config", work / "firebase.json", "node --test --test-reporter=tap test-rules.mjs"],
                log, cwd=work, env=env, timeout=180)
        calendar_log = logs / "firebase-calendar.tap"
        capture([sys.executable, "-B", CI / "calendar/rules.py", work / "database.rules.json", work / "calendar.rules.json"],
                logs / "firebase-calendar-projection.log")
        shutil.copyfile(CI / "calendar/test-rules.mjs", work / "test-calendar-rules.mjs")
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "database", "--config", work / "firebase.json", "node --test --test-reporter=tap test-calendar-rules.mjs"],
                calendar_log, cwd=work, env=env, timeout=180)
        combat_log = logs / "firebase-combat.tap"
        capture([sys.executable, "-B", CI / "combat/rules.py", work / "calendar.rules.json", work / "combat.rules.json"],
                logs / "firebase-combat-projection.log")
        shutil.copyfile(CI / "combat/test-rules.mjs", work / "test-combat-rules.mjs")
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "database", "--config", work / "firebase.json", "node --test --test-reporter=tap test-combat-rules.mjs"],
                combat_log, cwd=work, env=env, timeout=180)
        world_log = logs / "firebase-world.tap"
        capture([sys.executable, "-B", CI / "rules/rules.py", work / "combat.rules.json", work / "world-legacy.rules.json"],
                logs / "firebase-world-projection.log")
        capture([sys.executable, "-B", CI / "rules/p0_rules.py", work / "world-legacy.rules.json", work / "world.rules.json"],
                logs / "firebase-p0-projection.log")
        shutil.copyfile(CI / "rules/test-rules.mjs", work / "test-world-rules.mjs")
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "database", "--config", work / "firebase.json", "node --test --test-reporter=tap test-world-rules.mjs"],
                world_log, cwd=work, env=env, timeout=180)
        npc_log = logs / "firebase-npcs.tap"
        capture([sys.executable, "-B", CI / "rules/p0_rules.py", work / "world-legacy.rules.json",
                 work / "npc.rules.json", "--npc-register"], logs / "firebase-npc-projection.log")
        shutil.copyfile(work / "world.rules.json", logs / "p0-baseline.rules.json")
        shutil.copyfile(work / "npc.rules.json", logs / "npc-candidate.rules.json")
        shutil.copyfile(CI / "rules/test-npc-rules.mjs", work / "test-npc-rules.mjs")
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "database", "--config", work / "firebase.json", "node --test --test-reporter=tap test-npc-rules.mjs"],
                npc_log, cwd=work, env=env, timeout=180)
        ritual_log = logs / "firebase-rituals.tap"
        capture([sys.executable, "-B", CI / "rules/ritual_rules.py", work / "npc.rules.json", work / "ritual.rules.json"],
                logs / "firebase-ritual-projection.log")
        for name in ("test-ritual-rules.mjs", "ritual-fixtures.mjs"):
            shutil.copyfile(CI / "rules" / name, work / name)
        shutil.copyfile(ROOT / "alpha-050-rules-rc/js/ritual-domain.mjs", work / "ritual-domain.mjs")
        shutil.copyfile(work / "ritual.rules.json", logs / "ritual-candidate.rules.json")
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "database", "--config", work / "firebase.json", "node --test --test-reporter=tap test-ritual-rules.mjs"],
                ritual_log, cwd=work, env=env, timeout=180)
        assisted_log = logs / "firebase-assisted-rituals.tap"
        capture([sys.executable, "-B", CI / "rules/assisted_ritual_rules.py", work / "ritual.rules.json",
                 work / "assisted-ritual.rules.json"], logs / "firebase-assisted-ritual-projection.log")
        shutil.copyfile(work / "assisted-ritual.rules.json", logs / "assisted-ritual.rules.json")
        shutil.copyfile(CI / "rules/test-assisted-ritual-rules.mjs", work / "test-assisted-ritual-rules.mjs")
        shutil.copyfile(ROOT / "player-050-rules-rc/ritual-exchange.mjs", work / "ritual-exchange.mjs")
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "database", "--config", work / "firebase.json", "node --test --test-reporter=tap test-assisted-ritual-rules.mjs"],
                assisted_log, cwd=work, env=env, timeout=180)
        auth_log = logs / "firebase-b06d3-auth.log"
        if lab:
            web_sdk = work / "node_modules/firebase"
            modules = ("firebase-app.js", "firebase-auth.js", "firebase-database.js")
            require(all((web_sdk / module).is_file() for module in modules), "Offline Firebase browser modules missing")
            env["NIGHTMARES_FIREBASE_WEB_SDK"] = str(web_sdk)
        args = [sys.executable, "-B", str(CI / "b06d3/test_auth.py")]
        command = subprocess.list2cmdline(args) if os.name == "nt" else shlex.join(args)
        config = work / "firebase-auth.json"
        shutil.copyfile(CI / "b06d3/firebase.json", config)
        capture([node, executable, "emulators:exec", "--project", FIXTURES["demo_project"], "--only",
                 "auth,database", "--config", config, command], auth_log, cwd=work, env=env, timeout=210)
        from package_st01 import package
        package(work / "st03-package")
        artifact = logs / "st03-packages"
        for variant in ("ON", "OFF"):
            target = artifact / variant
            target.mkdir(parents=True)
            for name in ("PAYLOAD-MANIFEST.json", "NIGHTMARES-2.2.0-CANDIDATE-FIXTURE.zip", "artifact.tar"):
                shutil.copyfile(work / "st03-package" / variant / name, target / name)
        shutil.copyfile(CI / "rules/st01-candidate.rules.json", work / "st.rules.json")
        st_config = json.loads((work / "firebase.json").read_bytes())
        st_config["database"]["rules"] = "st.rules.json"
        write_json(work / "st-firebase.json", st_config)
        st_env = dict(env, ST02_PORT="9000", ST02_PACKAGE_ROOT=str(work), ST02_EVIDENCE=str(logs),
                      ST02_PAYLOAD=str(work / "st03-package/ON/payload/nightmares-master"))
        args = ["node", str(CI / "rules/test-st01-rules.mjs")]
        command = subprocess.list2cmdline(args) if os.name == "nt" else shlex.join(args)
        capture([node, executable, "emulators:exec", "--project", "demo-nightmares-st02a", "--only",
                 "database", "--config", work / "st-firebase.json", command],
                logs / "firebase-st.log", cwd=work, env=st_env, timeout=180)
        results = json.loads((logs / "integration-results.json").read_bytes())
        expected_st = {f"I{i:02d}": "PASS" for i in range(1, SUITES["expected"]["st_firebase"] + 1)}
        expected_st["I03"] = "PASS_CLIENT_GUARD"
        require(len(results) == len(expected_st) and {r["id"]: r["status"] for r in results} == expected_st,
                "Incomplete ST emulator results")
    return {"st_firebase": len(results), "firebase": tap(log, SUITES["expected"]["firebase"]),
            **player_checks(auth_log, "firebase_b06d3", "firebase_invite_ack"),
            "firebase_calendar": tap(calendar_log, SUITES["expected"]["firebase_calendar"]),
            "firebase_combat": tap(combat_log, SUITES["expected"]["firebase_combat"]),
            "firebase_world": tap(world_log, SUITES["expected"]["firebase_world"]),
            "firebase_npcs": tap(npc_log, SUITES["expected"]["firebase_npcs"]),
            "firebase_rituals": tap(ritual_log, SUITES["expected"]["firebase_rituals"]),
            "firebase_assisted_rituals": tap(assisted_log, SUITES["expected"]["firebase_assisted_rituals"])}, {
        "node": actual_node, "java": java, "emulator": EMULATOR_VERSION, "emulator_sha256": EMULATOR_SHA,
        "npm_lock_sha256": hash_bytes(lock), **package_versions,
    }


def travel_ui_checks(log):
    lines = log.read_text(encoding="utf-8").splitlines()
    scenarios = [line for line in lines if line.startswith("PASS | ")]
    require(scenarios == ["PASS | desktop", "PASS | mobile", "PASS | offline"],
            "Incomplete Travel UI scenario report")
    criteria = json.loads(lines[-1]) if lines else {}
    require(criteria == {f"FAC-{index:02}": "PASS" for index in range(1, 17)},
            "Incomplete Travel UI functional acceptance")
    return len(scenarios), criteria


def browser(logs, executable):
    from playwright.sync_api import sync_playwright

    actual = version("playwright")
    require(actual == SUITES["runtimes"]["playwright"], "Playwright version differs")
    with sync_playwright() as playwright:
        chrome = Path(executable or playwright.chromium.executable_path).resolve()
    require(chrome.is_file(), "Chromium executable missing. Run python -m playwright install chromium.")
    env = dict(clean_env(), CHROMIUM_PATH=str(chrome))
    harness = ROOT / SUITES["tools"] / "test_mission001_preview.py"
    spec = spec_from_file_location("preview_harness", harness)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    with TemporaryDirectory(prefix="nightmares-ci-browser-") as directory:
        work = Path(directory)
        with module.served_preview(ROOT, work):
            folder = work / "site" / SUITES["tools"]
            folder.mkdir()
            for name in ("test_browser.py", "test_session_browser.py"):
                copied = folder / name
                shutil.copyfile(ROOT / SUITES["tools"] / name, copied)
                capture([sys.executable, "-B", CI / "packaged_browser.py", copied], logs / f"{copied.stem}.log", env=env)
    capture([sys.executable, "-B", harness, ROOT, "--chrome", chrome], logs / "playwright-preview.txt", env=env)
    capture([sys.executable, "-B", CI / "verify-preview-migration.py", ROOT, "--chrome", chrome],
            logs / "playwright-preview-migration.txt", env=env)
    standard = (logs / "test_browser.log").read_text(encoding="utf-8")
    shared = (logs / "test_session_browser.log").read_text(encoding="utf-8")
    require("8/8 browser checks passed" in standard and len(re.findall(r"^PASS ", standard, re.M)) == 8, "Packaged browser controls incomplete")
    require(shared.strip() == "Shared-session UI check PASS", "Packaged session check incomplete")
    extended = json.loads((logs / "playwright-preview.txt").read_text(encoding="utf-8").strip().splitlines()[-1])
    require(extended == {"PASS": 22, "FAIL": 0, "SKIPPED": 0, "BLOCKED": 0}, "Extended browser checks incomplete")
    require((logs / "playwright-preview-migration.txt").read_text(encoding="utf-8").startswith("PASS | "), "Migration check incomplete")
    player_log = logs / "playwright-player-b06d3.log"
    capture([sys.executable, "-B", CI / "b06d3/test_player.py", "--chrome", chrome], player_log, env=env)
    ux_log = logs / "playwright-ux-0052.log"
    capture([sys.executable, "-B", CI / "b06d3/test_ux.py", "--chrome", chrome], ux_log, env=env)
    mail_log = logs / "playwright-ux-009.log"
    capture([sys.executable, "-B", CI / "b06d3/test_mail_popup.py", "--chrome", chrome], mail_log, env=env)
    calendar_log = logs / "playwright-calendar.log"
    capture([sys.executable, "-B", CI / "calendar/test_browser.py", "--chrome", chrome, "--screens", logs / "screens"],
            calendar_log, env=env)
    wheel_log = logs / "playwright-calendar-wheel.log"
    capture([sys.executable, "-B", CI / "calendar/test_wheel.py", "--chrome", chrome, "--screens", logs / "screens"],
            wheel_log, env=env)
    deployment_log = logs / "playwright-calendar-deployment.log"
    capture([sys.executable, "-B", CI / "calendar/test_deployment.py", "--chrome", chrome],
            deployment_log, env=env)
    combat_log = logs / "playwright-combat.log"
    capture([sys.executable, "-B", CI / "combat/test_browser.py", "--chrome", chrome, "--screens", logs / "screens"],
            combat_log, env=env)
    ergonomics_log = logs / "playwright-combat-ergonomics.log"
    capture([sys.executable, "-B", CI / "combat/test_browser.py", "--ergonomics", "--chrome", chrome,
             "--screens", logs / "screens"], ergonomics_log, env=env)
    invitation_log = logs / "playwright-combat-invitation.log"
    capture([sys.executable, "-B", CI / "combat/test_invitation.py", "--chrome", chrome,
             "--screens", logs / "screens"], invitation_log, env=env)
    world_log = logs / "playwright-world.log"
    capture([sys.executable, "-B", CI / "rules/test_browser.py", "--chrome", chrome,
             "--screens", logs / "screens"], world_log, env=env)
    travel_log = logs / "playwright-travel.log"
    capture([sys.executable, "-B", CI / "rules/test_travel_ui.py", "--chrome", chrome,
             "--screens", logs / "screens" / "travel"], travel_log, env=env)
    travel_scenarios, travel_criteria = travel_ui_checks(travel_log)
    utility_log = logs / "playwright-utility.log"
    capture([sys.executable, "-B", CI / "rules/test_utility_ui.py", "--chrome", chrome,
             "--screens", logs / "screens" / "utility"], utility_log, env=env)
    npc_log = logs / "playwright-npcs.log"
    capture([sys.executable, "-B", CI / "rules/test_npc_ui.py", "--chrome", chrome,
             "--screens", logs / "screens" / "npcs"], npc_log, env=env)
    ritual_log = logs / "playwright-assisted-rituals.log"
    capture([sys.executable, "-B", CI / "rules/test_assisted_ritual_ui.py", "--chrome", chrome,
             "--screens", logs / "screens" / "rituals"], ritual_log, env=env)
    st_log = logs / "playwright-st.log"
    capture([sys.executable, "-B", CI / "rules/test_st01_session_ui.py", "--chrome", chrome], st_log, env=env)
    require(st_log.read_text(encoding="utf-8").count("PASS UI Master:") == 1, "Incomplete ST browser results")
    counts = {"st_browser": 1, "browser_packaged": 9, "browser_extended": extended["PASS"], "browser_migration": 1,
            **player_checks(player_log, "browser_b06d3"), **player_checks(ux_log, "browser_ux_0052"),
            **player_checks(mail_log, "browser_ux_009"), **player_checks(calendar_log, "browser_calendar"),
            **player_checks(wheel_log, "browser_calendar_wheel"),
            **player_checks(deployment_log, "browser_calendar_deployment"),
            **player_checks(combat_log, "browser_combat"),
            **player_checks(ergonomics_log, "browser_combat_ergonomics"),
            **player_checks(invitation_log, "browser_combat_invitation"),
            **player_checks(world_log, "browser_world"), "travel_ui": travel_scenarios,
            **player_checks(utility_log, "utility_ui"), **player_checks(npc_log, "npc_ui"),
            **player_checks(ritual_log, "browser_assisted_rituals")}
    return counts, {"playwright": actual, "travel_acceptance": travel_criteria}


def gate(logs):
    needs = json.loads(os.environ["CI_NEEDS"])
    required = SUITES["required_jobs"]
    observed = {}
    problems = []
    if set(needs) != set(required):
        problems.append("Mandatory job set differs")
    for name, suites in required.items():
        job = needs.get(name, {})
        status = job.get("result", "missing")
        expected = {suite: SUITES["expected"][suite] for suite in suites}
        outputs = job.get("outputs", {}).get("result")
        result = json.loads(outputs) if outputs else {}
        if status != "success" or result.get("status") != "PASS" or result.get("counts") != expected:
            problems.append(f"{name}: {status}, missing or invalid evidence")
        observed[name] = {"conclusion": status, "validated_counts": result.get("counts", {})}
    summary = {"status": "FAIL" if problems else "PASS", "expected": sum(SUITES["expected"].values()),
               "jobs": observed, "errors": problems}
    write_json(logs / "quality-gate.json", summary)
    print(json.dumps(summary, indent=2))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as out:
            out.write(f'## Quality Gate — {summary["status"]}\n\n')
            out.write(f'{summary["expected"]} verifiche funzionali attese.\n')
            for problem in problems:
                out.write(f"- {problem}\n")
    return int(bool(problems))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("job", choices=(*SUITES["required_jobs"], "gate"))
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chrome", type=Path)
    parser.add_argument("--offline-lab", type=Path, help="Use provisioned local inputs, with no automatic downloads")
    args = parser.parse_args()
    lab = args.offline_lab.resolve() if args.offline_lab else None
    chrome = args.chrome
    if lab:
        require(lab.is_dir() and lab != ROOT and ROOT not in lab.parents, "Offline laboratory must exist outside the repository")
        if args.job in {"firebase", "playwright"}:
            require(chrome is not None, "Offline Chromium executable must be specified")
            chrome = chrome.resolve()
            require(lab in chrome.parents and chrome.is_file(), "Offline Chromium must be provisioned inside the laboratory")
            actual = hash_bytes(chrome.read_bytes())
            require(actual == (lab / "chromium.sha256").read_text(encoding="ascii").strip().lower(), "Offline Chromium digest differs")
    logs = args.out.resolve()
    logs.mkdir(parents=True, exist_ok=True)
    require(sys.version.split()[0] == SUITES["runtimes"]["python"], "Unexpected Python version")
    if args.job == "gate":
        return gate(logs)
    if args.job == "integrity":
        from qualify_st01 import integrity
        counts, details = {}, integrity(logs)
    elif args.job == "audit":
        if lab:
            from offline_audit import audit_offline
            counts, details = {}, audit_offline(logs, lab / "advisories")
        else:
            from audit import audit
            counts, details = {}, audit(logs)
    elif args.job == "playwright":
        counts, details = browser(logs, chrome)
    elif args.job == "firebase":
        counts, details = firebase(logs, lab, chrome)
    else:
        counts, details = {"javascript": javascript, "python": python_rules}[args.job](logs)
    expected = {name: SUITES["expected"][name] for name in SUITES["required_jobs"][args.job]}
    require(counts == expected, "Actual counts differ from suite manifest")
    report = {"status": "PASS", "job": args.job, "counts": counts, "details": details}
    write_json(logs / f"{args.job}.json", report)
    if os.environ.get("GITHUB_OUTPUT"):
        with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as out:
            out.write("result=" + json.dumps({"status": report["status"], "counts": counts}, separators=(",", ":")) + "\n")
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
