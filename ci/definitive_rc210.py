"""Offline definitive 2.1.0 packaging and paired verification."""
import argparse
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import package_rc as historical
import operational_profile as operational
import phase_a_profile as phase
from common import ROOT, FIXTURES, git, require, source_identity_mapping
from package_rc210 import ADDITIONS, ROLES
from qualify_rc210 import verify_source

PARENT = "a84a918ad1146f2b0a63a6a348efca1d0da9d503"
PARENT_TREE = "bdb9ed2c884993fe5f22b661f78343a08630b237"
BRANCH = "develop/wp-14e-q01-definitive-packaging"
WORKFLOW = ".github/workflows/nightmares-ci.yml"
TECHNICAL = {WORKFLOW: "M", "ci/qualify_rc210.py": "M",
             "ci/definitive_rc210.py": "A", "ci/test_definitive_rc210.py": "A"}
RELEASE = "2.1.0 Stable"
PREVIOUS_RELEASE = "2.1.0 RC1"
SCOPE_PREFIX = "/" + phase.PREFIX
ARTIFICIAL_INPUT = "6bc714f74028d3ef91bf82b99092744ad98d986cc1c56413d2b34351a191d7f2"
ARTIFICIAL_TARGET = ("r03-artificial-definitive", "r03-artificial-project",
                     "https://r03-artificial-definitive.web.app")
PROD_TARGET = ("nightmares-companion", "nightmares-companion", "https://nightmares-companion.web.app")
PROD_BASELINE_ZIP = "e2ac37be6067f94b212ff29ed9710d5ef2e2d3ad01e363e310a575e6707ba618"
ZIP_NAME = "NIGHTMARES-2.1.0-STABLE-DEFINITIVE-{}.zip"
OFF_FLAG = b"export const RELEASE_CAMPAIGN_TIME = false;"
ON_FLAG = b"export const RELEASE_CAMPAIGN_TIME = true;"


def digest(body):
    return sha256(body).hexdigest()


def source(name):
    return git("show", f"{PARENT}:{name}")


def expected_workflow(base):
    old = b'[ "$GITHUB_REF" = "refs/heads/develop/wp-14c-q01-final-ui" ]'
    new = old + f' || [ "$GITHUB_REF" = "refs/heads/{BRANCH}" ]'.encode()
    archive = b'            cp "$RUNNER_TEMP/nightmares-definitive-fixture/rc210-first/NIGHTMARES-2.1.0-RC1-LOCAL.zip" ci-results/\n'
    upload = archive + (
        b'            if [ -d "$RUNNER_TEMP/nightmares-definitive-fixture/definitive" ]; then\n'
        b'              cp -R "$RUNNER_TEMP/nightmares-definitive-fixture/definitive" ci-results/\n'
        b'            fi\n'
    )
    require(base.count(old) == 2 and base.count(archive) == 1, "Final UI CI routing differs")
    return base.replace(old, new).replace(archive, upload)


def verify_technical_commit(commit, tree):
    from qualify_rc210 import verify_context

    verify_context(commit, BRANCH)
    require(git("rev-parse", PARENT + "^{tree}").decode().strip() == PARENT_TREE,
            "Accepted Final UI tree differs")
    require(git("rev-list", "--parents", "-1", commit).decode().split() == [commit, PARENT],
            "Definitive packaging must directly follow accepted Final UI")
    changed = {}
    delta = git("diff", "--name-status", "--no-renames", "-z", PARENT, commit).decode().split("\0")[:-1]
    for status, path in zip(delta[::2], delta[1::2], strict=True):
        changed[path] = status
        entry = git("ls-tree", commit, "--", path).decode()
        require(entry.startswith("100644 blob "), "Unexpected technical file mode")
    require(changed == TECHNICAL, "Definitive packaging technical delta differs")
    require(git("show", f"{commit}:{WORKFLOW}") == expected_workflow(source(WORKFLOW)),
            "Definitive packaging workflow differs")
    source_rows = git("ls-tree", "-r", "-z", PARENT).split(b"\0")
    current_rows = git("ls-tree", "-r", "-z", commit).split(b"\0")
    def unchanged(rows):
        return [row for row in rows if row and row.partition(b"\t")[2].decode() not in TECHNICAL]
    require(unchanged(source_rows) == unchanged(current_rows), "Accepted blob, mode or path differs")
    return {"commit": commit, "tree": tree, "parent": PARENT, "accepted_tree": PARENT_TREE,
            "unchanged_entries": len(unchanged(source_rows)), "technical_paths": sorted(TECHNICAL)}


def checked_path(path, fresh=False):
    path = Path(path)
    require(path.is_absolute() and not path.drive.startswith("\\\\"), "Use absolute local paths")
    require(path == path.resolve() and not any((parent / ".git").exists() for parent in (path, *path.parents)),
            "Use a canonical location outside any checkout")
    if fresh:
        require(not path.exists(), "Use a fresh output directory")
    return path


