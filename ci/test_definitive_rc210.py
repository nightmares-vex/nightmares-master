"""Qualification of the definitive route with only artificial fixtures."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import definitive_rc210 as package
from common import ROOT, git, require, write_json
from test_operational_package import prepare_inputs, write_input


def qualify(out, commit, tree):
    out = package.checked_path(out, fresh=True)
    out.mkdir()
    with TemporaryDirectory(prefix="nightmares-210-input-") as directory:
        root = Path(directory).resolve()
        fixture, (profile_input, approved) = prepare_inputs(root)[package.operational.DEFINITIVE]
        binding = fixture["masterUidSha256"]
        args = (commit, tree, profile_input, approved, binding, True, None)
        first = package.run(*args, out / "packages")
        with TemporaryDirectory(prefix="nightmares-210-rebuild-") as rebuild:
            second = package.run(*args, Path(rebuild).resolve() / "packages")
        require(first == second, "Repeat build differs")
        require(package.run(*args, out / "packages", verifying=True) == first, "Verifier differs")
        negatives = []

        def rejects(name, test, message):
            try:
                test()
            except (ValueError, RuntimeError) as error:
                require(message in str(error), f"{name}: unexpected rejection")
                negatives.append(name)
            else:
                raise ValueError(f"{name}: accepted")

        rejects("wrong commit", lambda: package.verify_source("0" * 40, tree), "Expected commit differs")
        rejects("wrong tree", lambda: package.verify_source(commit, "0" * 40), "Expected tree differs")
        rejects("wrong digest", lambda: package.approved_profile(profile_input, "0" * 64, binding, True, None),
                "independently approved SHA-256")
        rejects("wrong fingerprint", lambda: package.approved_profile(profile_input, approved, "0" * 64, True, None),
                "separately approved fingerprint")
        rejects("input in checkout", lambda: package.approved_profile(ROOT / "ci/pages-payload.json", approved,
                binding, True, None), "outside any checkout")
        rejects("artificial to PROD mode", lambda: package.approved_profile(profile_input, approved, binding,
                False, None), "Unapproved definitive Hosting target")
        rejects("output in checkout", lambda: package.checked_path(ROOT / "tmp-definitive", fresh=True),
                "outside any checkout")
        altered = dict(fixture, site="r03-different-definitive", origin="https://r03-different-definitive.web.app")
        inp, pin = write_input(root / "altered.json", altered)
        rejects("changed artificial target with correct digest", lambda: package.approved_profile(inp, pin, binding,
                True, None), "Artificial production qualification target differs")
        wrong_staging = dict(fixture, site=package.phase.HOSTING_TARGET, origin=package.phase.STAGE_ORIGIN)
        inp, pin = write_input(root / "staging.json", wrong_staging)
        rejects("staging target", lambda: package.approved_profile(inp, pin, binding, False, None),
                "overlaps another environment")
        # A purely artificial binding cannot be materialized on the public target in qualification.
        prod_shape = dict(fixture, site=package.PROD_TARGET[0], projectId=package.PROD_TARGET[1],
                          origin=package.PROD_TARGET[2])
        inp, pin = write_input(root / "no-operational-baseline.json", prod_shape)
        rejects("private mode without operational baseline",
                lambda: package.approved_profile(inp, pin, binding, False, None), "operational archive is required")

        for mode, enabled in (("OFF", False), ("ON", True)):
            built = out / "packages" / mode
            manifest = json.loads((built / "PAYLOAD-MANIFEST.json").read_bytes())
            with ZipFile(built / package.ZIP_NAME.format(mode)) as archive:
                rows = manifest["files"]
                require(len(rows) == 87 and len([row for row in rows if row["projection"] != "git-blob"]) == 11,
                        "Package counts differ")
                for row in rows:
                    name = row["path"]
                    data = archive.read(name)
                    require(package.digest(data) == row["sha256"], "Packaged file differs")
                    raw = git("cat-file", "blob", row["source_blob"])
                    require((data == raw) == (row["projection"] == "git-blob"), "Projection classification differs")
                dep = archive.read(package.phase.PREFIX + package.phase.DEPLOYMENT)
                require((package.ON_FLAG in dep) == enabled and manifest["clock_enabled"] == enabled,
                        "Effective flag differs")
                require(manifest["artificial_qualification"] and not manifest["release_eligible"],
                        "Fixture metadata differs")

        artifact = out / "packages/OFF/PAYLOAD-MANIFEST.json"
        original = artifact.read_bytes()
        artifact.write_bytes(original.replace(b'2.1.0 Stable', b'2.1.0 Alterd', 1))
        require(artifact.read_bytes() != original, "Artifact mutation did not run")
        try:
            rejects("changed manifest", lambda: package.run(*args, out / "packages", verifying=True),
                    "Delivery bytes differ")
        finally:
            artifact.write_bytes(original)
    first.update(reproducible=True, verified_files_per_variant=87, projections_per_variant=11,
                 direct_per_variant=76, negative_checks=negatives)
    write_json(out / "qualification.json", first)
    print(json.dumps(first))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    commit, tree = git("rev-parse", "HEAD", "HEAD^{tree}").decode().splitlines()
    qualify(args.out.resolve(), commit, tree)
