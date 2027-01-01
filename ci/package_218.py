"""Reproducible, transport-disabled Nightmares 2.1.8 qualification packages."""
from hashlib import sha256
import json
from pathlib import PurePosixPath
import re
import sys
from zipfile import ZipFile, ZipInfo

from common import CI, require

sys.path.insert(0, str(CI / "rules"))
import phase_a_profile as phase
from evidence_integrity import checked_paths, scan_text
from package_rc210 import ADDITIONS, ROLES

RELEASE = "2.1.8 Stable"
INVENTORY = "ci/release-218-inventory.json"
PROD_MANIFEST = "963bc38b4968e5e7cc0d85def11fb58adb88a1e36714cb0408e1d2139a92caf5"
PROFILES = {
    "staging-fixture": ("staging", "twotn-player-m0051-staging:"),
    "definitive-fixture": ("definitive", "twotn-player-definitive:"),
}
PREFIX = "nightmares-master/"
MANIFEST = "PAYLOAD-MANIFEST.json"
PACKAGE = "NIGHTMARES-2.1.8-STABLE-FIXTURE.zip"


def digest(data):
    return sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, sort_keys=True, indent=2, ensure_ascii=True) + "\n").encode("ascii")


def regular_inventory(paths, entries):
    checked_paths(paths)
    require(len(paths) == 87, "Unexpected release asset count")
    require(all(entries.get(path, ())[:2] == ("100644", "blob") for path in paths),
            "Release asset is missing or not a regular Git blob")


def source_inventory(source, baseline, tree_entries, read_blob):
    pins = json.loads(read_blob(source["commit"], INVENTORY))
    require(set(pins) == {"prod_commit", "prod_tree", "prod_manifest_sha256", "assets"}
            and pins["prod_commit"] == baseline["commit"] and pins["prod_tree"] == baseline["tree"]
            and pins["prod_manifest_sha256"] == PROD_MANIFEST, "Wrong 2.1.7 PROD inventory reference")
    old_entries, entries = tree_entries(baseline["commit"]), tree_entries(source["commit"])
    paths = pins["assets"]
    require(type(paths) is list and paths == sorted(paths), "Unsorted or invalid release inventory")
    regular_inventory(paths, old_entries)
    regular_inventory(paths, entries)
    policy_path = "ci/pages-payload.json"
    require(entries[policy_path] == old_entries[policy_path], "Historical asset policy changed")
    historical = json.loads(read_blob(source["commit"], policy_path))["files"]
    require(paths == sorted([*historical, *ADDITIONS]), "Inventory differs from pinned historical asset policy")
    require({path for path in paths if old_entries[path] != entries[path]}
            == {phase.PLAYER_HTML, phase.PLAYER_CLOUD, "player-050-rules-rc/ritual-notices.mjs"},
            "Release asset delta differs from accepted WP3 and R02")
    return {path: entries[path][2] for path in paths}


def csp(text):
    token = phase.script_hash(text)
    require(text.count(token) == 1, "Player inline CSP digest differs")
    return token


def versioned(path, data, environment, release=RELEASE):
    if path in {phase.MASTER_HTML, phase.PLAYER_HTML}:
        text = data.decode("utf-8-sig")
        previous = "2.1.0 RC1"
        require(text.count(previous) == (1 if path == phase.PLAYER_HTML else 2), "Missing exact version marker")
        if path == phase.PLAYER_HTML:
            old_hash = csp(text)
        text = text.replace(previous, release)
        if path == phase.PLAYER_HTML:
            text = text.replace(old_hash, phase.script_hash(text))
            csp(text)
        return text.encode("utf-8")
    if path.endswith("/sw.js"):
        role = "master" if path.startswith(ROLES[0] + "/") else "player"
        text = phase.once(data.decode("utf-8-sig"),
                          r"(const (?:CACHE=PREFIX|version=prefix)\+')210-rc1-[^']+'",
                          lambda match: match[1] + f"{release[:5].replace('.', '')}-stable-{environment}-{role}'")
        return text.encode("utf-8")
    return data


