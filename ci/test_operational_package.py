"""Offline synthetic qualification for the definitive Hosting fixture."""
import argparse
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
from unittest.mock import patch
from zipfile import ZipFile

import package_rc as packager
import operational_profile as operational
import phase_a_profile as phase
from common import FIXTURES, ROOT
from project_deployment import script_hash
from verify_po_201 import verify as verify_po


TABLET_ZIP_NAMES = {operational.PROFILE: "NIGHTMARES-1.9.5-DEFINITIVE-FIXTURE.zip",
                    operational.DEFINITIVE: "NIGHTMARES-1.9.5-DEFINITIVE.zip"}
STABLE_ZIP_NAMES = {operational.PROFILE: "NIGHTMARES-2.0.0-STABLE-DEFINITIVE-FIXTURE.zip",
                    operational.DEFINITIVE: "NIGHTMARES-2.0.0-STABLE-DEFINITIVE.zip"}
UI_ZIP_NAMES = {
    operational.PROFILE: "NIGHTMARES-2.0.1-UI-CYCLE-01-DEFINITIVE-FIXTURE.zip",
    operational.DEFINITIVE: "NIGHTMARES-2.0.1-UI-CYCLE-01-ARTIFICIAL-DEFINITIVE.zip",
}
UI_VERSION = "2.0.1 UI Cycle 01 Candidate"
Q04_ZIP_NAMES = {
    operational.PROFILE: "NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-DEFINITIVE-FIXTURE.zip",
    operational.DEFINITIVE: "NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-ARTIFICIAL-DEFINITIVE.zip",
}
Q04_VERSION = "2.0.1 UI Cycle 01 Q04 Candidate"
TABLET_CACHE_BASES = {packager.MASTER: "p0-2-190-candidate-master",
                      packager.PLAYER: "p0-1-190-candidate-player"}
STABLE_CACHE_BASES = {packager.MASTER: "p0-2-200-stable-master",
                      packager.PLAYER: "p0-1-200-stable-player-login"}
# Attested R03-B2.1 artificial inputs and delivery digests on TABLET_COMMIT/TABLET_TREE.
TABLET_INPUT_SHA256 = {
    operational.PROFILE: "51e78b61798a0fcb8d752245667e6c8796d8956ce52154ef41b485480c5465a7",
    operational.DEFINITIVE: "6bc714f74028d3ef91bf82b99092744ad98d986cc1c56413d2b34351a191d7f2",
}
TABLET_ARTIFACTS = {
    operational.PROFILE: {
        TABLET_ZIP_NAMES[operational.PROFILE]: "32d9390824ba95fad8608eda72196b0a4d07515e7c75d86fa160b29cd866dc7e",
        "artifact.tar": "d9ac7372c97863ff61bbd3105fe441957dfb31da4237ffbc63de4855eb4219da",
        "PAYLOAD-MANIFEST.json": "439782e7bc75ad679d2f5cc91749928b867037d14d2e0da0a62188430a3307b3",
        "PAYLOAD-SHA256SUMS.txt": "819e8f08b6b96fd28c33bf5de8b8950cfae1cbb937caf589b3a90004b4262af4",
        "firebase-hosting-config.json": "db75fe4ca532317808c4d01d1f0ec78689e3f2436ae368daa67bfbfe941baf32",
    },
    operational.DEFINITIVE: {
        TABLET_ZIP_NAMES[operational.DEFINITIVE]: "488849036fab3520451ff63cb67833c2f798adb1bf8c2dd25d61fdb28bd44f42",
        "artifact.tar": "fc9cab836f03b5a1bc7fb9a6a8c0b5c6a2aa7f3d769fb7b51277555ae87d5fa0",
        "PAYLOAD-MANIFEST.json": "4e09f49382cc64639b1654f392598ec44b58274dd26cb765213534afa6f08431",
        "PAYLOAD-SHA256SUMS.txt": "c45c43ba299bc00ec6865d080e83ab1d354fe581c4f5fb353ea3f524d55d70d9",
        "firebase-hosting-config.json": "80a3116912c938a0d29bfbd4fb9c98813d2107fafbf3154f4b0f502d2d309fca",
    },
}
# Q01 artificial deliveries attested at the qualified UI pin.
UI_ARTIFACTS = {
    operational.PROFILE: {
        UI_ZIP_NAMES[operational.PROFILE]: "6f441058ee46549ca0dacb7982ceaaf333df420ff542e13b255939267cfd2414",
        "artifact.tar": "37b75a220393bf26aa054732b9fe89be79250c840ac7bc930ca7d30172fc05b0",
        "PAYLOAD-MANIFEST.json": "dd064263e39de4d02fdb7019a56557f7f5b89119b9209bb11a4765d57a0be42b",
        "PAYLOAD-SHA256SUMS.txt": "e68397177c836f41fd17093f6db5f8f80debb87e4a26190dc18556ce1ad0720a",
        "firebase-hosting-config.json": "db75fe4ca532317808c4d01d1f0ec78689e3f2436ae368daa67bfbfe941baf32",
    },
    operational.DEFINITIVE: {
        UI_ZIP_NAMES[operational.DEFINITIVE]: "8d47decc007c59775b3537ce55a2b4f13c2ef2cbb6aa282f0571f7673c1487fe",
        "artifact.tar": "19cf09b7ad07b67618e9d48e38c29e0c5854899a5c7e7afd3f46fefad7a70a18",
        "PAYLOAD-MANIFEST.json": "f297bdfef803ee37f67e60a860966c92129e8dbdbe666d6da83f9de6fba7ff73",
        "PAYLOAD-SHA256SUMS.txt": "604a95f10f527a19fad7b4f3dfac8d38a1c3838518679222a5e1a17b922c6370",
        "firebase-hosting-config.json": "80a3116912c938a0d29bfbd4fb9c98813d2107fafbf3154f4b0f502d2d309fca",
    },
}
# Existing Q04 artificial delivery and the R07-D artificial reference.
Q04_DEFINITIVE_DIGESTS = {
    Q04_ZIP_NAMES[operational.DEFINITIVE]: "5efc6d0c894c14e8c733d53d146068423adb58128dffe0037802fef9678b4732",
    "artifact.tar": "3dc97e12fbb425b089109d9357366f10619da601ca5036a20a0e2c2e45ca9595",
    "PAYLOAD-MANIFEST.json": "e77e82bbb251c6507e1418b58e8a41fbfa85e2980630f47632848c3b10a6fd89",
    "PAYLOAD-SHA256SUMS.txt": "baa04ad3982fac2f93dcbdad7361d19f50238f08f14d8150a0e72dbe018c262b",
    "firebase-hosting-config.json": "80a3116912c938a0d29bfbd4fb9c98813d2107fafbf3154f4b0f502d2d309fca",
}
R07_DEFINITIVE_DIGESTS = {
    STABLE_ZIP_NAMES[operational.DEFINITIVE]: "33f5d70fdc4161f5fff4defb9bb092129f1d29fe6ff726f4575d876fb99b9de4",
    "artifact.tar": "804c783eb93d558c84c64fe8c0cca6cc73dd41b2f2abb45af3952bfac9732a81",
    "PAYLOAD-MANIFEST.json": "c2fae9696f6a19def8b771bfcf8fb577d1e9da88469e6d6ef7930f00e17def24",
    "firebase-hosting-config.json": "80a3116912c938a0d29bfbd4fb9c98813d2107fafbf3154f4b0f502d2d309fca",
}
PRODUCTS = ("artifact.tar", "PAYLOAD-MANIFEST.json", "PAYLOAD-SHA256SUMS.txt", "firebase-hosting-config.json")
REFERENCE_ZIPS = {
    "firebase-emulator-loopback": "7a3c286bc9fb77560449121755a3eac1418887dce76c13286d08de7b1a30a57b",
    phase.PROFILE: "ceef0a22a73c378e878302dc69ec78a326c7f1396c87fb3c4b9ee43916daa4e9",
    phase.STAGING: "c293f8dcc0085fc7556a8d60e6337978a4a849ce80813b3e4fbadeb5ea67d5ad",
}


