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
from threading import Thread
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler, Request
from zipfile import ZipFile

from common import ROOT, git
from package_rc import MASTER, PLAYER, blob, is_stable_source
from test_operational_package import cache_base, verify_projected_cache, verify_wip_projection
from phase_a_profile import HOSTING_TARGET, ORIGIN, PREFIX, PROFILE, STAGE_ORIGIN, STAGING

HISTORICAL_ZIP_NAME = "NIGHTMARES-1.9.0-CANDIDATE-STAGING-FIXTURE.zip"
STABLE_ZIP_NAME = "NIGHTMARES-2.0.0-STABLE-STAGING-FIXTURE.zip"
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
    name = STABLE_ZIP_NAME if stable else HISTORICAL_ZIP_NAME
    manifest = json.loads((first/"PAYLOAD-MANIFEST.json").read_bytes())
    assert manifest["release"] == ("2.0.0 Stable" if stable else "1.9.0 Candidate")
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
            label = "200-staging-fixture" if stable else "190-phase-a-staging-fixture"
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
    stable = is_stable_source(commit)
    name = "NIGHTMARES-2.0.0-STABLE-STAGING.zip" if stable else "NIGHTMARES-1.9.0-CANDIDATE-STAGING.zip"
    config_name = "firebase-hosting-config.json"
    products = (name, config_name, *PRODUCTS)
    for entry in products:
        assert (first/entry).read_bytes() == (second/entry).read_bytes(), entry
    manifest = json.loads((first/"PAYLOAD-MANIFEST.json").read_bytes())
    assert (manifest["profile"], manifest["commit"], manifest["tree"]) == (STAGING,commit,tree)
    assert manifest["staging_origin"] == STAGE_ORIGIN and manifest["release_eligible"] is False
    assert manifest["release"] == ("2.0.0 Stable" if stable else "1.9.0 Candidate")
    assert set(manifest["archives"]) == {name, "artifact.tar"}
    assert manifest["hosting_target_reference"] == HOSTING_TARGET and manifest["public_root"] == "excluded"
    config = (first/config_name).read_bytes()
    assert manifest["hosting_config"] == {"path":config_name,"sha256":digest(config)}
    assert json.loads(config) == {"hosting":{"site":HOSTING_TARGET,"public":"payload","ignore":[],"redirects":[],"rewrites":[]}}
    payload = (first/name).read_bytes()
    assert manifest["archives"][name] == {"bytes":len(payload),"sha256":digest(payload)}
    with ZipFile(io.BytesIO(payload)) as zipped:
        assert zipped.namelist() == [row["path"] for row in manifest["files"]] and len(zipped.namelist()) == (74 if stable else 72)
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
            label = "200-staging" if stable else "190-phase-a-staging"
            verify_projected_cache(zipped.read(scope + "sw.js"), role, base, label)
            page = zipped.read(scope+"index.html")
            assert HOSTING_TARGET.encode() in page and b"nightmares-companion-default-rtdb" not in page
        test_serving(first/"payload", manifest)
    print("PASS | Two verified Firebase Hosting staging builds with attested role, no Auth use and exact serving", flush=True)


def run(out, with_staging=False):
    out.mkdir(parents=True)
    commit, tree = git("rev-parse", "HEAD", "HEAD^{tree}").decode().splitlines()
    command = [sys.executable, "-B", str(ROOT/"ci/package_rc.py"), "--commit", commit, "--tree", tree, "--profile", PROFILE]
    for name in ("first", "second"):
        subprocess.run([*command, "--out", str(out/name)], cwd=ROOT, timeout=60, check=True)
    first, second = out/"first", out/"second"
    name = STABLE_ZIP_NAME if is_stable_source(commit) else HISTORICAL_ZIP_NAME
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
    (out/"phase-a-result.json").write_text(json.dumps({
        "status":"PASS", "PASS":5 if with_staging else 4,
        "profiles_used":[PROFILE,STAGING] if with_staging else [PROFILE], "auth_performed":False,
        "staging_deployment_performed":False, "commit":commit, "tree":tree,
        "http_exclusions":len(EXCLUDED), "files":len(manifest["files"]),
    },indent=2)+"\n",encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",required=True,type=Path)
    parser.add_argument("--with-staging", action="store_true")
    args = parser.parse_args()
    run(args.out, args.with_staging)
