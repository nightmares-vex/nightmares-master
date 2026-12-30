"""Build two temporary fixture-only payloads from the accepted runtime Git objects."""
import json
import re
from pathlib import PurePosixPath
import sys
from tempfile import TemporaryDirectory

from source import PARENT, PLAYER, ROOT, RUNTIME, RUNTIME_TREE, blob, require, rev, sha, tree_entries

sys.path.extend((str(ROOT / "ci"), str(ROOT / "ci/rules")))
import operational_profile as operational
import phase_a_profile as phase
from evidence_integrity import scan_text
from package_rc210 import ADDITIONS, ROLES
from test_operational_package import prepare_inputs

CLOCK_OFF = b"export const RELEASE_CAMPAIGN_TIME = false;"
CLOCK_ON = b"export const RELEASE_CAMPAIGN_TIME = true;"
PLAYER_SHA = "9f2d7de89d23be1871a56303b3937fa1165521de72a3dca2b682aaa81a7526cb"
PLAYER_BLOB = "4c25866d53e6d4292a885435e7024b9962100c05"


def safe_path(name):
    path = PurePosixPath(name)
    return bool(path.parts) and not path.is_absolute() and ".." not in path.parts and "\\" not in name


def payload_inventory(repo, ref):
    require(ref == RUNTIME and rev(repo, ref + "^{tree}") == RUNTIME_TREE,
            "Payload must use the exact accepted runtime commit and tree")
    baseline = tree_entries(repo, PARENT)
    runtime = tree_entries(repo, ref)
    policy_name = "ci/pages-payload.json"
    require(runtime.get(policy_name) == baseline.get(policy_name), "Payload policy differs")
    policy = json.loads(blob(repo, runtime[policy_name][2]))
    paths = sorted(policy["files"] + list(ADDITIONS))
    require(len(paths) == len(set(paths)) == 87 and all(safe_path(path) for path in paths),
            "Payload inventory differs")
    require(set(path for path in paths if baseline.get(path) != runtime.get(path)) == {PLAYER},
            "Unexpected accepted-runtime payload delta")
    result = {}
    for path in paths:
        mode, kind, oid = runtime.get(path, (None, None, None))
        require((mode, kind) == ("100644", "blob"), "Payload entry mode differs")
        result[path] = (mode, oid)
    require(result[PLAYER][1] == PLAYER_BLOB, "Accepted Player blob differs")
    return result


def verify_player_csp(data):
    text = data.decode("utf-8-sig")
    digest = phase.script_hash(text)
    require(text.count(digest) == 1, "Player inline CSP digest differs")
    return digest


def verify_payload(files, definition):
    deployment = files[phase.DEPLOYMENT]
    require(deployment.count(CLOCK_OFF) == 1 and CLOCK_ON not in deployment, "Clock must be OFF")
    require(sum(len(data) for name, data in files.items() if name.endswith(".webp")) == 715898
            and sum(name.endswith(".webp") for name in files) == 4, "WebP inventory differs")
    require(operational.STORAGE_PREFIX.encode() in files[PLAYER], "Fixture storage prefix differs")
    require(definition.origin.encode() in files[PLAYER], "Fixture Player origin differs")
    for role, cache_role in zip(ROLES, ("master", "player"), strict=True):
        manifest = json.loads(files[role + "/manifest.webmanifest"])
        require((manifest["id"], manifest["scope"], manifest["start_url"]) == ("./", "./", "./index.html"),
                "PWA identity differs")
        require(all(role + "/" + row["src"] in files for row in manifest["icons"]), "PWA icons differ")
        require(files[role + "/sw.js"].count(f"210-definitive-off-{cache_role}".encode()) == 1,
                "Projected worker cache identity differs")
    return verify_player_csp(files[PLAYER])


def snapshot(repo, ref, directory):
    inventory = payload_inventory(repo, ref)
    source_player = blob(repo, inventory[PLAYER][1])
    require(sha(source_player) == PLAYER_SHA, "Accepted Player bytes differ")
    source_csp = verify_player_csp(source_player)
    fixture, (input_path, expected_input) = prepare_inputs(directory)[operational.PROFILE]
    definition = operational.load_input(operational.PROFILE, input_path, expected_input, repo)
    require(definition.fixture_only and definition.origin.endswith(".invalid")
            and definition.master_fingerprint == fixture["masterUidSha256"],
            "Only the historical fixed, transport-disabled synthetic profile is permitted")
    projected = phase.STAGE_FILES
    require(len(projected) == 11 and projected <= inventory.keys(), "Historical projection paths differ")
    fixture_manifest = json.loads(blob(repo, tree_entries(repo, ref)["ci/firebase/fixture-manifest.json"][2]))
    identities = fixture_manifest["identities"]
    files = {}
    for path, (_, oid) in inventory.items():
        # The source config blob is represented by its Git metadata; never materialize its bytes.
        data = b"" if path == phase.CONFIG else blob(repo, oid)
        if path in projected:
            if path.endswith("/sw.js"):
                role = "master" if path.startswith(ROLES[0] + "/") else "player"
                old = f"210-rc1-q01-final-ui-{role}".encode()
                require(data.count(old) == 1, "Source worker cache identity differs")
                data = data.replace(old, f"210-definitive-off-{role}".encode())
            else:
                data = operational.project(path, data, identities, definition)
        if PurePosixPath(path).suffix not in {".png", ".webp"}:
            scanned = operational.scan_input_binding(path, data, definition)
            scan_text(scanned, path, ())
            if path == phase.BINDINGS:
                reserved = re.findall(rb"const DEMO_UID\s*=\s*'([^']+)'", scanned)
                require(reserved == [identities["reserved_player"].encode("ascii")],
                        "Projected reserved binding is not the pinned synthetic identity")
            operational.check_isolation(path, data, definition)
        files[path] = data
    projected_csp = verify_payload(files, definition)

    rows = []
    for path, data in files.items():
        output = directory / "fixture-payload" / path
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(data)
        stored = output.read_bytes()
        require(stored == data, "Materialized bytes differ")
        mode, oid = inventory[path]
        rows.append({"path": path, "source_blob": oid, "mode": mode, "bytes": len(stored),
                     "sha256": sha(stored), "projection": path in projected})
    return {"runtime": ref, "runtime_tree": RUNTIME_TREE, "profile": "transport-disabled fixture",
            "release_eligible": False, "clock_enabled": False, "paths": len(rows),
            "projections": len(projected), "source_player_sha256": PLAYER_SHA,
            "source_csp": source_csp, "projected_csp": projected_csp, "files": rows}


def verify_synthetic(repo, ref, workspace):
    require(workspace.resolve().is_dir() and not workspace.resolve().is_relative_to(repo.resolve()),
            "Use a workspace outside the repository")
    with TemporaryDirectory(prefix="r5201-first-", dir=workspace) as first, \
            TemporaryDirectory(prefix="r5201-second-", dir=workspace) as second:
        manifest = snapshot(repo, ref, workspace / first)
        other = snapshot(repo, ref, workspace / second)
        require(manifest == other, "Independent synthetic builds differ")
    encoded = json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return {**manifest, "deterministic": True, "inventory_sha256": sha(encoded)}
