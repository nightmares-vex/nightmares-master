"""Qualify the isolated Phase A staging layout with artificial profile data."""
import argparse
from functools import partial
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
from unittest.mock import patch
from threading import Thread
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler, Request
from zipfile import ZipFile

from common import ROOT, git
import package_rc as packager
from package_rc import MASTER, PLAYER, blob, is_stable_source, is_ui_cycle_source, is_q04_source
from test_operational_package import cache_base, verify_projected_cache, verify_wip_projection
from phase_a_profile import HOSTING_TARGET, ORIGIN, PREFIX, PROFILE, STAGE_ORIGIN, STAGING

HISTORICAL_ZIP_NAME = "NIGHTMARES-1.9.0-CANDIDATE-STAGING-FIXTURE.zip"
STABLE_ZIP_NAME = "NIGHTMARES-2.0.0-STABLE-STAGING-FIXTURE.zip"
UI_FIXTURE_ZIP_NAME = "NIGHTMARES-2.0.1-UI-CYCLE-01-STAGING-FIXTURE.zip"
UI_STAGE_ZIP_NAME = "NIGHTMARES-2.0.1-UI-CYCLE-01-STAGING.zip"
UI_RELEASE = "2.0.1 UI Cycle 01 Candidate"
Q04_FIXTURE_ZIP_NAME = "NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-STAGING-FIXTURE.zip"
Q04_STAGE_ZIP_NAME = "NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-STAGING.zip"
Q04_RELEASE = "2.0.1 UI Cycle 01 Q04 Candidate"
UI_STAGE_PINS = {
    UI_STAGE_ZIP_NAME: "ed8b537be800fdd1e29833b62b29bb6d3cb6fb1de186b9ae46b7ab1ecf5cc82b",
    "artifact.tar": "16e984acbe27927db53979d6a0d9e6e43f2d3985b8068c3ff247daf5f5230d2f",
    "PAYLOAD-MANIFEST.json": "a07f9fbd8322025e222338afc9bfef4740d51ef59852bb2ceda1217a651cb8d1",
    "PAYLOAD-SHA256SUMS.txt": "9ba78d6e32257abefe7b34d10f24abefd03373c73c5e96826156d23e2abef23f",
    "firebase-hosting-config.json": "a7a6681eebe2427e249256fc429d0400b6892d769c84aa7b4f70e411bf3941e8",
}
UI_FIXTURE_PINS = {
    UI_FIXTURE_ZIP_NAME: "ad5704355205009965f48a9799414ba2cb1f805420178d345357acdc3254fd28",
    "artifact.tar": "74706d75350618714710e102dcd62a77b7bcf466dc4c8033aad4e0c6dd113633",
    "PAYLOAD-MANIFEST.json": "94f8136a80e5be77f8e16159759079f3502f2f07b703a037484231e2e297bb24",
    "PAYLOAD-SHA256SUMS.txt": "84b167f685a004fdffac854648a9e409aaf764dbe36f9e4362d4478b8f26361e",
}
R07_STAGE_ZIP_SHA256 = "c247509779b2108715795a3592d6da09b57149926e0ff7cc4918268b86e34a91"
R07_STAGE_MANIFEST_SHA256 = "82dafdf7339f1a7d26c969ec1dc5f1c7a8cbf37ecb4f5e6373d53f0286c0dbe2"
R07_STAGE_TAR_SHA256 = "bd94d5d224f549d1d49359ec3e8dfb106636f1533fc582b2b1619ddb16d2d2af"
R07_STAGE_CONFIG_SHA256 = "a7a6681eebe2427e249256fc429d0400b6892d769c84aa7b4f70e411bf3941e8"
PRODUCTS = ("artifact.tar", "PAYLOAD-MANIFEST.json", "PAYLOAD-SHA256SUMS.txt")
EXCLUDED = ("", PREFIX, PREFIX + "index.html", PREFIX + "README.md",
            PREFIX + "docs/M012.1/M012.1-PRODUCTION-PACKAGING-ARCHITECTURE.md",
            PREFIX + "ci/test_evidence_integrity.py", PREFIX + "ci/firebase/fixture-manifest.json",
            PREFIX + "alpha-020-b06d2-rc/index.html", PREFIX + "alpha-020-b06d3-rc/index.html",
            PREFIX + "player-050-rules-rc/backup.json", PREFIX + "tools/Invoke-PoReleasePlan.ps1",
            "__nightmares-local/profile.mjs", "__/firebase/init.json", "PAYLOAD-MANIFEST.json")


class PayloadHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      ".mjs": "text/javascript", ".js": "text/javascript",
                      ".webmanifest": "application/manifest+json"}

    def log_message(self, *_):
        pass

    def list_directory(self, path):
        self.send_error(404)
        return None


def digest(data):
    return sha256(data).hexdigest()


def read_http(base, name, method):
    opener = build_opener(ProxyHandler({}))
    try:
        with opener.open(Request(base + name, method=method), timeout=5) as response:
            return response.status, response.headers.get_content_type(), response.read()
    except HTTPError as error:
        return error.code, error.headers.get_content_type(), b""


def test_serving(directory, manifest):
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(PayloadHandler, directory=directory)) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{server.server_port}/"
            for row in manifest["files"]:
                status, mime, served = read_http(base, row["path"], "GET")
                assert status == 200 and len(served) == row["bytes"] and digest(served) == row["sha256"], row["path"]
                extension = Path(row["path"]).suffix
                if extension in PayloadHandler.extensions_map:
                    assert mime == PayloadHandler.extensions_map[extension], row["path"]
            for entrypoint in manifest["entrypoints"]:
                assert read_http(base, entrypoint.removesuffix("index.html"), "HEAD")[0] == 200
            assert all(read_http(base, path, "HEAD")[0] == 404 for path in EXCLUDED)
        finally:
            server.shutdown()
            thread.join()


def test_payload(first, tree, commit):
    stable = is_stable_source(commit)
    ui_cycle = is_ui_cycle_source(commit)
    q04 = is_q04_source(commit)
    name = Q04_FIXTURE_ZIP_NAME if q04 else UI_FIXTURE_ZIP_NAME if ui_cycle else STABLE_ZIP_NAME if stable else HISTORICAL_ZIP_NAME
    manifest = json.loads((first/"PAYLOAD-MANIFEST.json").read_bytes())
    assert manifest["release"] == (Q04_RELEASE if q04 else UI_RELEASE if ui_cycle else "2.0.0 Stable" if stable else "1.9.0 Candidate")
    assert set(manifest["archives"]) == {name, "artifact.tar"}
    assert (manifest["commit"], manifest["tree"], manifest["profile"]) == (commit, tree, PROFILE)
    assert manifest["release_eligible"] is False and manifest["firebase_auth_enabled"] is False
    assert manifest["public_root"] == "excluded" and manifest["fixture_origin"] == ORIGIN
    assert manifest["laboratory_path_requirements"] == []
    regular = [item["path"] for item in manifest["files"]]
    assert len(regular) == len(set(regular)) == (74 if stable else 72)
    assert all(path.startswith(PREFIX) for path in regular)
    assert PREFIX + MASTER + "/js/backup-manifest.mjs" in regular

    fixture_zip = (first/name).read_bytes()
    fixture_tar = (first/"artifact.tar").read_bytes()
    for archive_name, data in ((name, fixture_zip), ("artifact.tar", fixture_tar)):
        assert manifest["archives"][archive_name] == {"bytes": len(data), "sha256": digest(data)}
    with ZipFile(io.BytesIO(fixture_zip)) as zipped, tarfile.open(fileobj=io.BytesIO(fixture_tar)) as archived:
        assert zipped.namelist() == archived.getnames() == regular and zipped.testzip() is None
        for row, member in zip(manifest["files"], archived, strict=True):
            path = row["path"]
            data = zipped.read(path)
            assert member.isfile() and member.name == path and member.mode == 0o644
            assert archived.extractfile(member).read() == data == (first/"payload"/path).read_bytes()
            assert digest(data) == row["sha256"]
            if Path(path).suffix not in {".png", ".md"}:
                assert not re.search(rb"nightmares-companion-(?:default|firebase)|nightmares-companion\.firebaseapp|"
                                     rb"nightmares-06d3-m0051-stage|https://www\.gstatic|identitytoolkit\.googleapis|"
                                     rb"securetoken\.googleapis|AIza[\w-]{35}", data), path
        for role in (MASTER, PLAYER):
            app = PREFIX + role + "/"
            for name in ("manifest.webmanifest", "icon-192.png", "icon-512.png"):
                assert zipped.read(app + name) == blob(commit, role + "/" + name)
            assert b"connect-src 'self'" in zipped.read(app + "index.html")
            base = cache_base(blob(commit, f"{role}/sw.js"), role)
            label = "201-ui-cycle-01-q04-staging-fixture" if q04 else "201-ui-cycle-01-staging-fixture" if ui_cycle else "200-staging-fixture" if stable else "190-phase-a-staging-fixture"
            verify_projected_cache(zipped.read(app + "sw.js"), role, base, label)
        config = zipped.read(PREFIX + "alpha-020-b06d2-rc/js/firebase-config.js")
        assert b"phase-a-staging-fixture" in config and b"apiKey" not in config
        deploy = zipped.read(PREFIX + PLAYER + "/deployment.mjs")
        assert ORIGIN.encode() in deploy and b"FIREBASE_AUTH_PENDING_PHASE_A" in deploy
        if stable:
            verify_wip_projection(deploy, True)
        assert b"export const loadCompanionSdk = unavailable;" in deploy
    return manifest


