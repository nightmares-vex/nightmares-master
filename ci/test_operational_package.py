"""Offline synthetic qualification for the definitive Hosting fixture."""
import argparse
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from unittest.mock import patch
from zipfile import ZipFile

import package_rc as packager
import operational_profile as operational
import phase_a_profile as phase
from common import FIXTURES, ROOT
from project_deployment import script_hash


ZIP_NAMES = {operational.PROFILE: "NIGHTMARES-1.9.5-DEFINITIVE-FIXTURE.zip",
             operational.DEFINITIVE: "NIGHTMARES-1.9.5-DEFINITIVE.zip"}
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


def verify_payload(directory, commit, tree, definition):
    manifest = json.loads((directory / "PAYLOAD-MANIFEST.json").read_bytes())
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
    assert len(rows) == 72 and len({row["path"] for row in rows}) == 72
    assert {row["path"] for row in rows if row["projection"] == definition.profile} == projections
    assert sum(row["projection"] == "git-blob" for row in rows) == 61
    with ZipFile(directory / ZIP_NAMES[definition.profile]) as archive:
        assert archive.namelist() == [row["path"] for row in rows]
        for row in rows:
            path = row["path"]
            value = archive.read(path)
            assert path.startswith(phase.PREFIX) and digest(value) == row["sha256"]
            assert value == (directory / "payload" / path).read_bytes()
            if row["projection"] == "git-blob":
                assert value == packager.blob(operational.QUALIFIED_COMMIT, path.removeprefix(phase.PREFIX))
        for role in (packager.MASTER, packager.PLAYER):
            folder = phase.PREFIX + role + "/"
            metadata = json.loads(archive.read(folder + "manifest.webmanifest"))
            assert (metadata["id"], metadata["scope"], metadata["start_url"]) == ("./", "./", "./index.html")
            label = b"195-definitive-fixture" if definition.fixture_only else b"195-definitive"
            assert label in archive.read(folder + "sw.js")
            assert definition.database_url.encode() in archive.read(folder + "index.html")
        player = archive.read(phase.PREFIX + phase.PLAYER_HTML).decode()
        assert "const STORAGE_PREFIX='twotn-player-definitive:';" in player
        assert "?'definitive':null" in player
        assert "loopback&&localPath" not in player and "const environment='standard';" in player
        assert player.count(script_hash(player)) == 1
        master = archive.read(phase.PREFIX + phase.MASTER_CLOUD)
        assert b"currentUser?.uid === masterUid && navigator.onLine" in master
        assert b"if(!ready()||suspended)" in master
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


def verify_reference_zip(commit, tree, profile):
    files, *_ = packager.inventory(commit, tree, False, profile)
    prefix = "" if profile == "firebase-emulator-loopback" else phase.PREFIX
    zipped, _ = packager.archives({prefix + path: data for path, data in files.items()})
    assert digest(zipped) == REFERENCE_ZIPS[profile], profile


def verify_staging_reference(commit, tree, reference):
    assert digest(reference.read_bytes()) == REFERENCE_ZIPS[phase.STAGING]
    with ZipFile(reference) as archive:
        config = archive.read(phase.PREFIX + phase.CONFIG)
    assignments = re.findall(rb"masterUid\s*=\s*['\"]([A-Za-z0-9]{28})['\"]", config)
    assert len(assignments) == 1 and digest(assignments[0]) == phase.STAGE_POLICY["master_uid_sha256"]
    with patch.object(phase, "read_attested_master", return_value=assignments[0].decode("ascii")):
        verify_reference_zip(commit, tree, phase.STAGING)


def run(out, staging_reference=None):
    commit, tree = packager.git("rev-parse", "HEAD", "HEAD^{tree}").decode().splitlines()
    out.mkdir(parents=True, exist_ok=False)
    prepared = prepare_inputs(out)
    with patch.object(phase, "read_attested_master", side_effect=AssertionError("Unexpected Hosting access")):
        verify_input_rejections(commit, tree, out, prepared)
        verify_policy_rejections(commit, tree, out, prepared[operational.PROFILE][1])
        for profile, (_, params) in prepared.items():
            definition = operational.load_input(profile, *params, ROOT)
            verify_binding_scan(definition)
            first, second = out / f"{profile}-first", out / f"{profile}-second"
            for directory in (first, second):
                packager.build(commit, tree, directory, False, profile, *params)
            for name in (*PRODUCTS, ZIP_NAMES[profile]):
                assert (first / name).read_bytes() == (second / name).read_bytes(), name
            verify_payload(first, commit, tree, definition)
            verify_runtime(first, definition)
        verify_reference_zip(commit, tree, "firebase-emulator-loopback")
        verify_reference_zip(commit, tree, phase.PROFILE)
    if staging_reference is not None:
        verify_staging_reference(commit, tree, staging_reference)
    print("PASS | both definitive profile paths with artificial inputs, pinned runtime and deterministic offline packaging")
    print("PASS | historical loopback and staging-fixture ZIP bytes")
    print("PASS | historical staging ZIP bytes" if staging_reference is not None else
          "N/T | historical staging ZIP requires the local pinned reference")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--staging-reference", type=Path)
    args = parser.parse_args()
    run(args.out, args.staging_reference)