def approved_profile(profile_input, profile_digest, fingerprint, artificial, baseline_zip):
    definition = operational.load_input(operational.DEFINITIVE, profile_input, profile_digest, ROOT)
    require(definition.master_fingerprint == fingerprint, "Master differs from separately approved fingerprint")
    target = (definition.site, definition.project_id, definition.origin)
    if artificial:
        require(target == ARTIFICIAL_TARGET and profile_digest == ARTIFICIAL_INPUT and baseline_zip is None,
                "Artificial production qualification target differs")
    else:
        require(target == PROD_TARGET, "Unapproved definitive Hosting target")
        require(baseline_zip is not None, "A verified 2.0.1 Stable operational archive is required")
        verify_prod_baseline(checked_path(baseline_zip), definition)
    return definition


def verify_prod_baseline(path, definition):
    # The private archive remains in PO custody. The check reads no inputs from a remote service.
    require(path.is_file() and path.stat().st_size <= 16_000_000, "Invalid 2.0.1 Stable archive")
    with path.open("rb") as stream:
        require(digest(stream.read()) == PROD_BASELINE_ZIP, "2.0.1 Stable operational archive digest differs")
        with ZipFile(stream) as archive:
            require(len(archive.infolist()) == 74 and archive.testzip() is None, "2.0.1 baseline inventory differs")
            require(archive.read(phase.PREFIX + phase.CONFIG) == operational.configuration_module(definition),
                    "Production origin, configuration or Master binding differs from 2.0.1")
            bindings = operational.project(phase.BINDINGS, source(phase.BINDINGS), FIXTURES["identities"], definition)
            require(archive.read(phase.PREFIX + phase.BINDINGS) == bindings, "2.0.1 reserved binding differs")
            for role in ROLES:
                path = phase.PREFIX + role + "/manifest.webmanifest"
                require(archive.read(path) == source(role + "/manifest.webmanifest"), "2.0.1 PWA manifest differs")
            require(operational.STORAGE_PREFIX.encode() in archive.read(phase.PREFIX + phase.PLAYER_HTML),
                    "2.0.1 Player namespace differs")


def project_identity(path, data):
    text = data.decode("utf-8-sig")
    if path == phase.MASTER_HTML:
        require(text.count(PREVIOUS_RELEASE) == 2, "Unexpected Master label")
        return text.replace(PREVIOUS_RELEASE, RELEASE).encode()
    old_hash = phase.script_hash(text)
    require(text.count(old_hash) == 1, "Player inline CSP hash differs")
    text = phase.once(text, r"const VERSION='2\.1\.0 RC1'", f"const VERSION='{RELEASE}'")
    return text.replace(old_hash, phase.script_hash(text)).encode()


def payload(definition, enabled):
    paths = sorted(json.loads(source("ci/pages-payload.json"))["files"] + list(ADDITIONS))
    require(len(paths) == len(set(paths)) == 87, "Definitive payload inventory differs")
    projected = phase.STAGE_FILES
    require(projected <= set(paths), "Definitive projection paths differ")
    files, rows, workers = {}, [], {}
    protected = (*source_identity_mapping(), definition.master_uid)
    for path in paths:
        entry = PurePosixPath(path)
        require(not entry.is_absolute() and ".." not in entry.parts and "\\" not in path, "Unsafe payload path")
        record = git("ls-tree", PARENT, "--", path).decode().rstrip("\n")
        meta, name = record.split("\t")
        mode, kind, oid = meta.split()
        require((name, mode, kind) == (path, "100644", "blob"), "Unexpected payload source entry")
        raw = git("cat-file", "blob", oid)
        data = raw
        if path in projected:
            if path.endswith("/sw.js"):
                role = "master" if path.startswith(ROLES[0] + "/") else "player"
                old = f"210-rc1-q01-final-ui-{role}".encode()
                label = f"210-definitive-{'on' if enabled else 'off'}-{role}"
                require(data.count(old) == 1, "Worker cache marker differs")
                data = data.replace(old, label.encode())
                workers[role] = label
            else:
                data = operational.project(path, raw, FIXTURES["identities"], definition)
        if path in {phase.MASTER_HTML, phase.PLAYER_HTML}:
            data = project_identity(path, data)
        if path == phase.DEPLOYMENT:
            require(data.count(OFF_FLAG) == 1 and ON_FLAG not in data, "Default OFF flag differs")
            if enabled:
                data = data.replace(OFF_FLAG, ON_FLAG)
        if entry.suffix not in {".png", ".webp"}:
            historical.scan_text(operational.scan_input_binding(path, data, definition), path, protected)
            operational.check_isolation(path, data, definition)
        require((data != raw) == (path in projected), "Direct/projection payload classification differs")
        file = phase.PREFIX + path
        files[file] = data
        rows.append({"path": file, "source_blob": oid, "projection": operational.DEFINITIVE if path in projected
                     else "git-blob", "bytes": len(data), "sha256": digest(data)})
    boards = [data for path, data in files.items() if path.endswith(".webp")]
    require(len(boards) == 4 and sum(map(len, boards)) == 715898, "Approved G01 assets differ")
    for role in ROLES:
        manifest = json.loads(files[phase.PREFIX + role + "/manifest.webmanifest"])
        require((manifest["id"], manifest["scope"], manifest["start_url"]) == ("./", "./", "./index.html"),
                "Installed PWA identity differs")
    return files, rows, workers