def test_staging(out, commit, tree):
    command = [sys.executable, "-B", str(ROOT/"ci/package_rc.py"), "--commit", commit, "--tree", tree, "--profile", STAGING]
    first, second = out/"staging-first", out/"staging-second"
    for target in (first, second):
        subprocess.run([*command, "--out", str(target)], cwd=ROOT, timeout=70, check=True)
    verify_staging_pair(first, second, commit, tree)
    print("PASS | Two verified Firebase Hosting staging builds with attested role, no Auth use and exact serving", flush=True)


def verify_staging_pair(first, second, commit, tree):
    stable = is_stable_source(commit)
    ui_cycle = is_ui_cycle_source(commit)
    q04 = is_q04_source(commit)
    name = Q04_STAGE_ZIP_NAME if q04 else UI_STAGE_ZIP_NAME if ui_cycle else "NIGHTMARES-2.0.0-STABLE-STAGING.zip" if stable else "NIGHTMARES-1.9.0-CANDIDATE-STAGING.zip"
    config_name = "firebase-hosting-config.json"
    products = (name, config_name, *PRODUCTS)
    for entry in products:
        assert (first/entry).read_bytes() == (second/entry).read_bytes(), entry
    manifest = json.loads((first/"PAYLOAD-MANIFEST.json").read_bytes())
    assert (manifest["profile"], manifest["commit"], manifest["tree"]) == (STAGING,commit,tree)
    assert manifest["staging_origin"] == STAGE_ORIGIN and manifest["release_eligible"] is False
    assert manifest["release"] == (Q04_RELEASE if q04 else UI_RELEASE if ui_cycle else "2.0.0 Stable" if stable else "1.9.0 Candidate")
    assert set(manifest["archives"]) == {name, "artifact.tar"}
    assert manifest["hosting_target_reference"] == HOSTING_TARGET and manifest["public_root"] == "excluded"
    config = (first/config_name).read_bytes()
    assert manifest["hosting_config"] == {"path":config_name,"sha256":digest(config)}
    assert json.loads(config) == {"hosting":{"site":HOSTING_TARGET,"public":"payload","ignore":[],"redirects":[],"rewrites":[]}}
    payload = (first/name).read_bytes()
    assert manifest["archives"][name] == {"bytes":len(payload),"sha256":digest(payload)}
    tar = (first/"artifact.tar").read_bytes()
    assert manifest["archives"]["artifact.tar"] == {"bytes":len(tar), "sha256":digest(tar)}
    with ZipFile(io.BytesIO(payload)) as zipped, tarfile.open(fileobj=io.BytesIO(tar)) as archived:
        assert zipped.namelist() == archived.getnames() == [row["path"] for row in manifest["files"]]
        assert len(zipped.namelist()) == (74 if stable else 72) and zipped.testzip() is None
        for row, member in zip(manifest["files"], archived, strict=True):
            path = row["path"]
            data = zipped.read(path)
            assert member.isfile() and member.name == path and member.mode == 0o644
            assert data == archived.extractfile(member).read() == (first/"payload"/path).read_bytes()
            assert len(data) == row["bytes"] and digest(data) == row["sha256"]
        assert config_name not in zipped.namelist()
        if stable:
            deploy = zipped.read(PREFIX + PLAYER + "/deployment.mjs")
            verify_wip_projection(deploy, True)
        transport = zipped.read(PREFIX + "alpha-020-b06d2-rc/js/firebase-config.js")
        assert b"/__/firebase/init.json" in transport and b"credentials: 'omit'" in transport
        assert b"redirect: 'error'" in transport and b"cache: 'no-store'" in transport
        for role in (MASTER,PLAYER):
            scope = PREFIX + role + "/"
            for filename in ("manifest.webmanifest","icon-192.png","icon-512.png"):
                original = f"{role}/{filename}"
                assert zipped.read(scope + filename) == blob(commit,original),original
            base = cache_base(blob(commit, f"{role}/sw.js"), role)
            label = "201-ui-cycle-01-q04-staging" if q04 else "201-ui-cycle-01-staging" if ui_cycle else "200-staging" if stable else "190-phase-a-staging"
            verify_projected_cache(zipped.read(scope + "sw.js"), role, base, label)
            page = zipped.read(scope+"index.html")
            assert HOSTING_TARGET.encode() in page and b"nightmares-companion-default-rtdb" not in page
        test_serving(first/"payload", manifest)