def digest(data):
    return sha256(data).hexdigest()


def reject(action):
    try:
        action()
    except (ValueError, RuntimeError):
        return
    raise AssertionError("Unexpectedly accepted invalid definitive fixture input")


def input_document(profile, origin, site, config, uid):
    return {"schema": 1, "profile": profile, "origin": origin, "site": site, **config,
            "masterUid": uid, "masterUidSha256": digest(uid.encode("ascii"))}


def write_input(path, document):
    data = packager.json_bytes(document)
    path.write_bytes(data)
    return path, digest(data)


def prepare_inputs(out):
    fixture = input_document(operational.PROFILE, operational.ORIGIN, operational.SITE,
                             operational.CONFIG, FIXTURES["identities"]["master"])
    # These are deliberately invented, structurally valid coordinates. No service is contacted.
    uid = "R03ArtificialMaster" + "0" * 9
    site = "r03-artificial-definitive"
    config = {"projectId": "r03-artificial-project", "authDomain": "r03-artificial-project.firebaseapp.com",
              "databaseURL": "https://r03-artificial-project-default-rtdb.europe-west1.firebasedatabase.app"}
    live_shape = input_document(operational.DEFINITIVE, f"https://{site}.web.app", site, config, uid)
    return {
        operational.PROFILE: (fixture, write_input(out / "synthetic-fixture-input.json", fixture)),
        operational.DEFINITIVE: (live_shape, write_input(out / "artificial-definitive-input.json", live_shape)),
    }


def verify_release_metadata(commit):
    historical = {
        "firebase-emulator-loopback": ("NIGHTMARES-1.9.0-CANDIDATE-LOCAL.zip", "190"),
        phase.STAGING: ("NIGHTMARES-1.9.0-CANDIDATE-STAGING.zip", "190-phase-a-staging"),
        phase.PROFILE: ("NIGHTMARES-1.9.0-CANDIDATE-STAGING-FIXTURE.zip", "190-phase-a-staging-fixture"),
        operational.PROFILE: (TABLET_ZIP_NAMES[operational.PROFILE], "195-definitive-fixture"),
        operational.DEFINITIVE: (TABLET_ZIP_NAMES[operational.DEFINITIVE], "195-definitive"),
    }
    stable = {
        "firebase-emulator-loopback": ("NIGHTMARES-2.0.0-STABLE-LOCAL.zip", "200-local-emulator"),
        phase.STAGING: ("NIGHTMARES-2.0.0-STABLE-STAGING.zip", "200-staging"),
        phase.PROFILE: ("NIGHTMARES-2.0.0-STABLE-STAGING-FIXTURE.zip", "200-staging-fixture"),
        operational.PROFILE: (STABLE_ZIP_NAMES[operational.PROFILE], "200-definitive-fixture"),
        operational.DEFINITIVE: (STABLE_ZIP_NAMES[operational.DEFINITIVE], "200-definitive"),
    }
    for profile, (name, label) in historical.items():
        assert packager.release_metadata(packager.TABLET_COMMIT, profile) == ("1.9.0 Candidate", name, label)
    stable_commit = packager.UI_STABLE_COMMIT if packager.is_ui_cycle_source(commit) else commit
    for profile, (name, label) in stable.items():
        assert packager.release_metadata(stable_commit, profile) == ("2.0.0 Stable", name, label)
    if packager.is_ui_cycle_source(commit):
        ui = {
            "firebase-emulator-loopback": ("NIGHTMARES-2.0.1-UI-CYCLE-01-LOCAL.zip", "201-ui-cycle-01-local-emulator"),
            phase.STAGING: ("NIGHTMARES-2.0.1-UI-CYCLE-01-STAGING.zip", "201-ui-cycle-01-staging"),
            phase.PROFILE: ("NIGHTMARES-2.0.1-UI-CYCLE-01-STAGING-FIXTURE.zip", "201-ui-cycle-01-staging-fixture"),
            operational.PROFILE: (UI_ZIP_NAMES[operational.PROFILE], "201-ui-cycle-01-definitive-fixture"),
            operational.DEFINITIVE: (UI_ZIP_NAMES[operational.DEFINITIVE], "201-ui-cycle-01-artificial-definitive"),
        }
        ui_commit = packager.UI_QUALIFIED_COMMIT if packager.is_q04_source(commit) else commit
        for profile, (name, label) in ui.items():
            assert packager.release_metadata(ui_commit, profile) == (UI_VERSION, name, label)
    if packager.is_q04_source(commit):
        q04 = {
            "firebase-emulator-loopback": ("NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-LOCAL.zip", "201-ui-cycle-01-q04-local-emulator"),
            phase.STAGING: ("NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-STAGING.zip", "201-ui-cycle-01-q04-staging"),
            phase.PROFILE: ("NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-STAGING-FIXTURE.zip", "201-ui-cycle-01-q04-staging-fixture"),
            operational.PROFILE: (Q04_ZIP_NAMES[operational.PROFILE], "201-ui-cycle-01-q04-definitive-fixture"),
            operational.DEFINITIVE: (Q04_ZIP_NAMES[operational.DEFINITIVE], "201-ui-cycle-01-q04-artificial-definitive"),
        }
        parent = packager.STABLE_201_PARENT if packager.is_stable_201_source(commit) else commit
        for profile, (name, label) in q04.items():
            assert packager.release_metadata(parent, profile) == (Q04_VERSION, name, label)
            if parent == commit or profile != operational.DEFINITIVE:
                assert packager.release_metadata(commit, profile) == (Q04_VERSION, name, label)
        if parent != commit:
            assert packager.release_metadata(commit, operational.DEFINITIVE) == (
                "2.0.1 Stable", "NIGHTMARES-2.0.1-STABLE-DEFINITIVE.zip", "201-definitive")
    assert packager.release_metadata(commit, "firebase-emulator-loopback", True) == (
        "0.8.0 RC", "NIGHTMARES-0.8.0-RC-LOCAL-ROLLBACK.zip", "080")
    reject(lambda: packager.release_metadata(commit, operational.DEFINITIVE, True))
    reject(lambda: packager.release_metadata(commit, "unknown-profile"))