def payload(source, entries, profile, read_blob):
    require(profile in PROFILES, "Only pinned transport-disabled profiles are authorized")
    environment, namespace = PROFILES[profile]
    origin = f"https://nightmares-218-{environment}.invalid"
    coordinates = {
        "projectId": f"demo-nightmares-218-{environment}",
        "authDomain": f"auth-{environment}.invalid",
        "databaseURL": f"https://db-{environment}.invalid",
    }
    identities = json.loads(read_blob(source["commit"], "ci/firebase/fixture-manifest.json"))["identities"]
    files = {}
    rows = []
    for path, oid in entries.items():
        # The original Firebase config is identified by its blob ID and never read.
        original = None if path == phase.CONFIG else read_blob(source["commit"], path)
        data = original
        if path in phase.STAGE_FILES:
            data = phase.project_hosting(path, original or b"", identities, origin, coordinates, False,
                                         name=environment, storage_prefix=namespace,
                                         personal_environment=environment)
        if path == phase.CONFIG:
            data += b"export function readStageConfig(){throw Error('FIXTURE_TRANSPORT_DISABLED')}\n"
        data = versioned(path, data, environment)
        if PurePosixPath(path).suffix not in {".png", ".webp"}:
            scan_text(data, path, ())
        if path in phase.STAGE_FILES:
            phase.check_staging_isolation(path, data)
        if path not in phase.STAGE_FILES and not path.endswith("/sw.js"):
            require(data == original, "Unexpected release projection")
        files[path] = data
        rows.append({"path": PREFIX + path, "source_blob": oid,
                     "source_sha256": digest(original) if original is not None else None,
                     "bytes": len(data), "sha256": digest(data)})

    player = files[phase.PLAYER_HTML].decode("utf-8")
    require(namespace in player and origin in player
            and not any(other in player for other in (item[1] for item in PROFILES.values()) if other != namespace),
            "Player namespace or origin crosses profiles")
    require(all(b"connect-src 'self';" in files[path] for path in (phase.MASTER_HTML, phase.PLAYER_HTML)),
            "Fixture CSP permits transport")
    require(b"export const RELEASE_CAMPAIGN_TIME = false;" in files[phase.DEPLOYMENT],
            "Unexpected change to clock activation")
    for role in ROLES:
        manifest = json.loads(files[role + "/manifest.webmanifest"])
        require((manifest["id"], manifest["scope"], manifest["start_url"]) == ("./", "./", "./index.html"),
                "PWA identity differs")
        require(all(role + "/" + icon["src"] in files for icon in manifest["icons"]), "PWA icon missing")
        worker = files[role + "/sw.js"].decode("utf-8")
        array = re.search(r"const (?:ASSETS=\[|assets=new Set\(\[)([^]]+)\]", worker)
        require(array is not None, f"Worker asset list missing: {role}")
        assets = re.findall(r"'([^']+)'", array[1])
        require(assets and all(role + "/" + asset.removeprefix("./") in files for asset in assets),
                f"Worker asset missing: {role}")
    return files, {**source, "version": RELEASE, "profile": profile, "origin": origin, "namespace": namespace,
                   "transport": "disabled", "release_eligible": False, "prod_manifest_sha256": PROD_MANIFEST,
                   "files": rows}


def check_package(archive_path, manifest, entries):
    names = [row["path"] for row in manifest["files"]]
    require(names == [PREFIX + path for path in entries] and len(names) == len(set(names)),
            "Package inventory differs")
    with ZipFile(archive_path) as archive:
        require(archive.namelist() == [*names, MANIFEST], "Archive inventory differs")
        require(archive.read(MANIFEST) == encoded(manifest), "Embedded manifest differs")
        for row in manifest["files"]:
            raw = archive.read(row["path"])
            require((len(raw), digest(raw)) == (row["bytes"], row["sha256"]), "Asset length or digest differs")


def build(out, source, entries, profile, read_blob):
    files, manifest = payload(source, entries, profile, read_blob)
    out.mkdir()
    manifest_path = out / MANIFEST
    zipped = out / PACKAGE
    manifest_path.write_bytes(encoded(manifest))
    with ZipFile(zipped, "x") as archive:
        for name, data in [*((PREFIX + path, data) for path, data in files.items()),
                           (MANIFEST, manifest_path.read_bytes())]:
            member = ZipInfo(name, (2027, 1, 1, 0, 0, 0))
            member.create_system = 3
            member.external_attr = 0o100644 << 16
            archive.writestr(member, data)
    check_package(zipped, manifest, entries)
    return {"profile": profile, "release_eligible": False, "assets": len(files),
            "manifest_sha256": digest(manifest_path.read_bytes()), "package_sha256": digest(zipped.read_bytes())}
