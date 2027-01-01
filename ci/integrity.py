from pathlib import PurePosixPath
import json
import re

import yaml

from common import CI, LAB, ROOT, SUITES, FIXTURES, fixture_hashes, git, require, source_identity_mapping
from evidence_integrity import DOSSIERS, scan_text, verify_dossier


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
                if name in {"integrity", "javascript", "playwright"}:
                    require(step["with"].get("fetch-depth") == "0",
                            f"Full Git history is required for baseline and rollback checks in {name}")
            if repo == "actions/upload-artifact":
                require(1 <= int(step["with"]["retention-days"]) <= 7, "Artifact retention exceeds policy")
    require(seen == set(pins), "Action manifest differs from workflow")
    phase_a_workflow(jobs['integrity']['steps'])
    operational_workflow(jobs['javascript']['steps'])
    return sorted(mandatory)


def phase_a_workflow(steps):
    guard = "${{ github.event_name == 'push' && github.ref == 'refs/heads/develop/final-qualification-a' && github.repository == 'nightmares-vex/nightmares-master' && github.event.repository.private == false }}"
    phase_a = [step for step in steps if "Phase A" in step.get("name", "")]
    require(len(phase_a) == 3 and all(step.get("if") == guard for step in phase_a),
            "Phase A workflow must stay on the designated fork and development ref")
    supplemental, staging, upload = phase_a
    require(supplemental.get("run", "").splitlines() == [
        "set -o pipefail",
        'python -B ci/test_evidence_integrity.py 2>&1 | tee "$RUNNER_TEMP/nightmares-integrity/phase-a-supplemental.log"',
    ], "Phase A historical supplementals differ")
    require(staging.get("run", "").splitlines() == [
        "set -o pipefail",
        'python -B ci/test_phase_a_package.py --with-staging --out "$RUNNER_TEMP/nightmares-phase-a" 2>&1 | tee "$RUNNER_TEMP/nightmares-integrity/phase-a-packages.log"',
    ], "Phase A staging qualification command differs")
    artifact = upload["with"]
    prefix = "${{ runner.temp }}/nightmares-phase-a/"
    require(artifact["name"] == "phase-a-staging-candidate" and artifact["retention-days"] == "1"
            and artifact["if-no-files-found"] == "error"
            and set(artifact["path"].splitlines()) == {prefix + file for file in (
                "staging-first/NIGHTMARES-1.9.0-CANDIDATE-STAGING.zip", "staging-first/artifact.tar",
                "staging-first/PAYLOAD-MANIFEST.json", "staging-first/PAYLOAD-SHA256SUMS.txt",
                "staging-first/firebase-hosting-config.json", "phase-a-result.json")},
            "Phase A upload scope differs")


def operational_workflow(steps):
    rc_context = (
        "github.repository == 'nightmares-vex/nightmares-master' && "
        "(github.ref == 'refs/heads/develop/wp-14b1-rc210' || "
        "github.ref == 'refs/heads/develop/wp-14b2-q01-clock-resilience' || "
        "github.ref == 'refs/heads/develop/wp-14c-q01-final-ui' || "
        "github.ref == 'refs/heads/develop/wp-14e-q01-definitive-packaging')"
    )
    expected = {
        "name": "Qualify definitive synthetic fixture",
        "if": "${{ !(" + rc_context + ") }}",
        "run": 'python -B ci/test_operational_package.py --out "$RUNNER_TEMP/nightmares-definitive-fixture"',
    }
    matches = [step for step in steps if step.get("name") == expected["name"]]
    require(matches == [expected], "Definitive synthetic qualification command differs")
    rc_steps = [step for step in steps if step.get("name") == "Qualify RC 2.1.0 synthetic fixture"]
    require(len(rc_steps) == 1 and set(rc_steps[0]) == {"name", "if", "run"}
            and rc_steps[0]["if"] == "${{ (" + rc_context + ") }}"
            and rc_steps[0]["run"].splitlines()[:1] == [
                'python -B ci/qualify_rc210.py package --out "$RUNNER_TEMP/nightmares-definitive-fixture"'
            ], "RC 2.1.0 qualification must stay on the designated fork and development refs")
    regression = next(step for step in steps if step.get("name") == "Run JavaScript Regression")
    require(max(steps.index(matches[0]), steps.index(rc_steps[0])) < steps.index(regression),
            "Fixture qualification requires a clean checkout")