def verify_input_rejections(commit, tree, out, prepared):
    fixture, fixture_args = prepared[operational.PROFILE]
    live_shape, live_args = prepared[operational.DEFINITIVE]
    base = json.loads(packager.blob(commit, packager.POLICY))["approval_base"]
    for profile, (doc, params) in prepared.items():
        path, pin = params
        definition = operational.load_input(profile, path, pin, ROOT)
        assert definition.input_sha256 == pin and definition.master_fingerprint == doc["masterUidSha256"]
        reject(lambda: operational.load_input(profile, path, "0" * 64, ROOT))
        reject(lambda: operational.load_input(profile, path, None, ROOT))
        reject(lambda: operational.load_input(profile, None, pin, ROOT))
        reject(lambda: operational.load_input(profile, path, pin, out))
        altered = {**doc, "release_eligible": True}
        reject(lambda: operational.load_input(profile, *write_input(out / f"extra-{profile}.json", altered), ROOT))
        missing = {key: value for key, value in doc.items() if key != "masterUidSha256"}
        reject(lambda: operational.load_input(profile, *write_input(out / f"missing-{profile}.json", missing), ROOT))
        wrong_fingerprint = {**doc, "masterUidSha256": "0" * 64}
        reject(lambda: operational.load_input(profile, *write_input(out / f"binding-{profile}.json", wrong_fingerprint), ROOT))
        duplicate = out / f"duplicate-{profile}.json"
        raw = packager.json_bytes(doc).replace(b'"schema": 1', b'"schema": 1, "schema": 1')
        duplicate.write_bytes(raw)
        reject(lambda: operational.load_input(profile, duplicate, digest(raw), ROOT))
        reject(lambda: packager.build(base["commit"], base["tree"], out / f"rollback-{profile}", True, profile, *params))
        reject(lambda: packager.build(commit, "0" * 40, out / f"wrong-tree-{profile}", False, profile, *params))
        assert not (out / f"rollback-{profile}").exists() and not (out / f"wrong-tree-{profile}").exists()
    reject(lambda: operational.load_input(operational.PROFILE, *live_args, ROOT))
    reject(lambda: operational.load_input(operational.DEFINITIVE, *fixture_args, ROOT))
    reject(lambda: operational.load_input(phase.STAGING, *live_args, ROOT))
    reject(lambda: packager.build(commit, tree, out / "missing-input", False, operational.DEFINITIVE))
    assert not (out / "missing-input").exists()
    for number, (field, bad) in enumerate({
        "origin": phase.STAGE_ORIGIN, "site": phase.HOSTING_TARGET, "projectId": phase.HOSTING_TARGET,
        "authDomain": phase.STAGE_AUTH, "databaseURL": phase.STAGE_DATABASE,
    }.items()):
        altered = {**live_shape, field: bad}
        reject(lambda: operational.load_input(operational.DEFINITIVE,
               *write_input(out / f"overlap-{number}.json", altered), ROOT))
    for number, (field, bad) in enumerate({
        "origin": "https://user@r03-artificial-definitive.web.app", "site": "different-site",
        "authDomain": "wrong.invalid", "databaseURL": "https://arbitrary.example.org",
    }.items()):
        altered = {**live_shape, field: bad}
        reject(lambda: operational.load_input(operational.DEFINITIVE,
               *write_input(out / f"invalid-target-{number}.json", altered), ROOT))
    altered = {**live_shape, "masterUid": fixture["masterUid"], "masterUidSha256": fixture["masterUidSha256"]}
    reject(lambda: operational.load_input(operational.DEFINITIVE,
           *write_input(out / "synthetic-binding-in-definitive.json", altered), ROOT))


def verify_binding_scan(definition):
    module = operational.configuration_module(definition)
    protected = (definition.master_uid,)
    packager.scan_text(operational.scan_input_binding(phase.CONFIG, module, definition), phase.CONFIG, protected)
    reject(lambda: operational.scan_input_binding(phase.CONFIG, b"export const masterUid = 'wrong';\n", definition))
    extra = module + definition.master_uid.encode()
    reject(lambda: packager.scan_text(operational.scan_input_binding(phase.CONFIG, extra, definition), phase.CONFIG, protected))
    reject(lambda: packager.scan_text(operational.scan_input_binding(phase.BINDINGS, extra, definition), phase.BINDINGS, protected))
    reject(lambda: operational.check_isolation(phase.CONFIG, phase.STAGE_ORIGIN.encode(), definition))
    for label in (b"200-staging", b"200-staging-fixture", b"200-local-emulator"):
        reject(lambda: operational.check_isolation(phase.CONFIG, label, definition))
    reject(lambda: operational.check_isolation(phase.CONFIG, b"https://foreign-fixture.web.app", definition))