def verify_ui_staging_reference(out, commit, tree, reference, q04_reference=False):
    assert is_ui_cycle_source(commit), "UI Cycle 01 reference test requires the qualified UI branch"
    q04 = is_q04_source(commit)
    if q04_reference:
        assert q04, "Q04 reference test requires the Q04 qualification"
        previous_commit, previous_tree = packager.UI_QUALIFIED_COMMIT, packager.UI_QUALIFIED_TREE
        previous_zip, pins = UI_STAGE_ZIP_NAME, UI_STAGE_PINS
        previous, fixture = out/"ui-staging-offline", out/"ui-staging-fixture"
        first, second = out/"q04-staging-offline-first", out/"q04-staging-offline-second"
    else:
        previous_commit, previous_tree = packager.UI_STABLE_COMMIT, packager.UI_STABLE_TREE
        previous_zip = "NIGHTMARES-2.0.0-STABLE-STAGING.zip"
        pins = {previous_zip:R07_STAGE_ZIP_SHA256, "PAYLOAD-MANIFEST.json":R07_STAGE_MANIFEST_SHA256,
                "artifact.tar":R07_STAGE_TAR_SHA256, "firebase-hosting-config.json":R07_STAGE_CONFIG_SHA256}
        previous, fixture = out/"r07-staging-offline", out/"r07-staging-fixture"
        first, second = out/"ui-staging-offline-first", out/"ui-staging-offline-second"
    # Exact local attested archive supplies the synthetic role binding. Only
    # the test replaces the network read; the operational preflight is unchanged.
    reference_bytes = reference.read_bytes()
    assert digest(reference_bytes) == pins[previous_zip]
    with ZipFile(io.BytesIO(reference_bytes)) as archive:
        config = archive.read(PREFIX + packager.CONFIG)
        bindings = re.findall(rb"masterUid\s*=\s*['\"]([A-Za-z0-9]{28})['\"]", config)
        assert len(bindings) == 1
        assert digest(bindings[0]) == packager.phase_a_profile.STAGE_POLICY["master_uid_sha256"]
    original_identity = packager.identity
    with patch.object(packager.phase_a_profile, "read_attested_master", return_value=bindings[0].decode("ascii")):
        with patch.object(packager, "identity", side_effect=lambda ref:
                          original_identity(previous_commit if ref == "HEAD" else ref)):
            packager.build(previous_commit, previous_tree, previous, False, STAGING)
            packager.build(previous_commit, previous_tree, fixture, False, PROFILE)
        assert (previous/previous_zip).read_bytes() == reference_bytes
        for filename, pin in pins.items():
            assert digest((previous/filename).read_bytes()) == pin, filename
        if q04_reference:
            for filename, pin in UI_FIXTURE_PINS.items():
                assert digest((fixture/filename).read_bytes()) == pin, filename
        for directory in (first, second):
            packager.build(commit, tree, directory, False, STAGING)
        verify_staging_pair(first, second, commit, tree)
    before = json.loads((previous/"PAYLOAD-MANIFEST.json").read_bytes())
    after = json.loads((first/"PAYLOAD-MANIFEST.json").read_bytes())
    old = {row["path"]:row["sha256"] for row in before["files"]}
    new = {row["path"]:row["sha256"] for row in after["files"]}
    assert old.keys() == new.keys()
    expected = {f"{MASTER}/sw.js", f"{PLAYER}/sw.js"}
    if q04_reference:
        expected |= set(packager.Q04_RUNTIME_BLOBS) | {f"{MASTER}/index.html"}
    else:
        expected |= set(packager.UI_RUNTIME_BLOBS)
        if q04:
            expected |= set(packager.Q04_RUNTIME_BLOBS)
    assert {path.removeprefix(PREFIX) for path in old if old[path] != new[path]} == expected
    assert (previous/"firebase-hosting-config.json").read_bytes() == (first/"firebase-hosting-config.json").read_bytes()
    # Release label and inline CSP projection must remain consistent.
    with ZipFile(first/(Q04_STAGE_ZIP_NAME if q04 else UI_STAGE_ZIP_NAME)) as archive:
        for role in (MASTER, PLAYER):
            page = archive.read(PREFIX + role + "/index.html").decode()
            assert (Q04_RELEASE if q04 else UI_RELEASE) in page
            if q04_reference:
                prior_page = (previous/"payload"/PREFIX/role/"index.html").read_text(encoding="utf-8")
                def csp(html):
                    return re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)"', html).group(1)
                if role == PLAYER:
                    assert prior_page.count(packager.script_hash(prior_page)) == 1
                    assert csp(prior_page).replace(packager.script_hash(prior_page), "hash") == csp(page).replace(packager.script_hash(page), "hash")
                else:
                    assert csp(prior_page) == csp(page)
            if role == PLAYER:
                assert page.count(packager.script_hash(page)) == 1
                assert "const STORAGE_PREFIX='twotn-player-m0051-staging:';" in page
            assert b"nightmares-companion-default-rtdb" not in archive.read(PREFIX + role + "/index.html")
    print(f"PASS | {'Q01' if q04_reference else 'R07'} staging reference byte-identical; candidate deterministic, {len(expected)} exact payload deltas, no live access", flush=True)