def packaging_workflow():
    raw = (ROOT / ".github/workflows/nightmares-pages-package.yml").read_text(encoding="utf-8")
    document = yaml.load(raw, Loader=UniqueKeys)
    require(set(document["on"]) == {"workflow_dispatch"}, "Packaging must be manually dispatched")
    inputs = document["on"]["workflow_dispatch"]["inputs"]
    require(set(inputs) == {"commit", "tree"} and all(
        item["type"] == "string" and item["required"] == "true" for item in inputs.values()),
        "Packaging Git pins must be explicit inputs")
    require(document["permissions"] == {"contents": "read"}
            and document["concurrency"]["cancel-in-progress"] == "true", "Unexpected packaging permissions")
    require(not re.search(r"\bsecrets\s*\.|pull_request_target|deploy-pages|firebase\s+deploy", raw),
            "Forbidden packaging workflow capability")
    require(set(document["jobs"]) == {"package"}, "Unexpected packaging workflow job")
    job = document["jobs"]["package"]
    guard = "${{ github.repository == 'nightmares-vex/nightmares-master' && github.event.repository.private == false }}"
    require(job.get("if") == guard and job.get("runs-on") == "ubuntu-22.04"
            and 1 <= int(job["timeout-minutes"]) <= 5, "Packaging public-fork runner policy differs")
    require(set(job) == {"if", "runs-on", "timeout-minutes", "steps"}, "Unexpected packaging job capabilities")
    checkout, python, build, upload, evidence = job["steps"]
    pins = json.loads((CI / "actions-lock.json").read_bytes())
    for step, action in ((checkout, "actions/checkout"), (python, "actions/setup-python"), (upload, "actions/upload-artifact"),
                         (evidence, "actions/upload-artifact")):
        require(step["uses"] == f"{action}@{pins[action]}", "Unverified packaging action pin")
    require(checkout["with"] == {"persist-credentials": "false", "fetch-depth": "0"}
            and python["with"] == {"python-version": SUITES["runtimes"]["python"]}, "Packaging checkout or runtime differs")
    require(set(build) == {"name", "env", "run"} and build["env"] == {
        "PINNED_COMMIT": "${{ inputs.commit }}", "PINNED_TREE": "${{ inputs.tree }}"},
        "Packaging input must use the environment")
    require(build["run"].splitlines() == [
        'test "$PINNED_COMMIT" = "$GITHUB_SHA"',
        'python -B ci/package_rc.py --commit "$PINNED_COMMIT" --tree "$PINNED_TREE" --out "$RUNNER_TEMP/nightmares-pages"',
    ], "Packaging build command differs")
    prefix = "${{ runner.temp }}/nightmares-pages/"
    for step, name, files in (
        (upload, "nightmares-pages-local-qualification", {"artifact.tar"}),
        (evidence, "nightmares-release-evidence-local",
         {"NIGHTMARES-2.0.0-STABLE-LOCAL.zip", "PAYLOAD-MANIFEST.json", "PAYLOAD-SHA256SUMS.txt"}),
    ):
        delivery = step["with"]
        require(delivery["name"] == name and delivery["retention-days"] == "1"
                and delivery["if-no-files-found"] == "error"
                and set(delivery["path"].splitlines()) == {prefix + item for item in files},
                "Qualification artifact upload scope differs")


def strict_whitespace(base, crlf_paths):
    rules = "blank-at-eol,blank-at-eof,space-before-tab"
    changed = set(filter(None, git("diff", "--name-only", "-z", base).decode().split("\0")))
    attested_crlf = set(crlf_paths)
    for paths, cr_at_eol in ((changed - attested_crlf, "-cr-at-eol"), (changed & attested_crlf, "cr-at-eol")):
        includes = [f":(literal){path}" for path in sorted(paths)]
        # Bound argument size as attested dossiers accumulate, including on Windows.
        for start in range(0, len(includes), 48):
            git("-c", f"core.whitespace={rules},{cr_at_eol}", "diff", "--check", base,
                "--", *includes[start:start + 48])


def verify_technical_delta(baseline, permitted, untracked, mission="M012.2-R3", tip=None):
    revisions = (baseline, tip) if tip else (baseline,)
    delta = git("diff", "--name-status", "--no-renames", "-z", *revisions).decode().split("\0")[:-1]
    require(all(status in {"A", "M"} and path in permitted
                for status, path in zip(delta[::2], delta[1::2], strict=True)) and not untracked,
            f"File outside the {mission} technical scope modified")
    for entry in git("ls-files", "--stage", "-z", "--", *sorted(permitted)).decode().split("\0"):
        require(not entry or entry.startswith("100644 "), "Unexpected Integrity source file mode")


def verify_regular_modifications(baseline, permitted, untracked, mission, tip=None):
    verify_technical_delta(baseline, permitted, untracked, mission=mission, tip=tip)
    revisions = (baseline, tip) if tip else (baseline,)
    require(not git("diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", *revisions),
            f"{mission} requires existing regular files")


def verify_candidate_delta(baseline, tree, permitted, untracked, tip=None):
    require(git("rev-parse", f"{baseline}^{{tree}}").decode().strip() == tree,
            "FIX-01 accepted tree differs")
    git("merge-base", "--is-ancestor", baseline, "HEAD")
    verify_regular_modifications(baseline, permitted, untracked, mission="1.9.0 Candidate", tip=tip)
    revisions = (baseline, tip) if tip else (baseline,)
    actual = set(git("diff", "--name-only", "--no-renames", "-z", *revisions).decode().split("\0")[:-1])
    require(actual == permitted, "1.9.0 Candidate requires the exact approved delta")