def verify_policy_rejections(commit, tree, out, fixture_args):
    identities = FIXTURES["identities"]
    policy = operational.EXPECTED_POLICY
    operational.validate_policy(policy, identities)
    for key, value in {
        "origin": phase.STAGE_ORIGIN, "projectId": phase.HOSTING_TARGET,
        "hosting_target_reference": phase.HOSTING_TARGET, "authDomain": phase.STAGE_AUTH,
        "databaseURL": phase.STAGE_DATABASE, "config_sha256": "0" * 64,
        "master_uid_sha256": "0" * 64, "path_prefix": "elsewhere/",
        "storage_prefix": "twotn-player-m0051-staging:", "namespace": "staging",
        "fixture_only": False, "release_eligible": True,
    }.items():
        reject(lambda: operational.validate_policy({**policy, key: value}, identities))
    reject(lambda: operational.validate_policy(None, identities))
    reject(lambda: operational.validate_policy(policy, {**identities, "master": identities["reserved_player"]}))
    reject(lambda: operational.validate_policy(policy, {**identities, "extra": identities["master"]}))
    reject(lambda: operational.validate_policy({**policy, "fixture_only": 1}, identities))
    definition = operational.load_input(operational.PROFILE, *fixture_args, ROOT)
    reject(lambda: operational.project("outside.js", b"", identities, definition))
    reject(lambda: packager.scan_text(b"protected-fixture-marker", "fixture.js", ("protected-fixture-marker",)))
    reject(lambda: packager.build(commit, tree, out / "unknown", False, "unknown-profile", *fixture_args))
    assert not (out / "unknown").exists()

    original_blob = packager.blob
    current_policy = json.loads(original_blob(commit, packager.POLICY))
    for paths in (sorted(current_policy["files"] + ["ci/package_rc.py"]), current_policy["files"][:-1]):
        altered = {**current_policy, "files": paths}
        with patch.object(packager, "blob", side_effect=lambda ref, path: (
                packager.json_bytes(altered) if (ref, path) == (commit, packager.POLICY) else original_blob(ref, path))):
            reject(lambda: packager.inventory(commit, tree, False, operational.PROFILE, *fixture_args))

    original_git = packager.git
    for mode in (b"120000", b"100755"):
        def mode_override(*args):
            result = original_git(*args)
            if args == ("ls-tree", "-rz", commit):
                result, count = re.subn(rb"100644 blob ([0-9a-f]{40})\t\.nojekyll\x00",
                                        lambda match: mode + b" blob " + match[1] + b"\t.nojekyll\0", result)
                assert count == 1
            return result
        with patch.object(packager, "git", side_effect=mode_override):
            reject(lambda: packager.inventory(commit, tree, False, operational.PROFILE, *fixture_args))

    runtime_paths = [".nojekyll", f"{packager.MASTER}/js/app.js"]
    if packager.is_ui_cycle_source(commit):
        runtime_paths.extend(packager.UI_RUNTIME_BLOBS)
    if packager.is_q04_source(commit):
        runtime_paths.extend(path for path in packager.Q04_RUNTIME_BLOBS if path not in runtime_paths)
    for path in runtime_paths:
        def blob_override(*args):
            result = original_git(*args)
            if args == ("ls-tree", "-rz", commit):
                pattern = rb"100644 blob [0-9a-f]{40}\t" + re.escape(path.encode()) + rb"\x00"
                result, count = re.subn(pattern, lambda _: b"100644 blob " + b"0" * 40 + b"\t"
                                        + path.encode() + b"\x00", result)
                assert count == 1
            return result
        with patch.object(packager, "git", side_effect=blob_override):
            reject(lambda: packager.inventory(commit, tree, False, operational.PROFILE, *fixture_args))


def verify_ui_rejections(commit, tree, out, prepared):
    if not packager.is_ui_cycle_source(commit):
        return
    original_git = packager.git
    checkpoint = packager.Q04_CHECKPOINT if packager.is_q04_source(commit) else packager.UI_CHECKPOINT
    def technical_override(*args):
        data = original_git(*args)
        if args == ("diff", "--name-status", "--no-renames", "-z", checkpoint, commit):
            return data + b"M\0player-050-rules-rc/campaign.mjs\0"
        return data
    with patch.object(packager, "git", side_effect=technical_override):
        reject(lambda: packager.verify_ui_cycle_source(commit))
        reject(lambda: packager.inventory(commit, tree, False, phase.PROFILE))
    if packager.is_q04_source(commit):
        # Exercise both historical and new pins, the application boundary and the
        # single-parent requirement independently using test-only Git oracles.
        original_identity = packager.identity
        for pin in (packager.UI_QUALIFIED_COMMIT, packager.Q04_CHECKPOINT):
            with patch.object(packager, "identity", side_effect=lambda ref:
                              {**original_identity(ref), "tree": "0"*40} if ref == pin else original_identity(ref)):
                reject(lambda: packager.verify_ui_cycle_source(commit))
                reject(lambda: packager.inventory(commit, tree, False, phase.PROFILE))
        application_delta = ("diff", "--name-status", "--no-renames", "-z",
                             packager.UI_QUALIFIED_COMMIT, packager.Q04_CHECKPOINT)
        for args, value in (
            (application_delta, original_git(*application_delta) + b"M\0player-050-rules-rc/sw.js\0"),
            (("show", "-s", "--format=%P", commit), (packager.Q04_CHECKPOINT+" "+packager.UI_QUALIFIED_COMMIT).encode()),
        ):
            with patch.object(packager, "git", side_effect=lambda *query:
                              value if query == args else original_git(*query)):
                reject(lambda: packager.verify_ui_cycle_source(commit))
                reject(lambda: packager.inventory(commit, tree, False, phase.PROFILE))
        for path in packager.Q04_RUNTIME_BLOBS:
            args = ("ls-tree", "-z", packager.Q04_CHECKPOINT, "--", path)
            original = original_git(*args)
            for value in (original.replace(b"100644", b"100755", 1),
                          original.replace(packager.Q04_RUNTIME_BLOBS[path].encode(), b"0"*40, 1)):
                with patch.object(packager, "git", side_effect=lambda *query:
                                  value if query == args else original_git(*query)):
                    reject(lambda: packager.verify_ui_cycle_source(commit))
                    reject(lambda: packager.inventory(commit, tree, False, phase.PROFILE))
        print("PASS | Q04 rejects altered historical/checkpoint pins, parent, application scope, modes and blobs")
    # A structurally valid but different artificial definitive input is refused
    # for the staging-only UI candidate, even with its own valid digest.
    document, _ = prepared[operational.DEFINITIVE]
    altered = {**document, "masterUid": "R03ArtificialMaster" + "1" * 9}
    altered["masterUidSha256"] = digest(altered["masterUid"].encode())
    params = write_input(out / "different-artificial-definitive.json", altered)
    operational.load_input(operational.DEFINITIVE, *params, ROOT)
    reject(lambda: packager.inventory(commit, tree, False, operational.DEFINITIVE, *params))
    print("PASS | UI Cycle 01 rejects unauthorized technical delta, runtime blobs and different definitive input")


