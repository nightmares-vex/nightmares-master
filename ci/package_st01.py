"""Build the 2.2.0 Candidate with the qualified artificial profile only."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

import definitive_rc210 as previous
from common import git, hash_bytes, require
from qualify_st01 import RUNTIME, qualify
from test_operational_package import prepare_inputs


def build(definition, approved, enabled):
    files, rows, workers = previous.payload(definition, enabled)
    protected = (*previous.source_identity_mapping(), definition.master_uid)
    replacements = set()
    for row in rows:
        path = row["path"].removeprefix(previous.phase.PREFIX)
        if path not in RUNTIME:
            continue
        byte_source = git('show', approved['commit'] + ':' + path)
        require(hash_bytes(byte_source) == approved["files_sha256"][path], f"Source changed: {path}")
        data = byte_source
        if path.endswith("/sw.js"):
            role = "master" if path.startswith(previous.ROLES[0] + "/") else "player"
            marker = f"220-candidate-local-{role}".encode()
            label = f"220-candidate-fixture-{'on' if enabled else 'off'}-{role}"
            require(data.count(marker) == 1, "Worker marker differs")
            data = data.replace(marker, label.encode())
            workers[role] = label
        elif path in {previous.phase.MASTER_HTML, previous.phase.PLAYER_HTML}:
            require(data.count(b'2.2.0 Candidate') == (2 if path == previous.phase.MASTER_HTML else 1), 'Candidate label differs')
            data = previous.operational.project(path, data, previous.FIXTURES["identities"], definition)
            if path == previous.phase.PLAYER_HTML:
                require(data.decode().count(previous.phase.script_hash(data.decode())) == 1, 'Player CSP differs')
        elif path in previous.phase.STAGE_FILES:
            data = previous.operational.project(path, data, previous.FIXTURES["identities"], definition)
        previous.historical.scan_text(previous.operational.scan_input_binding(path, data, definition), path, protected)
        previous.operational.check_isolation(path, data, definition)
        require(files[row["path"]] != data, f"Expected candidate source to differ: {path}")
        files[row["path"]] = data
        del row["source_blob"]
        row.update(source_sha256=hash_bytes(byte_source), bytes=len(data), sha256=hash_bytes(data))
        replacements.add(path)
    require(replacements == RUNTIME, "Missing runtime paths in the payload")
    require((len(files), sum(row["projection"] != "git-blob" for row in rows)) == (87, 11),
            "Candidate inventory differs")
    zip_bytes, tar_bytes = previous.historical.archives(files)
    output = {"NIGHTMARES-2.2.0-CANDIDATE-FIXTURE.zip": zip_bytes, "artifact.tar": tar_bytes}
    manifest = {
        "release_eligible": False, "artificial_qualification": True,
        "baseline_commit": approved["base_commit"], "baseline_tree": approved["base_tree"],
        "release": "2.2.0 Candidate", "commit": approved["commit"], "tree": approved["tree"],
        "hosting_origin": definition.origin, "profile_sha256": definition.input_sha256,
        "clock_enabled": enabled, "workers": workers, "files": rows,
        "archives": {name: {"sha256": hash_bytes(data), "bytes": len(data)} for name, data in output.items()},
    }
    output["PAYLOAD-MANIFEST.json"] = previous.historical.json_bytes(manifest)
    return files, output


def package(out):
    out = previous.checked_path(out, fresh=True)
    require(out.parent.is_dir(), "Output parent must exist")
    approved = qualify()
    with TemporaryDirectory(prefix="st03-", dir=out.parent) as temp:
        scratch = Path(temp)
        document, (descriptor, digest) = prepare_inputs(scratch)[previous.operational.DEFINITIVE]
        definition = previous.approved_profile(descriptor, digest, document["masterUidSha256"], True, None)
        staged = scratch / "delivery"
        variants = {}
        for enabled in (False, True):
            files, artifacts = build(definition, approved, enabled)
            require((files, artifacts) == build(definition, approved, enabled), "Repeat build differs")
            variants[enabled] = files
            target = staged / ("ON" if enabled else "OFF")
            for name, body in artifacts.items():
                target.mkdir(parents=True, exist_ok=True)
                (target / name).write_bytes(body)
            for name, body in files.items():
                entry = target / "payload" / name
                entry.parent.mkdir(parents=True, exist_ok=True)
                entry.write_bytes(body)
        differing = {name for name in variants[True] if variants[True][name] != variants[False][name]}
        expected = {previous.phase.PREFIX + name for name in (
            previous.phase.DEPLOYMENT, *(role + "/sw.js" for role in previous.ROLES),
        )}
        require(differing == expected and approved == qualify(), "Profile or worktree changed during packaging")
        staged.rename(out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    package(parser.parse_args().out)


if __name__ == "__main__":
    main()