def verify_protected_baseline(base):
    changes = git("diff", "--raw", "--no-abbrev", "--diff-filter=DMRT", "-z", base)
    # R2-B2 transport isolation was accepted in B3. Pin the exact regular-file
    # modification from 00b4229a1eed6cf91a9dcef488acd0f44a68dfa5.
    approved = (
        b":100644 100644 faf19950381d7bb6cff241865916ad5806be688d "
        b"e5c53afa7facb55b2bd51645d80776238e8fa34e M\0"
        b"alpha-020-b06d2-rc/js/cloud-store.js\0"
    )
    require(changes in (b"", approved), "Protected baseline file modified")


def review_new_files(dossiers, identities):
    from package_rc import (
        UI_RUNTIME_BLOBS, UI_STABLE_COMMIT, UI_TECHNICAL_PATHS, Q04_RUNTIME_BLOBS, Q04_TECHNICAL_PATHS,
        STABLE_201_TECHNICAL_DELTA, is_ui_cycle_source, is_q04_source, is_stable_201_source, verify_ui_cycle_source,
    )
    head = git("rev-parse", "HEAD").decode().strip()
    ui_cycle = is_ui_cycle_source(head)
    if ui_cycle:
        require(not git("status", "--porcelain=v1", "--untracked-files=all"),
                "UI Cycle 01 qualification requires the exact clean commit")
        verify_ui_cycle_source(head)
    stable_tip = UI_STABLE_COMMIT if ui_cycle else None
    ui_paths = set(UI_RUNTIME_BLOBS) | UI_TECHNICAL_PATHS if ui_cycle else set()
    if ui_cycle and is_q04_source(head):
        ui_paths |= set(Q04_RUNTIME_BLOBS) | Q04_TECHNICAL_PATHS
        if is_stable_201_source(head):
            ui_paths |= set(STABLE_201_TECHNICAL_DELTA)
    base = SUITES["baseline"]
    git("merge-base", "--is-ancestor", base, "HEAD")
    attested_paths = {path for dossier in dossiers for path in dossier["paths"]}
    crlf_paths = sorted({path for dossier in dossiers for path in dossier["crlf_paths"]})
    strict_whitespace(base, crlf_paths)
    verify_protected_baseline(base)
    approved_travel_ui = "d92f46f2644d9dcc016a457966c96e0e42535aa6"
    git("merge-base", "--is-ancestor", approved_travel_ui, "HEAD")
    lab_dependencies = {"ci/firebase/package.json", "ci/firebase/package-lock.json"}
    adoption = "2017d650b2ed5cb69fcbaa6b4a4fb0d408b663de"
    git("merge-base", "--is-ancestor", adoption, "HEAD")
    changed = set(git("diff", "--name-only", "--diff-filter=CDMRTUXB", adoption, approved_travel_ui).decode().splitlines())
    require(changed <= lab_dependencies | {".github/workflows/nightmares-ci.yml", "ci/integrity.py", "ci/run.py", "ci/suites.json"},
            "File outside the permitted CI extension modified")
    qualified = "e53c043e530101bf471bc0b06d4eafbf18dc746b"
    git("merge-base", "--is-ancestor", qualified, "HEAD")
    ux_changes = set(git("diff", "--name-only", "--diff-filter=CDMRTUXB", qualified, approved_travel_ui).decode().splitlines())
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
    rules_delta = set(git("diff", "--name-only", approved_combat, approved_travel_ui).decode().splitlines())
    require(all(path in calendar_ci | lab_dependencies | p0_files or path.startswith(rules_dirs) for path in rules_delta),
            "Consolidated release or unrelated file changed by Rules & DM Screen")
    release_files = {
        "ci/integrity.py", "ci/run.py", "ci/suites.json", "docs/CI.md",
        "ci/rules/test_travel_ui.py", "ci/rules/test_travel_pwa_release.py", "ci/rules/package_travel_release.py",
        "alpha-050-rules-rc/README.md", "alpha-050-rules-rc/index.html",
        "alpha-050-rules-rc/manifest.webmanifest", "alpha-050-rules-rc/sw.js",
        "player-050-rules-rc/index.html", "player-050-rules-rc/manifest.webmanifest", "player-050-rules-rc/sw.js",
    }
    approved_release = "ea8169d3ef58b84523ed7ba6991ae071dc14fce8"
    git("merge-base", "--is-ancestor", approved_release, "HEAD")
    release_delta = set(git("diff", "--name-only", approved_travel_ui, approved_release).decode().splitlines())
    require(release_delta <= release_files, "File outside the 0.6.0 qualification and release scope modified")
    utility_files = {
        "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/js/name-data.mjs",
        "alpha-050-rules-rc/js/name-generator.mjs", "alpha-050-rules-rc/js/trauma-calculator.mjs",
        "alpha-050-rules-rc/js/utility-panel.mjs", "alpha-050-rules-rc/rules.css", "alpha-050-rules-rc/sw.js",
        "ci/integrity.py", "ci/run.py", "ci/suites.json", "ci/rules/test-utility.mjs", "ci/rules/test_utility_ui.py",
    }
    untracked = set(git("ls-files", "--others", "--exclude-standard").decode().splitlines())
    approved_utility = "dac1e4557177d2745139678d013f966cb9f924c2"
    git("merge-base", "--is-ancestor", approved_utility, "HEAD")
    utility_delta = set(git("diff", "--name-only", approved_release, approved_utility).decode().splitlines())
    require(utility_delta <= utility_files, "File outside the M010.1 Utility scope modified")
    npc_files = {
        "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/js/name-data.mjs",
        "alpha-050-rules-rc/js/name-generator.mjs", "alpha-050-rules-rc/js/utility-panel.mjs",
        "alpha-050-rules-rc/js/npc-domain.mjs", "alpha-050-rules-rc/js/npc-backup.mjs",
        "alpha-050-rules-rc/js/npc-store.mjs", "alpha-050-rules-rc/js/npc-panel.mjs",
        "alpha-050-rules-rc/rules.css", "alpha-050-rules-rc/sw.js", "ci/integrity.py", "ci/run.py", "ci/suites.json",
        "ci/rules/p0_rules.py", "ci/rules/NPC-SCHEMA.md", "ci/rules/test-npcs.mjs", "ci/rules/test-npc-rules.mjs", "ci/rules/test_npc_ui.py",
        "ci/rules/test-utility.mjs", "ci/rules/test_utility_ui.py",
    }
    approved_npcs = "f53ef525a65986a6c2e4eee846a8c1f7e641aec2"
    git("merge-base", "--is-ancestor", approved_npcs, "HEAD")
    npc_delta = set(git("diff", "--name-only", approved_utility, approved_npcs).decode().splitlines())
    require(npc_delta <= npc_files, "File outside the M010.2 NPC scope modified")
    release_070_files = {
        ".github/workflows/nightmares-ci.yml",
        "alpha-050-rules-rc/README.md", "alpha-050-rules-rc/index.html",
        "alpha-050-rules-rc/manifest.webmanifest", "alpha-050-rules-rc/sw.js",
        "player-050-rules-rc/index.html", "player-050-rules-rc/manifest.webmanifest", "player-050-rules-rc/sw.js",
        "ci/integrity.py", "ci/rules/test_npc_ui.py", "ci/rules/test_release_070.py",
        "ci/rules/package_release_070.py", "docs/RELEASE-0.7.0-STATUS.md",
    }
    approved_070 = "cf3aa3a7508d288e007f4fca4852b70bb6310ab6"
    git("merge-base", "--is-ancestor", approved_070, "HEAD")
    delta_070 = set(git("diff", "--name-only", approved_npcs, approved_070).decode().splitlines())
    require(delta_070 <= release_070_files, "File outside the M010.3 release scope modified")
    ritual_files = {
        "MISSION-011.1-REPORT.md", "docs/MISSION-011.1-ARCHITECTURE.md",
        "alpha-050-rules-rc/js/ritual-domain.mjs", "ci/rules/ritual_rules.py",
        "ci/rules/ritual-fixtures.mjs", "ci/rules/test-rituals.mjs", "ci/rules/test-ritual-rules.mjs",
        "ci/integrity.py", "ci/run.py", "ci/suites.json",
    }
    approved_ritual = "5793e9ef6d90e252de9267b7d08f1935c9cee7d8"
    git("merge-base", "--is-ancestor", approved_ritual, "HEAD")
    ritual_delta = set(git("diff", "--name-only", approved_070, approved_ritual).decode().splitlines())
    require(ritual_delta <= ritual_files, "File outside the M011.1 qualification scope modified")
    remediation_files = {"ci/firebase/package-lock.json", "ci/integrity.py", "MISSION-011.1-R1-REPORT.md"}
    approved_r1 = "99e55208eece164412c23b5d1823254713e88e51"
    git("merge-base", "--is-ancestor", approved_r1, "HEAD")
    remediation_delta = set(git("diff", "--name-only", approved_ritual, approved_r1).decode().splitlines())
    require(remediation_delta <= remediation_files, "File outside the M011.1-R1 remediation scope modified")
    persistence_files = {
        "ci/integrity.py", "MISSION-011.1-R2-REPORT.md",
        "docs/MISSION-011.1-R2-PERSISTENCE-INVENTORY.md", "docs/MISSION-011.1-R2-ADR.md",
        "ci/ritual-persistence/browser-fixture.mjs", "ci/ritual-persistence/copy_rules.py",
        "ci/ritual-persistence/player-store.mjs", "ci/ritual-persistence/run_lab.py",
        "ci/ritual-persistence/test_browser.py", "ci/ritual-persistence/test-copy-rules.mjs",
    }
    approved_r2 = "ec6e1881904d0554315e9595aa491517a39f6227"
    git("merge-base", "--is-ancestor", approved_r2, "HEAD")
    persistence_delta = set(git("diff", "--name-only", approved_r1, approved_r2).decode().splitlines())
    require(persistence_delta <= persistence_files, "File outside the M011.1-R2 laboratory scope modified")
    assisted_files = {
        "MISSION-011.2-REPORT.md", "ci/integrity.py", "ci/run.py", "ci/suites.json",
        "ci/rules/assisted_ritual_rules.py", "ci/rules/test-assisted-ritual-rules.mjs",
        "ci/rules/test_assisted_ritual_ui.py", "ci/rules/test_npc_ui.py",
        "alpha-050-rules-rc/index.html", "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/js/ritual-panel.mjs", "alpha-050-rules-rc/sw.js",
        "player-050-rules-rc/campaign.mjs", "player-050-rules-rc/index.html",
        "player-050-rules-rc/ritual-exchange.mjs", "player-050-rules-rc/ritual-notices.mjs", "player-050-rules-rc/sw.js",
    }
    assisted_baseline = "657e3291bdd38806ce050561bf2e7b24761720c6"
    git("merge-base", "--is-ancestor", assisted_baseline, "HEAD")
    assisted_delta = set(git("diff", "--name-only", approved_r2, assisted_baseline).decode().splitlines())
    require(assisted_delta <= assisted_files, "File outside the M011.2 assisted integration scope modified")
    design_baseline = "bda19bfb7758ae3f3e61611fd709def4be403357"
    git("merge-base", "--is-ancestor", design_baseline, "HEAD")
    design_files = set(git("diff", "--name-only", assisted_baseline, design_baseline).decode().splitlines())
    design_dossiers = ("docs/M012.1/", "docs/M012.1-R1/")
    require(all(path.startswith(design_dossiers) for path in design_files), "Design baseline contains runtime changes")
    master_scope = {
        "alpha-050-rules-rc/index.html", "alpha-050-rules-rc/ux.css", "alpha-050-rules-rc/rules.css",
        "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/js/calendar-panel.js",
        "alpha-050-rules-rc/js/npc-panel.mjs", "alpha-050-rules-rc/js/world-panel.mjs",
        "alpha-050-rules-rc/js/ritual-panel.mjs", "alpha-050-rules-rc/sw.js",
        "ci/integrity.py", "ci/rules/test_browser.py", "ci/rules/test_npc_ui.py",
        "ci/rules/test_utility_ui.py", "ci/rules/test_travel_ui.py", "ci/rules/test_assisted_ritual_ui.py",
    }
    historical_integrity = {"ci/integrity.py", "ci/evidence_integrity.py", "ci/test_evidence_integrity.py"}
    player_ux = {
        "player-050-rules-rc/index.html",
        "player-050-rules-rc/calendar-panel.mjs",
        "player-050-rules-rc/ritual-notices.mjs",
        "player-050-rules-rc/sw.js",
        "ci/calendar/test_player_progression.py",
        "ci/rules/test_player_ritual_feedback.py",
        "ci/rules/test_assisted_ritual_ui.py",
        "ci/m0123/test_player_ui.py",
        "ci/m0123/test_player_upgrade.py",
    }
    r3_delivery = "0a4ec04904a1afb834c9b729a6673ffd12aad64e"
    git("merge-base", "--is-ancestor", r3_delivery, "HEAD")
    m0123_technical = "02d51324fdbe7e972e600708f9c4908a44994cc3"
    m0123_delivery = "4988c9c84518c6bc729bb7d52c6fa388746a7fba"
    require(git("rev-parse", f"{m0123_technical}^{{tree}}").decode().strip()
            == "3325e315bf10fa1cf6c1da80ac552828ad2d0ab2", "M012.3 technical tree mismatch")
    git("merge-base", "--is-ancestor", m0123_technical, m0123_delivery)
    git("merge-base", "--is-ancestor", m0123_delivery, "HEAD")
    verify_technical_delta(r3_delivery, {"ci/integrity.py", "ci/evidence_integrity.py"} | player_ux,
                           set(), mission="M012.3", tip=m0123_technical)
    operational_paths = {
        "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/js/ritual-panel.mjs",
        "alpha-050-rules-rc/sw.js",
        "player-050-rules-rc/index.html", "player-050-rules-rc/campaign.mjs",
        "player-050-rules-rc/combat-indicator.mjs", "player-050-rules-rc/invite-dialog.mjs",
        "player-050-rules-rc/mail-dialog.mjs", "player-050-rules-rc/ritual-notices.mjs",
        "player-050-rules-rc/sw.js", "ci/integrity.py", "ci/evidence_integrity.py",
        "ci/m0123/test_operational.py", "ci/m0123/test_player_upgrade.py",
        "ci/rules/test_assisted_ritual_ui.py", "ci/rules/test_npc_ui.py",
        "ci/rules/test_player_ritual_feedback.py",
    }
    r1_qualified = "5dc9eda327a4d60eb304f2bea869a5aa04379ed5"
    r2_c1_ci_candidate = "82ea6d380e175b08d4ba907c257dd96e80840f00"
    git("merge-base", "--is-ancestor", m0123_delivery, r1_qualified)
    git("merge-base", "--is-ancestor", r1_qualified, r2_c1_ci_candidate)
    git("merge-base", "--is-ancestor", r2_c1_ci_candidate, "HEAD")
    verify_technical_delta(m0123_delivery, operational_paths, set(), mission="M012.3-R1", tip=r1_qualified)
    # The candidate commit binds the exact B2/B3 and Block 1.2 blobs and modes.
    # Block 1.2 changed only the Integrity control from that commit.
    block1 = "4bcc0eafca3ec78d6ac54583b30ee03c1c4f0fe7"
    git("merge-base", "--is-ancestor", r2_c1_ci_candidate, block1)
    git("merge-base", "--is-ancestor", block1, "HEAD")
    verify_technical_delta(r2_c1_ci_candidate, {"ci/integrity.py"}, set(), mission="M012.3-R2-C1", tip=block1)
    block2_paths = {
        "ci/integrity.py",
        "alpha-050-rules-rc/js/ritual-panel.mjs",
        "alpha-050-rules-rc/sw.js",
        "player-050-rules-rc/index.html",
        "player-050-rules-rc/ritual-notices.mjs",
        "player-050-rules-rc/campaign.mjs",
        "player-050-rules-rc/sw.js",
        "ci/rules/test_assisted_ritual_ui.py",
        "ci/m0123/test_personal_v3.py",
    }
    block2 = "762af10496f83c12b12794befeaf4f790d85973d"
    git("merge-base", "--is-ancestor", block1, block2)
    git("merge-base", "--is-ancestor", block2, "HEAD")
    verify_regular_modifications(block1, block2_paths, set(), mission="M012.3-R2-C1 Block 2", tip=block2)
    r2d = "57a380df03c58f513decb09087a37c53067d6859"
    git("merge-base", "--is-ancestor", block2, r2d)
    git("merge-base", "--is-ancestor", r2d, "HEAD")
    verify_regular_modifications(block2, {"ci/integrity.py", "ci/m0123/test_operational.py"},
                                 set(), mission="M012.3-R2-D", tip=r2d)
    m0124_new = {"alpha-050-rules-rc/js/backup-manifest.mjs", "tools/Invoke-PoReleasePlan.ps1"}
    m0124_modified = {
        "ci/integrity.py", "ci/m0123/test_player_upgrade.py", "ci/rules/test_npc_ui.py",
        "alpha-050-rules-rc/sw.js",
        "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/js/calendar-panel.js",
        "alpha-050-rules-rc/js/npc-panel.mjs", "alpha-050-rules-rc/js/world-panel.mjs",
        "alpha-050-rules-rc/js/world-store.mjs",
    }
    m0124 = "e31067533e6e7868df19c1ddc7c2ee4e4eda4884"
    require(git("rev-parse", f"{m0124}^{{tree}}").decode().strip()
            == "d4e657ab13be49ed768dcd6e238f112ca4a21b48", "M012.4 accepted tree differs")
    git("merge-base", "--is-ancestor", r2d, m0124)
    git("merge-base", "--is-ancestor", m0124, "HEAD")
    verify_technical_delta(r2d, m0124_new | m0124_modified, set(), mission="M012.4", tip=m0124)
    for status, permitted in (("A", m0124_new), ("M", m0124_modified)):
        actual = set(git("diff", "--name-only", "--no-renames", f"--diff-filter={status}", "-z", r2d, m0124)
                     .decode().split("\0")[:-1])
        require(actual <= permitted, f"Unexpected M012.4 file operation: {status}")
    m0125_new = {"ci/pages-payload.json", "ci/package_rc.py",
                 ".github/workflows/nightmares-pages-package.yml", "tools/Get-PoReleaseArtifact.ps1"}
    m0125_modified = {
        "ci/integrity.py", "ci/m0123/test_player_upgrade.py", "ci/rules/test_npc_ui.py",
        *(f"{role}/{name}" for role in ("alpha-050-rules-rc", "player-050-rules-rc")
          for name in ("index.html", "manifest.webmanifest", "sw.js")),
    }
    m0125 = "05df56373edddfafcfab6180059f71ff9fff182f"
    require(git("rev-parse", f"{m0125}^{{tree}}").decode().strip()
            == "bc739c4497f748d40706fa4d55ee93c60313a53b", "M012.5 accepted tree differs")
    git("merge-base", "--is-ancestor", m0124, m0125)
    git("merge-base", "--is-ancestor", m0125, "HEAD")
    verify_technical_delta(m0124, m0125_new | m0125_modified, set(), mission="M012.5", tip=m0125)
    for status, permitted in (("A", m0125_new), ("M", m0125_modified)):
        actual = set(git("diff", "--name-only", "--no-renames", f"--diff-filter={status}", "-z", m0124, m0125)
                     .decode().split("\0")[:-1])
        require(actual <= permitted, f"Unexpected M012.5 file operation: {status}")
    phase_a_new = {"ci/phase_a_profile.py", "ci/test_phase_a_package.py"}
    phase_a_modified = {"ci/package_rc.py", "ci/pages-payload.json", "ci/integrity.py",
                        ".github/workflows/nightmares-ci.yml"}
    phase_a = "7336afc68e43ac2113d706d8f1d9dd3d29826233"
    require(git("rev-parse", f"{phase_a}^{{tree}}").decode().strip()
            == "ce3e5daceaf2d90592f703baa56e369a2ee16e10", "Phase A accepted baseline tree differs")
    git("merge-base", "--is-ancestor", m0125, phase_a)
    git("merge-base", "--is-ancestor", phase_a, "HEAD")
    verify_technical_delta(m0125, phase_a_new | phase_a_modified, set(),
                           mission="Final Qualification Phase A", tip=phase_a)
    for status, permitted in (("A", phase_a_new), ("M", phase_a_modified)):
        actual = set(git("diff", "--name-only", "--no-renames", f"--diff-filter={status}", "-z", m0125, phase_a)
                     .decode().split("\0")[:-1])
        require(actual <= permitted, f"Unexpected Phase A file operation: {status}")
    fix01_modified = {"alpha-050-rules-rc/js/npc-panel.mjs", "alpha-050-rules-rc/sw.js",
                      "ci/rules/test_npc_ui.py", "ci/integrity.py"}
    fix01 = "ebdec44843ac2d7a061eebe65cce337295ca8ac6"
    fix01_tree = "15969706f40d597b70d6314991f5ffd051706ab4"
    git("merge-base", "--is-ancestor", phase_a, fix01)
    verify_regular_modifications(phase_a, fix01_modified, set(),
                                 mission="Final Qualification A FIX-01", tip=fix01)
    candidate_modified = {
        "alpha-050-rules-rc/index.html", "alpha-050-rules-rc/sw.js",
        "player-050-rules-rc/index.html", "player-050-rules-rc/sw.js",
        "ci/package_rc.py", "ci/test_phase_a_package.py", "ci/m0123/test_player_upgrade.py",
        "ci/rules/test_npc_ui.py", "ci/integrity.py",
        ".github/workflows/nightmares-ci.yml", ".github/workflows/nightmares-pages-package.yml",
        "tools/Get-PoReleaseArtifact.ps1",
    }
    candidate = "e6817ca503c31a9f6606f2f4a3b97a8b7c2c8868"
    require(git("rev-parse", f"{candidate}^{{tree}}").decode().strip()
            == "aec38f4caf6a1c0f18751c76f1c893d03807d655", "1.9.0 accepted tree differs")
    git("merge-base", "--is-ancestor", candidate, "HEAD")
    verify_candidate_delta(fix01, fix01_tree, candidate_modified, set(), tip=candidate)
    operational_modified = {"ci/phase_a_profile.py", "ci/pages-payload.json", "ci/package_rc.py",
                            "ci/integrity.py", ".github/workflows/nightmares-ci.yml"}
    operational_new = {"ci/operational_profile.py", "ci/test_operational_package.py"}
    tablet = "4376d01296214ce493436d57f42c0347bab98413"
    require(git("rev-parse", f"{tablet}^{{tree}}").decode().strip()
            == "0e64f8fb8114daa37c77aeeda6df3106605f0a03", "1.9.5 accepted tree differs")
    git("merge-base", "--is-ancestor", candidate, tablet)
    git("merge-base", "--is-ancestor", tablet, "HEAD")
    verify_technical_delta(candidate, operational_modified | operational_new, set(),
                           mission="1.9.5 definitive synthetic fixture", tip=tablet)
    for status, permitted in (("M", operational_modified), ("A", operational_new)):
        actual = set(git("diff", "--name-only", "--no-renames", f"--diff-filter={status}", "-z", candidate, tablet)
                     .decode().split("\0")[:-1])
        require(actual == permitted, f"Unexpected 1.9.5 fixture file operation: {status}")
    stable_modified = {
        "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/index.html", "alpha-050-rules-rc/sw.js",
        "ci/rules/test_browser.py", "ci/rules/test_npc_ui.py",
        "player-050-rules-rc/index.html", "player-050-rules-rc/sw.js",
        "ci/m0123/test_player_ui.py", "ci/m0123/test_player_upgrade.py",
        "ci/integrity.py", "ci/package_rc.py", "ci/test_operational_package.py",
    }
    reconciliation_modified = {
        "alpha-050-rules-rc/index.html", "player-050-rules-rc/index.html",
        "ci/package_rc.py", "ci/operational_profile.py", "ci/test_operational_package.py",
        "ci/test_phase_a_package.py", "ci/m0123/test_player_upgrade.py", "ci/integrity.py",
        ".github/workflows/nightmares-pages-package.yml", "tools/Get-PoReleaseArtifact.ps1",
    }
    stable_modified |= reconciliation_modified
    dragon_modified = {
        "alpha-050-rules-rc/js/app.js", "alpha-050-rules-rc/js/utility-panel.mjs",
        "alpha-050-rules-rc/js/npc-domain.mjs", "alpha-050-rules-rc/sw.js", "ci/pages-payload.json",
        "ci/package_rc.py", "ci/test_operational_package.py", "ci/test_phase_a_package.py",
        "ci/integrity.py", "ci/rules/test-utility.mjs", "ci/rules/test-npcs.mjs",
        "ci/rules/test_utility_ui.py", "ci/rules/test_npc_ui.py", "ci/suites.json",
        "ci/m0123/test_player_upgrade.py",
    }
    stable_modified |= dragon_modified
    ritual_ui_modified = {
        "player-050-rules-rc/index.html", "ci/rules/test_assisted_ritual_ui.py",
        "ci/integrity.py", "ci/package_rc.py",
    }
    r053 = "7ece4fd229901815fec384a8a2de43a1b9ef27f2"
    require(git("rev-parse", f"{r053}^{{tree}}").decode().strip() == "1e846ddc36766aaf05f5bc99000cf3c9075b6fa7",
            "2.0.0 Stable R05.3 qualified tree differs")
    git("merge-base", "--is-ancestor", r053, "HEAD")
    r06 = "9803f4555fba32c9e085c8b7e6fb169428863274"
    require(git("rev-parse", f"{r06}^{{tree}}").decode().strip() == "6af484166be015b82d7a4bcefdb898eefd6357d2",
            "2.0.0 Stable R06 qualified tree differs")
    git("merge-base", "--is-ancestor", r06, "HEAD")
    verify_regular_modifications(r053, ritual_ui_modified, set(), mission="2.0.0 Stable R06-A.3", tip=r06)
    ritual_ui_delta = set(git("diff", "--name-only", "--no-renames", "-z", r053, r06).decode().split("\0")[:-1])
    require(ritual_ui_delta == ritual_ui_modified, "R06-A.3 requires the exact approved delta")
    login_modified = {
        "player-050-rules-rc/index.html", "player-050-rules-rc/campaign.mjs", "player-050-rules-rc/sw.js",
        "ci/m0123/test_player_ui.py", "ci/m0123/test_player_upgrade.py",
        "ci/integrity.py", "ci/package_rc.py", "ci/test_operational_package.py",
    }
    verify_regular_modifications(r06, login_modified, untracked, mission="2.0.0 Stable R07-A.1", tip=stable_tip)
    stable_revisions = (r06, stable_tip) if ui_cycle else (r06,)
    login_delta = set(git("diff", "--name-only", "--no-renames", "-z", *stable_revisions).decode().split("\0")[:-1])
    require(login_delta == login_modified, "R07-A.1 requires the exact approved delta")
    stable_modified |= ritual_ui_modified | login_modified
    stable_new = {"alpha-050-rules-rc/js/dragon-data.mjs", "alpha-050-rules-rc/js/dragon-generator.mjs"}
    verify_technical_delta(tablet, stable_modified | stable_new, untracked,
                           mission="2.0.0 Stable R02 + R02.1 + R03 + R06-A.3 + R07-A.1", tip=stable_tip)
    tablet_revisions = (tablet, stable_tip) if ui_cycle else (tablet,)
    for status, permitted in (("M", stable_modified), ("A", stable_new)):
        actual = set(git("diff", "--name-only", "--no-renames", f"--diff-filter={status}", "-z", *tablet_revisions)
                     .decode().split("\0")[:-1])
        require(actual == permitted, f"2.0.0 Stable R07-A.1 requires the exact approved {status} delta")
    qualified_later_paths = {
        "alpha-020-b06d2-rc/js/cloud-store.js",
        "alpha-050-rules-rc/js/candidate-cloud.js",
        "alpha-050-rules-rc/js/private-session.mjs",
        "player-050-rules-rc/deployment.mjs",
        "ci/m0123/test_personal_v3.py",
        "ci/m0123/test_player_ui.py",
        "ci/rules/test-rituals.mjs",
    }
    design_delta = set(git("diff", "--name-only", design_baseline).decode().splitlines()) | untracked
    require(design_delta <= (master_scope | historical_integrity | player_ux | operational_paths
                             | qualified_later_paths | block2_paths | m0124_modified | m0124_new
                             | m0125_modified | m0125_new | phase_a_new | phase_a_modified | fix01_modified | candidate_modified
                             | operational_modified | operational_new | stable_modified | stable_new | ui_paths | attested_paths),
            "File outside the qualified application, M012.3-R1 or attested evidence scope modified")
    private_assets = {"rules-data.mjs", "defects-data.mjs", "prices-data.mjs", "FONTI-REGOLE.md"}
    for path in (ROOT / 'alpha-050-rules-rc').rglob('*'):
        require(path.name not in private_assets, f"Static P0 content remains: {path.name}")
    added = set(git("diff", "--name-only", "--diff-filter=A", base).decode().splitlines())
    added.update(untracked)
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
    reviewed = (added | changed | release_delta | utility_delta | npc_delta | delta_070 |
                ritual_delta | remediation_delta | persistence_delta | assisted_delta | design_files | design_delta)
    for filename in sorted(reviewed - attested_paths):
        path = PurePosixPath(filename)
        require(not set(path.parts) & {"node_modules", "__pycache__", ".cache", ".firebase"}, f"Unexpected build output: {filename}")
        require(path.suffix not in {".zip", ".log", ".tap", ".jar", ".bak"}, f"Unexpected artifact: {filename}")
        if filename in icons:
            require(hash_bytes((ROOT / filename).read_bytes()) == icons[filename], "Stable PWA icon changed")
            continue
        scan_text((ROOT / filename).read_bytes(), filename, identities)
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
    mandatory = workflow()
    packaging_workflow()
    identities = tuple(source_identity_mapping())
    dossiers = [verify_dossier(pin, identities) for pin in DOSSIERS]
    reviewed = review_new_files(dossiers, identities)
    require(not git("status", "--porcelain=v1", "--untracked-files=all"), "Integrity worktree is dirty")
    return {"required_jobs": mandatory, "reviewed_new_files": reviewed, "loopback_fixtures": True,
            "attested_dossiers": [{key: value for key, value in dossier.items() if key != "paths"}
                                  for dossier in dossiers]}
