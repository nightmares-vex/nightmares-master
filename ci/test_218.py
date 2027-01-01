"""Focused tests for the pinned 2.1.8 candidate and package."""
from copy import deepcopy
from zipfile import ZipFile, ZipInfo

from common import NETWORK_GUARD, ROOT, binary, capture, hash_bytes, require, write_json
from qualify_218 import BASELINE, DELTA, PARENT, git, read_blob, tree_entries, verify_identity
import package_218 as packager

SUPPLEMENTS = (
    "r5201-wp1.test.mjs", "r5201-wp2.test.mjs", "arcadia-wp2.test.mjs",
    "r5201-wp3.test.mjs", "arcadia-wp3-review.test.mjs", "r5201-wp4.test.mjs",
    "r5301-wp1-assisted-backup.test.mjs",
)


def rejected(function, message):
    try:
        function()
    except (RuntimeError, ValueError) as error:
        require(str(error) == message, str(error))
        return message
    raise RuntimeError(f"Unexpected acceptance: {message}")


def tamper(original, altered, name):
    with ZipFile(original) as before, ZipFile(altered, "x") as after:
        for item in before.infolist():
            raw = before.read(item)
            after.writestr(item, raw + b"!" if item.filename == name else raw)


def qualify_package(source, entries, out, reports):
    attempted = []
    current = tree_entries(source["commit"])
    attempted.append(rejected(lambda: verify_identity(source, BASELINE["commit"], source["tree"], DELTA, current),
                              "Candidate must have the exact R02 parent"))
    attempted.append(rejected(lambda: verify_identity(source, PARENT, BASELINE["tree"], DELTA, current),
                              "Candidate Git tree differs"))
    attempted.append(rejected(lambda: verify_identity(source, PARENT, source["tree"], {**DELTA, "extra.js": "A"}, current),
                              "Unexpected R03 technical delta"))
    attempted.append(rejected(lambda: packager.payload(source, entries, "definitive", read_blob),
                              "Only pinned transport-disabled profiles are authorized"))
    paths = list(entries)
    for changed in (paths[:-1], [*paths, "extra.js"]):
        attempted.append(rejected(lambda: packager.regular_inventory(changed, current), "Unexpected release asset count"))
    missing = {path: meta for path, meta in current.items() if path != paths[0]}
    attempted.append(rejected(lambda: packager.regular_inventory(paths, missing),
                              "Release asset is missing or not a regular Git blob"))
    profiles = []
    for profile in packager.PROFILES:
        first, second = out / profile, out / f"{profile}-repeat"
        report = packager.build(first, source, entries, profile, read_blob)
        require(packager.build(second, source, entries, profile, read_blob) == report, "Deterministic build metadata differs")
        for filename in (packager.PACKAGE, packager.MANIFEST):
            require((first / filename).read_bytes() == (second / filename).read_bytes(), "Deterministic build bytes differ")
        _, manifest = packager.payload(source, entries, profile, read_blob)
        changed = deepcopy(manifest)
        changed["files"][0]["path"] = "extra.js"
        attempted.append(rejected(lambda: packager.check_package(first / packager.PACKAGE, changed, entries),
                                  "Package inventory differs"))
        altered = out / f"{profile}-corrupt.zip"
        tamper(first / packager.PACKAGE, altered, manifest["files"][0]["path"])
        attempted.append(rejected(lambda: packager.check_package(altered, manifest, entries),
                                  "Asset length or digest differs"))
        profiles.append(report)
    write_json(reports / "packaging.json", {**source, "status": "PASS", "deterministic": True,
                                           "profiles": profiles, "negative_cases": attempted})


def supplements(out, reports):
    from run import tap
    from r5201.source import PARENT as CDP_BASE, PLAYER, CSV

    player = out / "cdp-player.html"
    player.write_bytes(read_blob(CDP_BASE, PLAYER))
    require(git("hash-object", "--no-filters", "--", str(player)).decode().strip()
            == "108733147b1d35e7c9a028aa766ee59be9bae5b1", "Accepted CdP runtime blob differs")
    from common import clean_env
    env = dict(clean_env(), WP1_PROGRESSION_CSV=str(ROOT / CSV), WP4_PIN_PLAYER=str(player))
    tests = [ROOT / "tests" / name for name in SUPPLEMENTS]
    require(all(path.is_file() and path.resolve() == path for path in tests), "Supplement selector missing")
    node = binary("node")
    log = out / "supplements.tap"
    capture([node, "--import", NETWORK_GUARD.as_uri(), "--test", "--test-reporter=tap", "--", *tests], log, env=env)
    write_json(reports / "supplements.json", {"status": "PASS", "tested": tap(log, 54),
                                              "selectors": SUPPLEMENTS, "log_sha256": hash_bytes(log.read_bytes())})


def browser_supplements(source, out, reports):
    from browser_218 import qualify
    results = qualify(source, out)
    write_json(reports / "browser-supplements.json", {**source, "status": "PASS", "scenarios": results})