def cache_base(worker, role):
    text = worker.decode("utf-8-sig")
    declaration, prefix = ("version", "prefix") if role == packager.MASTER else ("CACHE", "PREFIX")
    scope = "scope" if role == packager.MASTER else "self.registration.scope"
    application = "master" if role == packager.MASTER else "player"
    expected_prefix = f"const {prefix}='twotn-{application}-rules:'+{scope}+':';"
    assert text.count(expected_prefix) == 1
    versions = re.findall(rf"(?m)^const {declaration}={prefix}\+'([^']+)';$", text)
    assert len(versions) == 1
    return versions[0]


def verify_projected_cache(worker, role, base, label):
    assert cache_base(worker, role) == f"{base}-local-{label}", role


def verify_wip_projection(data, staging):
    definitions = re.findall(rb"export const DEPLOYMENT = Object\.freeze\((\{.*?\})\);", data, re.S)
    assert len(definitions) == 1
    definition = json.loads(definitions[0])
    if staging:
        modules = definition["wipModules"]
        assert [(module["id"], module["name"]) for module in modules] == [
            ("spells", "Incantesimi (WIP)"), ("treasure", "Tesori (WIP)")]
        assert modules == packager.STAGING_WIP_MODULES
        assert definition["name"] in {"staging", "staging-fixture"}
    else:
        assert "wipModules" not in definition


def verify_payload(directory, commit, tree, definition):
    tablet = commit == packager.TABLET_COMMIT
    ui_cycle = packager.is_ui_cycle_source(commit)
    q04 = packager.is_q04_source(commit)
    names = TABLET_ZIP_NAMES if tablet else Q04_ZIP_NAMES if q04 else UI_ZIP_NAMES if ui_cycle else STABLE_ZIP_NAMES
    stable_201 = q04 and definition.profile == operational.DEFINITIVE and packager.is_stable_201_source(commit)
    release = "1.9.0 Candidate" if tablet else Q04_VERSION if q04 else UI_VERSION if ui_cycle else "2.0.0 Stable"
    if stable_201:
        names = {operational.DEFINITIVE: "NIGHTMARES-2.0.1-STABLE-DEFINITIVE.zip"}
        release = "2.0.1 Stable"
    bases = TABLET_CACHE_BASES if tablet else STABLE_CACHE_BASES
    manifest = json.loads((directory / "PAYLOAD-MANIFEST.json").read_bytes())
    assert manifest["release"] == release
    assert set(manifest["archives"]) == {names[definition.profile], "artifact.tar"}
    assert (manifest["commit"], manifest["tree"], manifest["profile"]) == (commit, tree, definition.profile)
    assert manifest["release_eligible"] is False and manifest["fixture_only"] is definition.fixture_only
    assert manifest["firebase_auth_enabled"] is (not definition.fixture_only) and manifest["public_root"] == "excluded"
    assert manifest["profile_input_sha256"] == definition.input_sha256
    assert manifest["config_sha256"] == operational.config_fingerprint(definition.config)
    assert manifest["master_fingerprint"] == definition.master_fingerprint
    origin_key = "fixture_origin" if definition.fixture_only else "definitive_origin"
    assert manifest[origin_key] == definition.origin
    assert manifest["definitive_namespace"] == operational.NAMESPACE
    assert manifest["hosting_target_reference"] == definition.site
    config = (directory / "firebase-hosting-config.json").read_bytes()
    assert json.loads(config) == {"hosting": {"site": definition.site, "public": "payload", "ignore": [],
                                              "redirects": [], "rewrites": []}}
    assert manifest["hosting_config"]["sha256"] == digest(config)
    rows = manifest["files"]
    projections = {phase.PREFIX + path for path in phase.STAGE_FILES}
    path_count = 72 if tablet else 74
    assert len(rows) == path_count and len({row["path"] for row in rows}) == path_count
    assert {row["path"] for row in rows if row["projection"] == definition.profile} == projections
    assert sum(row["projection"] == "git-blob" for row in rows) == (61 if tablet else 63)
    historical_paths = set(json.loads(packager.blob(packager.TABLET_COMMIT, packager.POLICY))["files"])
    changed_direct, new_direct = set(), set()
    with ZipFile(directory / names[definition.profile]) as archive:
        assert archive.namelist() == [row["path"] for row in rows]
        for row in rows:
            path = row["path"]
            value = archive.read(path)
            assert path.startswith(phase.PREFIX) and digest(value) == row["sha256"]
            assert value == (directory / "payload" / path).read_bytes()
            if row["projection"] == "git-blob":
                source = path.removeprefix(phase.PREFIX)
                assert value == packager.blob(commit, source)
                if source not in historical_paths:
                    new_direct.add(source)
                elif value != packager.blob(packager.TABLET_COMMIT, source):
                    changed_direct.add(source)
        expected_direct = set() if tablet else {
            f"{packager.MASTER}/js/app.js", f"{packager.MASTER}/js/utility-panel.mjs",
            f"{packager.MASTER}/js/npc-domain.mjs"}
        if ui_cycle:
            expected_direct |= set(packager.UI_RUNTIME_BLOBS) - phase.STAGE_FILES
        if q04:
            expected_direct |= set(packager.Q04_RUNTIME_BLOBS) - phase.STAGE_FILES
        assert changed_direct == expected_direct
        assert new_direct == (set() if tablet else packager.STABLE_NEW_PATHS)
        if not tablet:
            deployment = archive.read(phase.PREFIX + phase.DEPLOYMENT)
            app = archive.read(phase.PREFIX + f"{packager.MASTER}/js/app.js")
            verify_wip_projection(deployment, False)
            assert b"id:'spells'" not in app and b"id:'treasure'" not in app
            assert b"Incantesimi (WIP)" not in app and b"Tesori (WIP)" not in app
        for role in (packager.MASTER, packager.PLAYER):
            folder = phase.PREFIX + role + "/"
            metadata = json.loads(archive.read(folder + "manifest.webmanifest"))
            assert (metadata["id"], metadata["scope"], metadata["start_url"]) == ("./", "./", "./index.html")
            label = ("195" if tablet else "200") + ("-definitive-fixture" if definition.fixture_only else "-definitive")
            if ui_cycle:
                label = "201-ui-cycle-01-definitive-fixture" if definition.fixture_only else "201-ui-cycle-01-artificial-definitive"
            if q04:
                label = "201-ui-cycle-01-q04-definitive-fixture" if definition.fixture_only else "201-ui-cycle-01-q04-artificial-definitive"
            if stable_201:
                label = "201-definitive"
            verify_projected_cache(archive.read(folder + "sw.js"), role, bases[role], label)
            for filename in ("manifest.webmanifest", "icon-192.png", "icon-512.png"):
                assert archive.read(folder + filename) == packager.blob(packager.TABLET_COMMIT, f"{role}/{filename}")
            assert definition.database_url.encode() in archive.read(folder + "index.html")
        player = archive.read(phase.PREFIX + phase.PLAYER_HTML).decode()
        assert "const STORAGE_PREFIX='twotn-player-definitive:';" in player
        assert "?'definitive':null" in player
        assert "loopback&&localPath" not in player and "const environment='standard';" in player
        assert player.count(script_hash(player)) == 1
        master = archive.read(phase.PREFIX + phase.MASTER_CLOUD)
        assert b"currentUser?.uid === masterUid && navigator.onLine" in master
        assert b"if(!ready()||suspended)" in master
        version = "2.0.0 RC \u00b7 Nightmares 1.9.0 Candidate" if tablet else release
        assert f"const VERSION='{version}'" in player
        assert release in archive.read(
            phase.PREFIX + phase.MASTER_HTML).decode()
        for path in (phase.CLOUD_STORE, phase.DEPLOYMENT):
            adapter = archive.read(phase.PREFIX + path)
            assert (b"FIREBASE_DEFINITIVE_FIXTURE_TRANSPORT_DISABLED" in adapter) is definition.fixture_only
            assert (b"https://www.gstatic.com" in adapter) is (not definition.fixture_only)


