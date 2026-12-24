"""Offline-only verification of two 2.0.1 Stable definitive builds for the PO."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import tarfile
from zipfile import ZIP_STORED, ZipFile

from common import ROOT, require
import package_rc as packager
import operational_profile as operational
from phase_a_profile import PREFIX


MANIFEST = "PAYLOAD-MANIFEST.json"
CONFIG = "firebase-hosting-config.json"
SUMS = "PAYLOAD-SHA256SUMS.txt"
PRODUCTS = {MANIFEST, CONFIG, packager.STABLE_201_ARCHIVE, "artifact.tar"}


def digest(raw):
    return sha256(raw).hexdigest()


def check_external(path):
    require(path.is_absolute() and not str(path).startswith("\\\\"), "Local absolute path required")
    require(path.resolve() == path and not path.is_relative_to(ROOT.resolve()), "Redirected or checkout path refused")
    for item in (path, *path.parents):
        require(not item.is_symlink() and not item.is_junction(), "Redirected path refused")
        require(not (item / ".git").exists(), "Inputs and output must be outside any Git checkout")


def check_archives(directory, files, manifest):
    zip_name = packager.STABLE_201_ARCHIVE
    names = {zip_name, "artifact.tar"}
    require(set(manifest["archives"]) == names, "Archive inventory differs")
    for name in names:
        data = (directory / name).read_bytes()
        require(manifest["archives"][name] == {"bytes": len(data), "sha256": digest(data)}, "Archive metadata differs")
    with ZipFile(directory / zip_name) as archive:
        require(archive.namelist() == list(files) and not archive.comment and archive.testzip() is None,
                "ZIP inventory or checksum differs")
        for entry in archive.infolist():
            require(entry.create_system == 3 and entry.external_attr == 0o100644 << 16
                    and entry.compress_type == ZIP_STORED and entry.date_time == (1980, 1, 1, 0, 0, 0)
                    and not entry.is_dir() and entry.file_size == len(files[entry.filename]),
                    "Noncanonical ZIP entry")
            require(archive.read(entry) == files[entry.filename], "ZIP content differs")
    with tarfile.open(directory / "artifact.tar", "r:") as archive:
        require(archive.getnames() == list(files), "TAR inventory differs")
        for entry in archive:
            require(entry.isreg() and entry.mode == 0o644 and entry.uid == entry.gid == entry.mtime == 0
                    and entry.size == len(files[entry.name]), "Noncanonical TAR entry")
            require(archive.extractfile(entry).read() == files[entry.name], "TAR content differs")


def check_directory(directory, files, rows, metadata, site):
    require({item.name for item in directory.iterdir()} == PRODUCTS | {SUMS, "payload"},
            "Delivery contains missing or unexpected entries")
    for item in directory.rglob("*"):
        require(not item.is_symlink() and not item.is_junction() and (item.is_file() or item.is_dir()),
                "Redirected or irregular delivery entry")
    require(all((directory / name).is_file() for name in PRODUCTS | {SUMS})
            and (directory / "payload").is_dir(), "Unexpected delivery entry type")
    config = (directory / CONFIG).read_bytes()
    expected_config = {"hosting": {"site": site, "public": "payload", "ignore": [],
                                   "redirects": [], "rewrites": []}}
    require(config == packager.json_bytes(expected_config), "Hosting configuration differs")
    manifest = json.loads((directory / MANIFEST).read_bytes(), object_pairs_hook=operational.unique_fields)
    require(manifest == {**metadata, "files": rows, "archives": manifest["archives"],
                         "hosting_config": {"path": CONFIG, "sha256": digest(config)}}, "Manifest differs")
    check_archives(directory, files, manifest)
    payload = directory / "payload"
    deployed = {item.relative_to(payload).as_posix(): item for item in payload.rglob("*") if item.is_file()}
    require(set(deployed) == set(files)
            and all(deployed[path].read_bytes() == data for path, data in files.items()), "Payload bytes differ")
    hashes = {name: digest((directory / name).read_bytes()) for name in sorted(PRODUCTS)}
    expected_sums = "".join(f"{value}  {name}\n" for name, value in hashes.items()).encode("ascii")
    require((directory / SUMS).read_bytes() == expected_sums, "Delivery checksum list differs")
    return hashes


def verify(commit, tree, first, second, input_path, input_digest, expected_target):
    require(packager.is_q04_source(commit) and packager.is_stable_201_source(commit), "Stable 2.0.1 source required")
    for path in (first, second, input_path):
        check_external(path)
    require(first != second, "Use independent build directories")
    profile = operational.DEFINITIVE
    raw, track, policy, policy_hash, closure, excluded, projected, definition = packager.inventory(
        commit, tree, False, profile, input_path, input_digest)
    require((definition.site, definition.project_id, definition.origin) == expected_target,
            "Target differs from the independent PO readback")
    require(len(raw) == 74 and len(projected) == 11 and projected <= raw.keys(), "Expected inventory 74/11/63")
    files = {PREFIX + path: data for path, data in raw.items()}
    rows = []
    for path, data in raw.items():
        if path not in projected:
            require(data == packager.blob(commit, path), "Direct Git blob differs")
        rows.append({"path": PREFIX + path, "source_blob": track[path][2], "bytes": len(data),
                     "sha256": digest(data), "projection": profile if path in projected else "git-blob"})
    metadata = {
        "schema": 1, "release": packager.STABLE_201_RELEASE, "profile": profile,
        "commit": commit, "tree": tree, "allowlist_sha256": policy_hash,
        "public_root": "excluded", "release_eligible": False, "excluded_git_paths": excluded,
        "entrypoints": [PREFIX + path for path in policy["entrypoints"]],
        "runtime_closure": {role: [PREFIX + path for path in paths] for role, paths in closure.items()},
        "laboratory_path_requirements": [], "hosting_target_reference": definition.site,
        "firebase_auth_enabled": True, "fixture_only": False, "definitive_origin": definition.origin,
        "definitive_namespace": operational.NAMESPACE, "profile_input_sha256": input_digest,
        "config_sha256": operational.config_fingerprint(definition.config),
        "master_fingerprint": definition.master_fingerprint, "hosting_runtime_configuration": "/__/firebase/init.json",
    }
    hashes = check_directory(first, files, rows, metadata, definition.site)
    require(hashes == check_directory(second, files, rows, metadata, definition.site), "Independent builds differ")
    return {"status": "PASS", "release": packager.STABLE_201_RELEASE, "commit": commit, "tree": tree,
            "profile": profile, "paths": 74, "projections": 11, "direct_blobs": 63, "determinism": "PASS",
            "target_readback_matches": True, "digests": hashes, "release_eligible": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True, help="Commit from the independently approved release record")
    parser.add_argument("--tree", required=True, help="Tree from the independently approved release record")
    parser.add_argument("--artifact", type=Path, required=True)
    parser.add_argument("--second-artifact", type=Path, required=True)
    parser.add_argument("--profile-input", type=Path, required=True)
    parser.add_argument("--profile-input-sha256", required=True)
    parser.add_argument("--expected-site", required=True)
    parser.add_argument("--expected-project", required=True)
    parser.add_argument("--expected-origin", required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    check_external(args.report)
    require(not args.report.exists(), "Use a new report")
    require(not any(args.report.is_relative_to(path) for path in (args.artifact, args.second_artifact)),
            "Report must be outside both deliveries")
    report = verify(args.commit, args.tree, args.artifact, args.second_artifact, args.profile_input,
                    args.profile_input_sha256, (args.expected_site, args.expected_project, args.expected_origin))
    with args.report.open("x", encoding="utf-8") as output:
        json.dump(report, output, indent=2)
        output.write("\n")
    print("PASS | 2.0.1 Stable source, target, 74/11/63 and offline archive determinism")


if __name__ == "__main__":
    main()