def run(out, with_staging=False, ui_cycle_reference=None, q04_reference=None):
    out.mkdir(parents=True)
    commit, tree = git("rev-parse", "HEAD", "HEAD^{tree}").decode().splitlines()
    command = [sys.executable, "-B", str(ROOT/"ci/package_rc.py"), "--commit", commit, "--tree", tree, "--profile", PROFILE]
    for name in ("first", "second"):
        subprocess.run([*command, "--out", str(out/name)], cwd=ROOT, timeout=60, check=True)
    first, second = out/"first", out/"second"
    name = Q04_FIXTURE_ZIP_NAME if is_q04_source(commit) else UI_FIXTURE_ZIP_NAME if is_ui_cycle_source(commit) else STABLE_ZIP_NAME if is_stable_source(commit) else HISTORICAL_ZIP_NAME
    for entry in (name, *PRODUCTS):
        assert (first/entry).read_bytes() == (second/entry).read_bytes()
    print("PASS | Two independent fixture staging materializations", flush=True)
    manifest = test_payload(first, tree, commit)
    print("PASS | Regular inventory, isolated transport, scoped CSP and byte-identical PWA metadata/icons", flush=True)
    test_serving(first/"payload", manifest)
    print(f"PASS | All payload bytes and {len(EXCLUDED)} HTTP exclusions in the full materialization", flush=True)
    for extra in (("--profile", "staging"), ("--rollback",), ("--tree", "0"*40)):
        result = subprocess.run([*command, "--out", str(out/"refused"), *extra], cwd=ROOT,
                                timeout=60, capture_output=True)
        assert result.returncode != 0 and not (out/"refused").exists(), extra
    print("PASS | Unknown profile, fixture rollback and wrong tree refused", flush=True)
    if with_staging:
        test_staging(out,commit,tree)
    if ui_cycle_reference is not None:
        verify_ui_staging_reference(out,commit,tree,ui_cycle_reference)
    if q04_reference is not None:
        verify_ui_staging_reference(out,commit,tree,q04_reference,q04_reference=True)
    reference_count = int(ui_cycle_reference is not None) + int(q04_reference is not None)
    (out/"phase-a-result.json").write_text(json.dumps({
        "status":"PASS", "PASS":4 + int(with_staging) + reference_count,
        "profiles_used":[PROFILE,STAGING] if with_staging or reference_count else [PROFILE],
        **({"staging_mode":"offline-attested-reference"} if reference_count else {}),
        "auth_performed":False,
        "staging_deployment_performed":False, "commit":commit, "tree":tree,
        "http_exclusions":len(EXCLUDED), "files":len(manifest["files"]),
    },indent=2)+"\n",encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",required=True,type=Path)
    parser.add_argument("--with-staging", action="store_true")
    parser.add_argument("--ui-cycle-reference", type=Path,
                        help="Exact local R07-C Hosting ZIP for offline UI Cycle 01 staging-shape qualification")
    parser.add_argument("--q04-staging-reference", type=Path,
                        help="Exact local Q01 Hosting ZIP for offline Q04 staging-shape qualification")
    args = parser.parse_args()
    if args.with_staging and (args.ui_cycle_reference is not None or args.q04_staging_reference is not None):
        parser.error("Choose either live staging materialization or offline reference qualification")
    run(args.out, args.with_staging, args.ui_cycle_reference, args.q04_staging_reference)