def data_module(path):
    return "data:text/javascript;base64," + b64encode(path.read_bytes()).decode("ascii")


def verify_runtime(directory, definition):
    payload = directory / "payload" / phase.PREFIX
    modules = {
        "configuration": data_module(payload / phase.CONFIG),
        "deployment": data_module(payload / phase.DEPLOYMENT),
        "privateSession": data_module(payload / packager.MASTER / "js/private-session.mjs"),
    }
    inputs = {"modules": modules, "origin": definition.origin, "config": definition.config,
              "key": operational.FIXTURE_KEY if definition.fixture_only else "AI" + "za" + "0" * 35,
              "fixtureOnly": definition.fixture_only, "master": definition.master_uid,
              "stagingOrigin": phase.STAGE_ORIGIN}
    script = "const input = " + json.dumps(inputs) + ";\n" + r"""
import assert from 'node:assert/strict';
const {readDefinitiveConfig, masterUid} = await import(input.modules.configuration);
const {resolveDeployment, assertFirebaseConfig, loadCompanionSdk} = await import(input.modules.deployment);
const {watchPrivateSession} = await import(input.modules.privateSession);
const route = '/nightmares-master/player-050-rules-rc/';
const location = {origin:input.origin, pathname:route, search:'', hash:''};
globalThis.location = location;
let requests = 0;
const config = {...input.config, apiKey:input.key};
let reply = {ok:true, redirected:false, url:input.origin+'/__/firebase/init.json', json:async()=>config};
globalThis.fetch = async (path, options) => {
    requests++;
    assert.equal(path, '/__/firebase/init.json');
    assert.deepEqual(options, {credentials:'omit', cache:'no-store', redirect:'error'});
    return reply;
};
assert.equal(masterUid, input.master);
assert.equal(resolveDeployment(location, 'player'), 'campaign');
assert.deepEqual(await readDefinitiveConfig(), config);
assertFirebaseConfig(config);
assert.throws(()=>assertFirebaseConfig({...config, databaseURL:'https://wrong.invalid'}));
assert.throws(()=>assertFirebaseConfig({...config, apiKey:'wrong'}));
if (input.fixtureOnly) {
    assert.throws(()=>loadCompanionSdk('campaign'), /FIXTURE_TRANSPORT_DISABLED/);
} else {
    // Never invoke the remote SDK loader with an authorized route in this artificial test.
    assert.throws(()=>loadCompanionSdk('blocked'));
}
for (const altered of [{origin:input.stagingOrigin}, {pathname:'/outside/'}, {search:'?emulator=1'}, {hash:'#other'}]) {
    globalThis.location = {...location, ...altered};
    const prior = requests;
    assert.equal(resolveDeployment(globalThis.location, 'player'), 'blocked');
    await assert.rejects(readDefinitiveConfig);
    assert.equal(requests, prior);
}
globalThis.location = location;
for (const altered of [{redirected:true}, {url:'https://wrong.invalid/__/firebase/init.json'}, {ok:false},
    {json:async()=>({...config, projectId:'wrong'})}, {json:async()=>({...config, apiKey:'wrong'})},
    {json:async()=>({...config, authDomain:'wrong.invalid'})}, {json:async()=>({...config, databaseURL:'https://wrong.invalid'})},
    {json:async()=>null}]) {
    const previous = reply;
    reply = {...reply, ...altered};
    await assert.rejects(readDefinitiveConfig);
    reply = previous;
}
const previous = reply;
reply = {...reply, json:async()=>({...config, extra:'unexpected'})};
if (input.fixtureOnly) await assert.rejects(readDefinitiveConfig);
else assert.deepEqual(await readDefinitiveConfig(), config);
reply = previous;
let grant;
let active;
let privateReads=0;
let responseGrant=true;
const user={uid:input.master, getIdToken:async()=> 'synthetic-only'};
const sdk={ref:(_db,path)=>path, onValue:(path,handler)=>{
    assert.equal(path, `masterAccess/v1/${input.master}`);
    grant=handler; return ()=>{};
}};
const stop=watchPrivateSession({sdk, db:{}, user, databaseURL:config.databaseURL,
    onSession:session=>{active=session;}, fetcher:async url=>{
        privateReads++;
        assert.equal(url.origin, new URL(config.databaseURL).origin);
        return {ok:true, json:async()=>responseGrant};
    }});
await grant({val:()=>false});
assert.equal(privateReads,0);
await grant({val:()=>true});
assert.equal(active.ready(),true);
await grant({val:()=>false});
assert.equal(active,null);
responseGrant=false;
await grant({val:()=>true});
assert.equal(active,null);
stop();
"""
    subprocess.run(["node", "--input-type=module"], input=script, text=True, cwd=ROOT, timeout=30, check=True)