def delivery(definition, commit, tree, enabled, artificial):
    files, rows, workers = payload(definition, enabled)
    zipped, tar = historical.archives(files)
    variant = "ON" if enabled else "OFF"
    artifacts = {ZIP_NAME.format(variant): zipped, "artifact.tar": tar}
    config = historical.json_bytes({"hosting": {"site": definition.site, "public": "payload", "ignore": [],
                                                "redirects": [], "rewrites": []}})
    manifest = {
        "schema": 1, "release": RELEASE, "profile": operational.DEFINITIVE, "commit": commit, "tree": tree,
        "accepted_commit": PARENT, "accepted_tree": PARENT_TREE, "clock_enabled": enabled,
        "release_eligible": False, "artificial_qualification": artificial, "hosting_site": definition.site,
        "hosting_origin": definition.origin, "project": definition.project_id, "scope_prefix": SCOPE_PREFIX,
        "scopes": [SCOPE_PREFIX + role + "/" for role in ROLES], "namespace": operational.NAMESPACE,
        "storage_prefix": operational.STORAGE_PREFIX, "workers": workers,
        "input_sha256": definition.input_sha256, "master_fingerprint": definition.master_fingerprint,
        "config_sha256": operational.config_fingerprint(definition.config),
        "archives": {name: {"sha256": digest(body), "bytes": len(body)} for name, body in artifacts.items()},
        "hosting_config_sha256": digest(config), "files": rows,
    }
    artifacts.update({"firebase-hosting-config.json": config, "PAYLOAD-MANIFEST.json": historical.json_bytes(manifest)})
    artifacts["PAYLOAD-SHA256SUMS.txt"] = "".join(
        f"{digest(body)}  {name}\n" for name, body in sorted(artifacts.items())).encode("ascii")
    return {**artifacts, **{f"payload/{name}": body for name, body in files.items()}}, manifest


def run(commit, tree, profile_input, profile_digest, fingerprint, artificial, baseline_zip, out, verifying=False):
    details = verify_source(commit, tree)
    require(details.get("parent") == PARENT, "Use a qualified definitive packaging commit")
    definition = approved_profile(profile_input, profile_digest, fingerprint, artificial, baseline_zip)
    out = checked_path(out, fresh=not verifying)
    off, off_meta = delivery(definition, commit, tree, False, artificial)
    on, on_meta = delivery(definition, commit, tree, True, artificial)
    difference = {name for name in off if name.startswith("payload/") and off[name] != on[name]}
    require(difference == {"payload/" + phase.PREFIX + name for name in
                           (phase.DEPLOYMENT, *(role + "/sw.js" for role in ROLES))}, "Unexpected OFF/ON delta")
    if not verifying:
        # Write the two complete variants before exposing a delivery directory.
        require(out.parent.is_dir(), "Output parent must already exist")
        with TemporaryDirectory(prefix="nightmares-210-", dir=out.parent) as temp:
            materialized = Path(temp) / "delivery"
            for variant, contents in (("OFF", off), ("ON", on)):
                for name, body in contents.items():
                    target = materialized / variant / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(body)
            materialized.rename(out)
    require({path.name for path in out.iterdir()} == {"OFF", "ON"}, "Unexpected delivery directory")
    for variant, contents in (("OFF", off), ("ON", on)):
        base = out / variant
        entries = list(base.rglob("*"))
        require(not base.is_symlink() and all(not path.is_symlink() and not path.is_junction() for path in entries),
                "Unexpected delivery link")
        actual = {path.relative_to(base).as_posix() for path in entries if path.is_file()}
        require(actual == contents.keys(), "Unexpected delivery file set")
        for name, body in contents.items():
            path = base / name
            require(path.stat().st_size == len(body) and path.read_bytes() == body, f"Delivery bytes differ: {name}")
    return {"status": "PASS", "commit": commit, "tree": tree, "release_eligible": False,
            "artificial": artificial, "verified_variants": {"OFF": off_meta["archives"], "ON": on_meta["archives"]},
            "only_changed_payload_paths": sorted(difference)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("build", "verify"))
    parser.add_argument("--commit", required=True)
    parser.add_argument("--tree", required=True)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--approved-input-sha256", required=True)
    parser.add_argument("--expected-master-fingerprint", required=True)
    parser.add_argument("--artificial", action="store_true")
    parser.add_argument("--baseline-zip", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = run(args.commit, args.tree, args.input, args.approved_input_sha256,
                     args.expected_master_fingerprint, args.artificial, args.baseline_zip, args.out,
                     verifying=args.action == "verify")
    except (ValueError, RuntimeError, OSError) as exc:
        parser.exit(1, f"Definitive packaging rejected: {exc}\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