def verify_reference_zip(profile):
    # Reconstruct the accepted release in this test only. The public packager
    # continues to require a clean checkout and the explicit current HEAD pins.
    original_identity = packager.identity
    with patch.object(packager, "identity", side_effect=lambda ref: original_identity(
            packager.TABLET_COMMIT if ref == "HEAD" else ref)):
        files, *_ = packager.inventory(packager.TABLET_COMMIT, packager.TABLET_TREE, False, profile)
    prefix = "" if profile == "firebase-emulator-loopback" else phase.PREFIX
    zipped, _ = packager.archives({prefix + path: data for path, data in files.items()})
    assert digest(zipped) == REFERENCE_ZIPS[profile], profile
    return files


def verify_historical_definitive(out, definition, params):
    profile = definition.profile
    assert definition.input_sha256 == TABLET_INPUT_SHA256[profile]
    historical = out / f"tablet-{profile}"
    original_identity = packager.identity
    with patch.object(packager, "identity", side_effect=lambda ref: original_identity(
            packager.TABLET_COMMIT if ref == "HEAD" else ref)):
        packager.build(packager.TABLET_COMMIT, packager.TABLET_TREE, historical, False, profile, *params)
    for name, expected in TABLET_ARTIFACTS[profile].items():
        assert digest((historical / name).read_bytes()) == expected, name
    verify_payload(historical, packager.TABLET_COMMIT, packager.TABLET_TREE, definition)


def verify_qualified_ui_definitive(out, definition, params):
    profile = definition.profile
    assert definition.input_sha256 == TABLET_INPUT_SHA256[profile]
    previous = out / f"ui-{profile}"
    commit, tree = packager.UI_QUALIFIED_COMMIT, packager.UI_QUALIFIED_TREE
    original_identity = packager.identity
    with patch.object(packager, "identity", side_effect=lambda ref:
                      original_identity(commit if ref == "HEAD" else ref)):
        packager.build(commit, tree, previous, False, profile, *params)
    for name, expected in UI_ARTIFACTS[profile].items():
        assert digest((previous / name).read_bytes()) == expected, name
    verify_payload(previous, commit, tree, definition)
    print(f"PASS | Q01 artificial {profile} products byte-identical", flush=True)


def verify_historical_rollback():
    # The Stable allowlist has two additions; the accepted rollback keeps its original policy and bytes.
    base = json.loads(packager.blob(packager.TABLET_COMMIT, packager.POLICY))["approval_base"]
    original_identity = packager.identity
    with patch.object(packager, "identity", side_effect=lambda ref: original_identity(
            packager.TABLET_COMMIT if ref == "HEAD" else ref)):
        historical = packager.inventory(base["commit"], base["tree"], True, "firebase-emulator-loopback")
    current = packager.inventory(base["commit"], base["tree"], True, "firebase-emulator-loopback")
    assert current == historical and len(current[0]) == 72
    assert packager.archives(current[0]) == packager.archives(historical[0])


def verify_updated_synthetic_zip(commit, tree, profile):
    historical = verify_reference_zip(profile)
    first, *_ = packager.inventory(commit, tree, False, profile)
    second, *_ = packager.inventory(commit, tree, False, profile)
    assert set(first) == set(second) == set(historical) | packager.STABLE_NEW_PATHS and len(first) == 74
    changed = {path for path in first if first[path] != historical.get(path)}
    expected = set(packager.STABLE_RUNTIME_BLOBS)
    ui_cycle = packager.is_ui_cycle_source(commit)
    if ui_cycle:
        expected |= set(packager.UI_RUNTIME_BLOBS)
    q04 = packager.is_q04_source(commit)
    if q04:
        expected |= set(packager.Q04_RUNTIME_BLOBS)
    if profile == phase.PROFILE:
        expected.add(phase.DEPLOYMENT)
        verify_wip_projection(first[phase.DEPLOYMENT], True)
    else:
        # The loopback projection uses a JS object literal rather than JSON.
        assert b'"wipModules"' not in first[phase.DEPLOYMENT] and b"'wipModules'" not in first[phase.DEPLOYMENT]
    assert changed == expected
    labels = ("190", "200-local-emulator") if profile == "firebase-emulator-loopback" else (
        "190-phase-a-staging-fixture", "200-staging-fixture")
    if ui_cycle:
        labels = (labels[0], "201-ui-cycle-01-local-emulator" if profile == "firebase-emulator-loopback"
                  else "201-ui-cycle-01-staging-fixture")
    if q04:
        labels = (labels[0], "201-ui-cycle-01-q04-local-emulator" if profile == "firebase-emulator-loopback"
                  else "201-ui-cycle-01-q04-staging-fixture")
    for role in (packager.MASTER, packager.PLAYER):
        path = f"{role}/sw.js"
        verify_projected_cache(historical[path], role, TABLET_CACHE_BASES[role], labels[0])
        verify_projected_cache(first[path], role, STABLE_CACHE_BASES[role], labels[1])
    prefix = "" if profile == "firebase-emulator-loopback" else phase.PREFIX
    assert packager.archives({prefix + path: data for path, data in first.items()}) == packager.archives(
        {prefix + path: data for path, data in second.items()})


def verify_staging_reference(reference):
    assert digest(reference.read_bytes()) == REFERENCE_ZIPS[phase.STAGING]
    with ZipFile(reference) as archive:
        config = archive.read(phase.PREFIX + phase.CONFIG)
    assignments = re.findall(rb"masterUid\s*=\s*['\"]([A-Za-z0-9]{28})['\"]", config)
    assert len(assignments) == 1 and digest(assignments[0]) == phase.STAGE_POLICY["master_uid_sha256"]
    with patch.object(phase, "read_attested_master", return_value=assignments[0].decode("ascii")):
        historical = verify_reference_zip(phase.STAGING)
    for role in (packager.MASTER, packager.PLAYER):
        verify_projected_cache(historical[f"{role}/sw.js"], role, TABLET_CACHE_BASES[role], "190-phase-a-staging")


def verify_stable_201_gate(commit, tree, out, prepared):
    parent = packager.STABLE_201_PARENT
    original_identity, original_git = packager.identity, packager.git
    with patch.object(packager, "identity", side_effect=lambda ref:
                      original_identity(parent if ref == "HEAD" else ref)):
        verify_ui_rejections(parent, packager.STABLE_201_PARENT_TREE, out, prepared)
    queries = [
        (("show", "-s", "--format=%P", commit), (parent + " " + packager.Q04_CHECKPOINT).encode()),
        (("show", "-s", "--format=%P", commit), packager.Q04_CHECKPOINT.encode()),
        (("diff", "--name-status", "--no-renames", "-z", parent, commit),
         original_git("diff", "--name-status", "--no-renames", "-z", parent, commit)
         + b"M\0player-050-rules-rc/campaign.mjs\0"),
        (("ls-tree", "-z", commit, "--", "ci/verify_po_201.py"), b"120000 blob "),
    ]
    for query, altered in queries:
        with patch.object(packager, "git", side_effect=lambda *args: altered if args == query else original_git(*args)):
            reject(lambda: packager.verify_ui_cycle_source(commit))
    with patch.object(packager, "identity", side_effect=lambda ref:
                      {**original_identity(ref), "tree": "0"*40} if ref == parent else original_identity(ref)):
        reject(lambda: packager.verify_ui_cycle_source(commit))
    # The historic pin rejects this distinct approved artificial input. The
    # definitive branch accepts it through the same independent input checks.
    alternate = out / "different-artificial-definitive.json"
    params = alternate, digest(alternate.read_bytes())
    reject(lambda: packager.inventory(commit, tree, False, operational.DEFINITIVE, alternate, "0"*64))
    packager.inventory(commit, tree, False, operational.DEFINITIVE, *params)
    print("PASS | 2.0.1 rejects wrong parent/tree/scope/mode and requires the approved input digest", flush=True)


def verify_stable_201_deliveries(commit, tree, out, definition, params, first, second):
    original_identity = packager.identity
    profile = operational.DEFINITIVE
    for name, old_commit, old_tree, pins in (
        ("r07", packager.UI_STABLE_COMMIT, packager.UI_STABLE_TREE, R07_DEFINITIVE_DIGESTS),
        ("q04", packager.STABLE_201_PARENT, packager.STABLE_201_PARENT_TREE, Q04_DEFINITIVE_DIGESTS),
    ):
        previous = out / f"{name}-{profile}"
        with patch.object(packager, "identity", side_effect=lambda ref:
                          original_identity(old_commit if ref == "HEAD" else ref)):
            packager.build(old_commit, old_tree, previous, False, profile, *params)
        for product, pin in pins.items():
            assert digest((previous / product).read_bytes()) == pin, product
        verify_payload(previous, old_commit, old_tree, definition)
    target = definition.site, definition.project_id, definition.origin
    report = out / "verificatore-po-lab.json"
    subprocess.run([
        sys.executable, "-B", "ci/verify_po_201.py",
        "--commit", commit, "--tree", tree, "--artifact", str(first), "--second-artifact", str(second),
        "--profile-input", str(params[0]), "--profile-input-sha256", params[1],
        "--expected-site", target[0], "--expected-project", target[1], "--expected-origin", target[2],
        "--report", str(report),
    ], cwd=ROOT, timeout=60, check=True)
    assert json.loads(report.read_bytes())["status"] == "PASS"
    reject(lambda: verify_po(commit, tree, first, second, *params, ("unexpected-target", *target[1:])))
    reject(lambda: verify_po(commit, tree, first, first, *params, target))
    path = second / "PAYLOAD-MANIFEST.json"
    original = path.read_bytes()
    try:
        path.write_bytes(packager.json_bytes({**json.loads(original), "release_eligible": True}))
        reject(lambda: verify_po(commit, tree, first, second, *params, target))
    finally:
        path.write_bytes(original)
    print("PASS | R07 and Q04 definitive artificial references, offline PO verifier and rejection of altered delivery", flush=True)


def run(out, staging_reference=None):
    commit, tree = packager.git("rev-parse", "HEAD", "HEAD^{tree}").decode().splitlines()
    out.mkdir(parents=True, exist_ok=False)
    prepared = prepare_inputs(out)
    verify_release_metadata(commit)
    with patch.object(phase, "read_attested_master", side_effect=AssertionError("Unexpected Hosting access")):
        verify_input_rejections(commit, tree, out, prepared)
        verify_policy_rejections(commit, tree, out, prepared[operational.PROFILE][1])
        stable_201 = packager.is_q04_source(commit) and packager.is_stable_201_source(commit)
        if stable_201:
            verify_stable_201_gate(commit, tree, out, prepared)
        else:
            verify_ui_rejections(commit, tree, out, prepared)
        names = Q04_ZIP_NAMES if packager.is_q04_source(commit) else UI_ZIP_NAMES if packager.is_ui_cycle_source(commit) else STABLE_ZIP_NAMES
        for profile, (_, params) in prepared.items():
            definition = operational.load_input(profile, *params, ROOT)
            verify_binding_scan(definition)
            verify_historical_definitive(out, definition, params)
            if packager.is_q04_source(commit):
                verify_qualified_ui_definitive(out, definition, params)
            first, second = out / f"{profile}-first", out / f"{profile}-second"
            for directory in (first, second):
                packager.build(commit, tree, directory, False, profile, *params)
            stable_definitive = stable_201 and profile == operational.DEFINITIVE
            archive_name = "NIGHTMARES-2.0.1-STABLE-DEFINITIVE.zip" if stable_definitive else names[profile]
            for name in (*PRODUCTS, archive_name):
                assert (first / name).read_bytes() == (second / name).read_bytes(), name
            verify_payload(first, commit, tree, definition)
            verify_runtime(first, definition)
            if stable_definitive:
                verify_stable_201_deliveries(commit, tree, out, definition, params, first, second)
        verify_updated_synthetic_zip(commit, tree, "firebase-emulator-loopback")
        verify_updated_synthetic_zip(commit, tree, phase.PROFILE)
        verify_historical_rollback()
    if staging_reference is not None:
        verify_staging_reference(staging_reference)
    print("PASS | both definitive profile paths with artificial inputs, pinned runtime and deterministic offline packaging")
    print("PASS | historical artificial definitive artifacts, loopback and staging-fixture ZIP bytes and exact deterministic Stable delta")
    print("PASS | historical staging ZIP bytes" if staging_reference is not None else
          "N/T | historical staging ZIP requires the local pinned reference")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--staging-reference", type=Path)
    args = parser.parse_args()
    run(args.out, args.staging_reference)
