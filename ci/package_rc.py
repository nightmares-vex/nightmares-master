"""Build the default-deny Nightmares Pages qualification artifact from Git blobs."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import posixpath
import re
import sys
import tarfile
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from common import source_identity_mapping

sys.path.insert(0, str(Path(__file__).resolve().parent / "rules"))
from package_travel_release import HtmlAssets, IMPORTS, check, git, identity
from project_deployment import script_hash
from evidence_integrity import scan_text
import phase_a_profile
import operational_profile


POLICY = "ci/pages-payload.json"
FIXTURES = "ci/firebase/fixture-manifest.json"
MASTER = "alpha-050-rules-rc"
PLAYER = "player-050-rules-rc"
LEGACY = "alpha-020-b06d2-rc/js"
CONFIG = LEGACY + "/firebase-config.js"
BINDINGS = LEGACY + "/bindings.js"
DEPLOYMENT = PLAYER + "/deployment.mjs"
CONNECT = "connect-src 'self' http://127.0.0.1:9099 http://127.0.0.1:9000 ws://127.0.0.1:9000"
FORBIDDEN_PROFILE = re.compile(
    r"firebaseapp\.com|firebasedatabase\.app|mickylink7\.github\.io|nightmares-06d3-m0051-stage|"
    r"www\.gstatic\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com",
    re.I,
)
PROJECTION_PATHS = {
    CONFIG, BINDINGS, LEGACY + "/cloud-store.js", LEGACY + "/environment.js", DEPLOYMENT,
    *(f"{role}/{name}" for role in (MASTER, PLAYER) for name in ("index.html", "sw.js")),
}
SW_ASSETS = {
    MASTER: re.compile(r"(new Set\(\[)([^]]+)(\]\.map\()", re.S),
    PLAYER: re.compile(r"(const ASSETS=\[)([^]]+)(\];)", re.S),
}
LICENSES = {f"{MASTER}/{name}" for name in ("BESTIARIO-LICENZA.md", "OPEN-GAME-LICENSE.md")}
PIN = re.compile(r"[a-f0-9]{40}\Z")


def substitute(text, pattern, replacement):
    result, count = re.subn(pattern, replacement, text)
    check(count == 1, "Local profile projection no longer matches the source")
    return result


def blob(commit, path):
    return git("show", f"{commit}:{path}")


def sha(data):
    return sha256(data).hexdigest()


def json_bytes(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()


def project(path, raw, identities):
    if path == CONFIG:
        return (f"export const firebaseConfig = Object.freeze({{}});\n"
                f"export const masterUid = {json.dumps(identities['master'])};\n").encode()

    text = raw.decode("utf-8-sig")
    if path == BINDINGS:
        text = substitute(text, r"(const DEMO_UID\s*=\s*)'[A-Za-z0-9]{28}'", lambda match:
                          match[1] + repr(identities["reserved_player"]))
    elif path == f"{LEGACY}/cloud-store.js":
        text = substitute(text, r"(?m)^const base=.*\n", "")
        text = substitute(text, r"(?s)(export async function connect\([^)]*\)\{).*?\n\}",
                          r"\1throw Error('Profilo locale: connessione tramite emulatore richiesta');\n}")
        text = substitute(text, r"(?m)^ \}else if\(!config\|\|config\.projectId.*$",
                          " }else throw Error('Profilo locale: connessione tramite emulatore richiesta');")
    elif path == f"{LEGACY}/environment.js":
        text = substitute(text, r"(?m)^export const CLOUD_ORIGIN=.*\n", "")
        text = substitute(text, r"(?m)^ if\(loc\.origin===CLOUD_ORIGIN.*\n", "")
    elif path == DEPLOYMENT:
        text = substitute(text, r"(?s)export const DEPLOYMENT = Object\.freeze\(\{.*?\}\);",
                          "export const DEPLOYMENT = Object.freeze({name: 'local-emulator'});")
        text = substitute(text, r"(?m)^    if \(location\.origin === DEPLOYMENT\.origin.*\n", "")
        text = substitute(text, r"(?s)(export function assertFirebaseConfig\([^)]*\) \{).*?\n\}",
                          r"\1\n    throw Error('FIREBASE_LOCAL_PROFILE_REQUIRED');\n}")
        text = substitute(text, r"(?m)^const productionSdk = .*\n", "")
        text = substitute(text, r"(?m)^    const base = mode === 'emulator'.*$",
                          "    if (mode !== 'emulator') throw Error('FIREBASE_LOCAL_PROFILE_REQUIRED');\n"
                          "    const base = localRoot + 'sdk/';")
    elif path in {f"{MASTER}/index.html", f"{PLAYER}/index.html"}:
        text = substitute(text, r'connect-src [^";]+', CONNECT)
        text, count = re.subn(r" https://www\.gstatic\.com", "", text)
        check(count in {1, 2}, "Unexpected CDN in source CSP")
        if path.startswith(MASTER + "/"):
            if "manifest-src" not in text:  # Previous version, for local rollback only.
                text = substitute(text, r"img-src data:;",
                                  "img-src 'self' data:; manifest-src 'self'; worker-src 'self';")
        else:
            before = script_hash(text)
            check(text.count(before) == 1, "Player inline CSP hash differs")
            for field in ("staging", "deploymentOrigin"):
                text = substitute(text, rf"(?m)^  const {field}=.*\n", "")
            # The two production expressions form a single conditional branch.
            text = substitute(text, r"(?m)^    loopback&&localPath\?(\(environment.*\)):\n"
                              r"    location\.origin===deploymentOrigin.*?null;", r"    loopback&&localPath?\1:null;")
            text = text.replace(before, script_hash(text))
    return text.encode()


def relative_target(path, url):
    if not url or url.startswith(("data:", "#")):
        return None
    check(not re.match(r"[a-z]+:|/|\\", url, re.I) and not re.search(r"[?#%]", url),
          f"Nonlocal or ambiguous reference in {path}")
    return posixpath.normpath(posixpath.join(posixpath.dirname(path), url))


def references(path, data):
    if PurePosixPath(path).suffix not in {".js", ".mjs", ".html", ".css", ".webmanifest"}:
        return set()
    text = data.decode("utf-8-sig")
    urls = IMPORTS.findall(text)
    if path.endswith(".html"):
        parser = HtmlAssets()
        parser.feed(text)
        urls.extend(parser.urls)
        urls.extend(re.findall(r"serviceWorker\.register\(['\"](\.[^'\"]+)['\"]", text))
        urls.extend(re.findall(r"""<script\b[^>]*type="module"[^>]*src="([^"]+)" """.strip(), text))
    if path.endswith(".css"):
        urls.extend(re.findall(r"""url\(\s*['"]?([^'")]+)""", text))
    if path == f"{PLAYER}/campaign.mjs":
        prefix = re.search(r"const masterModules\s*=\s*'([^']+)'", text)[1]
        urls.extend(prefix + match for match in re.findall(r"import\(masterModules\s*\+\s*'([^']+)'\)", text))
    if path.endswith(".webmanifest"):
        doc = json.loads(text)
        check((doc["id"], doc["scope"], doc["start_url"]) == ("./", "./", "./index.html"),
              f"Manifest coordinates differ in {path}")
        urls += [doc["start_url"], *(icon["src"] for icon in doc["icons"])]
    if path.endswith("/sw.js"):
        folder = path.split("/")[0]
        match = SW_ASSETS[folder].search(text)
        check(match is not None, f"Service worker list missing in {path}")
        urls.extend(re.findall(r"'([^']+)'", match[2]))
    if path == f"{MASTER}/js/register-sw.js":
        check("navigator.serviceWorker.register('./sw.js')" in text, "Master worker registration differs")
        urls.append("../sw.js")
    return {target for url in urls if (target := relative_target(path, url)) is not None}


def static_closure(roots, edges):
    seen = set()
    pending = list(roots)
    while pending:
        path = pending.pop()
        if path not in seen:
            seen.add(path)
            pending.extend(edges[path] - seen)
    return seen


def project_worker(role, files, closure, label):
    path = f"{role}/sw.js"
    text = files[path].decode()
    cached = sorted(posixpath.relpath(name, role) for name in closure if name != path)
    text = substitute(text, SW_ASSETS[role],
                      lambda match: match[1] + ",".join(repr(name) for name in cached) + match[3])
    text = substitute(text, r"(const (?:CACHE|version)=(?:PREFIX|prefix)\+'[^']+)'",
                      lambda match: match[1] + "-local-" + label + "'")
    if role == PLAYER:
        text = substitute(text, r"\|\|!u\.href\.startsWith\(self\.registration\.scope\)\)return;",
                          ")return;")
        text = substitute(text, r"if\(r\.mode==='navigate'\)\{",
                          "if(r.mode==='navigate'){if(!u.href.startsWith(self.registration.scope))return;")
    return text.encode()


def inventory(commit, tree, rollback, profile, profile_input=None, profile_input_sha256=None):
    check(PIN.fullmatch(commit) and PIN.fullmatch(tree) and identity(commit) == {"commit": commit, "tree": tree},
          "Explicit Git commit or tree differs")
    actor = identity("HEAD")
    check(not git("status", "--porcelain=v1", "--untracked-files=all"), "Clean checkout required")
    policy_bytes = blob(actor["commit"], POLICY)
    policy = json.loads(policy_bytes)
    base = policy["approval_base"]
    check(identity(base["commit"]) == base, "Accepted baseline pin differs")
    git("merge-base", "--is-ancestor", base["commit"], actor["commit"])
    check({"commit": commit, "tree": tree} == (base if rollback else actor), "Checkout source pin differs")
    check(policy["schema"] == 1 and policy["profile"] == "firebase-emulator-loopback", "Local emulator policy differs")
    live = profile == phase_a_profile.STAGING
    staging = live or profile == phase_a_profile.PROFILE
    operational = profile in operational_profile.PROFILES
    check(staging or operational or profile == policy["profile"], "Unsupported profile")
    check(not ((staging or operational) and rollback), "Only the local emulator profile has a rollback build")
    definition = operational_profile.load_input(profile, profile_input, profile_input_sha256, Path(__file__).resolve().parents[1])
    if live:
        check(policy["hosting_staging"] == phase_a_profile.STAGE_POLICY, "Staging profile policy differs")
    elif staging:
        check(policy["staging_fixture"] == phase_a_profile.EXPECTED_POLICY, "Phase A fixture policy differs")
    if live or operational:
        projected_paths = phase_a_profile.STAGE_FILES
    elif staging:
        projected_paths = phase_a_profile.FILES
    else:
        projected_paths = PROJECTION_PATHS
    paths = policy["files"]
    check(paths == sorted(set(paths)) and len({path.casefold() for path in paths}) == len(paths), "Unsorted or ambiguous allowlist")
    check(set(policy["profile_files"]) == PROJECTION_PATHS, "Local profile projections differ")
    entries = [f"{folder}/index.html" for folder in (MASTER, PLAYER)]
    check(policy["entrypoints"] == entries, "Entry points differ")
    tree_rows = git("ls-tree", "-rz", commit).decode().split("\0")[:-1]
    tree_files = {}
    for entry in tree_rows:
        meta, name = entry.split("\t", 1)
        tree_files[name] = meta.split()
    check(projected_paths | LICENSES | set(entries) | {".nojekyll"} <= set(paths), "Required runtime files missing")
    check(all(path == ".nojekyll" or (re.fullmatch(r"[a-zA-Z0-9._/-]+", path)
              and all(part not in {"", ".", ".."} for part in path.split("/"))
              and path.startswith(tuple(prefix + "/" for prefix in (MASTER, PLAYER, LEGACY))))
              for path in paths), "Allowlist exceeds release paths")
    track = {path: tree_files.get(path, []) for path in paths}
    check(all(meta[:2] == ["100644", "blob"] for meta in track.values()), "Allowlist path missing or not a regular Git blob")
    fixture = json.loads(blob(commit, FIXTURES))
    ids = fixture["identities"]
    check(fixture["demo_project"] == "demo-nightmares-b06d2" and all(
        re.fullmatch(r"NightmaresCISynthetic[A-Za-z0-9]+", value) and len(value) == 28 for value in ids.values()),
        "Approved synthetic identity profile differs")
    if operational:
        operational_profile.validate_policy(policy.get("hosting_definitive_fixture"), ids)
        check(policy.get("hosting_definitive_external") == operational_profile.EXTERNAL_POLICY,
              "Definitive external input policy differs")
        qualified = operational_profile.QUALIFIED_COMMIT
        check(identity(qualified)["tree"] == operational_profile.QUALIFIED_TREE, "Qualified payload tree differs")
        previous_policy = json.loads(blob(qualified, POLICY))
        check({key: value for key, value in policy.items()
               if key not in {"hosting_definitive_fixture", "hosting_definitive_external"}} == previous_policy,
              "Qualified policy or allowlist differs")
        check(len(paths) == 72 and len(projected_paths) == 11, "Definitive fixture path count differs")
        check(git("ls-tree", "-rz", qualified, "--", *paths) == git("ls-tree", "-rz", commit, "--", *paths),
              "Qualified runtime source blobs or modes differ")
    if live:
        ids = {**ids, "master": phase_a_profile.read_attested_master()}
    files = {}
    for path in paths:
        raw = b"" if path == CONFIG else git("cat-file", "blob", track[path][2])
        if path not in projected_paths or path.endswith("/sw.js"):
            files[path] = raw
        elif operational:
            files[path] = operational_profile.project(path, raw, ids, definition)
        else:
            files[path] = phase_a_profile.project(path, raw, ids, live) if staging else project(path, raw, ids)
    edges = {path: references(path, files[path]) for path in paths}
    for path, used in edges.items():
        check(used <= files.keys(), f"Runtime references outside the allowlist: {path} -> {sorted(used - files.keys())}")
    role_closure = {}
    label = {
        phase_a_profile.STAGING: "190-phase-a-staging",
        phase_a_profile.PROFILE: "190-phase-a-staging-fixture",
        operational_profile.PROFILE: "195-definitive-fixture",
        operational_profile.DEFINITIVE: "195-definitive",
    }.get(profile, "080" if rollback else "190")
    for role, entry in zip((MASTER, PLAYER), entries):
        sw = f"{role}/sw.js"
        closure = static_closure((entry, sw), edges)
        role_closure[role] = sorted(closure)
        files[sw] = project_worker(role, files, closure, label)
        check(references(sw, files[sw]) <= files.keys(), "Precache closure differs")
    check(set(paths) == set().union(*role_closure.values(), LICENSES, {".nojekyll"}), "Unreferenced runtime paths in allowlist")
    protected_identities = tuple(source_identity_mapping())
    for path, data in files.items():
        if not path.endswith(".png"):
            if operational:
                scan_text(operational_profile.scan_input_binding(path, data, definition), path,
                          (*protected_identities, definition.master_uid))
                operational_profile.check_isolation(path, data, definition)
            else:
                scan_text(data, path, protected_identities)
                if live:
                    phase_a_profile.check_staging_isolation(path, data)
                else:
                    check(not FORBIDDEN_PROFILE.search(data.decode("utf-8-sig")), f"Operational profile in {path}")
    return files, track, policy, sha(policy_bytes), role_closure, len(tree_files) - len(files), projected_paths, definition


def archives(files):
    zip_buffer, tar_buffer = BytesIO(), BytesIO()
    with ZipFile(zip_buffer, "w", compression=ZIP_STORED) as zipped, tarfile.open(
            fileobj=tar_buffer, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        for path, data in files.items():
            entry = ZipInfo(path, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            zipped.writestr(entry, data)
            member = tarfile.TarInfo(path)
            member.size, member.mode = len(data), 0o644
            tar.addfile(member, BytesIO(data))
    tar_buffer.seek(0)
    with ZipFile(zip_buffer) as zipped, tarfile.open(fileobj=tar_buffer) as tar:
        check(zipped.namelist() == list(files) == tar.getnames() and zipped.testzip() is None, "Archive entry set differs")
        for member in tar:
            check(member.isreg() and member.mode == 0o644 and member.uid == member.gid == member.mtime == 0,
                  "Noncanonical tar header")
            name = member.name
            check(tar.extractfile(member).read() == files[name] == zipped.read(name), "Archive readback differs")
    return zip_buffer.getvalue(), tar_buffer.getvalue()


def build(commit, tree, out, rollback, profile="firebase-emulator-loopback", profile_input=None, profile_input_sha256=None):
    files, track, policy, policy_hash, closure, excluded, projected_paths, definition = inventory(
        commit, tree, rollback, profile, profile_input, profile_input_sha256)
    live = profile == phase_a_profile.STAGING
    staging = live or profile == phase_a_profile.PROFILE
    operational = definition is not None
    prefix = phase_a_profile.PREFIX if staging or operational else ""
    packed = {prefix + path: data for path, data in files.items()}
    zip_bytes, tar_bytes = archives(packed)
    if operational:
        check(out.is_absolute() and not out.drive.startswith("\\\\"), "Definitive output must use an absolute local path")
    out = out.resolve()
    check(not out.exists(), "Use a fresh output directory")
    if operational:
        check(not out.is_relative_to(Path(__file__).resolve().parents[1])
              and not any((parent / ".git").exists() for parent in out.parents),
              "Definitive output must be outside any checkout")
    if rollback:
        cart = "NIGHTMARES-0.8.0-RC-LOCAL-ROLLBACK.zip"
    elif live:
        cart = "NIGHTMARES-1.9.0-CANDIDATE-STAGING.zip"
    elif operational:
        cart = ("NIGHTMARES-1.9.5-DEFINITIVE-FIXTURE.zip" if definition.fixture_only
                else "NIGHTMARES-1.9.5-DEFINITIVE.zip")
    elif staging:
        cart = "NIGHTMARES-1.9.0-CANDIDATE-STAGING-FIXTURE.zip"
    else:
        cart = "NIGHTMARES-1.9.0-CANDIDATE-LOCAL.zip"
    artifacts = {cart: zip_bytes, "artifact.tar": tar_bytes}
    hosting_config = json_bytes({"hosting": {
        "site": definition.site if operational else phase_a_profile.HOSTING_TARGET,
        "public": "payload",
        "ignore": [],
        "redirects": [],
        "rewrites": [],
    }}) if live or operational else None
    manifest = {
        "schema": 1, "release": "0.8.0 RC" if rollback else "1.9.0 Candidate", "profile": profile,
        "commit": commit, "tree": tree, "allowlist_sha256": policy_hash,
        "public_root": "excluded", "release_eligible": False, "excluded_git_paths": excluded,
        "entrypoints": [prefix + path for path in policy["entrypoints"]],
        "runtime_closure": {role: [prefix + path for path in dependencies] for role, dependencies in closure.items()},
        "laboratory_path_requirements": [] if staging or operational else policy["laboratory_path_requirements"],
        "archives": {name: {"bytes": len(data), "sha256": sha(data)} for name, data in artifacts.items()},
        "files": [{"path": prefix + path, "source_blob": track[path][2], "bytes": len(data), "sha256": sha(data),
                   "projection": (profile if staging or operational else "local-emulator") if path in projected_paths else "git-blob"}
                  for path, data in files.items()],
    }
    if operational:
        manifest.update({
            "hosting_target_reference": definition.site,
            "firebase_auth_enabled": not definition.fixture_only,
            "fixture_only": definition.fixture_only,
            "fixture_origin" if definition.fixture_only else "definitive_origin": definition.origin,
            "definitive_namespace": operational_profile.NAMESPACE,
            "profile_input_sha256": definition.input_sha256,
            "config_sha256": operational_profile.config_fingerprint(definition.config),
            "master_fingerprint": definition.master_fingerprint,
            "hosting_runtime_configuration": "/__/firebase/init.json",
            "hosting_config": {"path": "firebase-hosting-config.json", "sha256": sha(hosting_config)},
        })
    if staging:
        manifest["hosting_target_reference"] = phase_a_profile.HOSTING_TARGET
        manifest["firebase_auth_enabled"] = live
        if live:
            manifest["staging_origin"] = phase_a_profile.STAGE_ORIGIN
            manifest["staging_master_fingerprint"] = phase_a_profile.STAGE_POLICY["master_uid_sha256"]
            manifest["hosting_runtime_configuration"] = "/__/firebase/init.json"
            manifest["hosting_config"] = {"path": "firebase-hosting-config.json", "sha256": sha(hosting_config)}
        else:
            manifest["fixture_origin"] = phase_a_profile.ORIGIN
    manifest_data = json_bytes(manifest)
    out.mkdir()
    for path, data in packed.items():
        target = out / "payload" / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        check(target.read_bytes() == data, "Materialized bytes differ")
    manifest_name = "PAYLOAD-MANIFEST.json"
    delivery = dict(artifacts, **{manifest_name: manifest_data})
    if live or operational:
        delivery["firebase-hosting-config.json"] = hosting_config
    hashes = (f"{sha(data)}  {name}\n" for name, data in sorted(delivery.items()))
    (out / "PAYLOAD-SHA256SUMS.txt").write_bytes("".join(hashes).encode("ascii"))
    for name, data in delivery.items():
        (out / name).write_bytes(data)
    print(json.dumps({"profile": manifest["profile"], "files": len(files), "commit": commit,
                      "tree": tree, "zip_sha256": sha(zip_bytes), "tar_sha256": sha(tar_bytes)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--tree", required=True)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--rollback", action="store_true", help="Build the accepted M012.4 tree for local rollback")
    parser.add_argument("--profile", choices=("firebase-emulator-loopback", phase_a_profile.PROFILE,
                        phase_a_profile.STAGING, *operational_profile.PROFILES), default="firebase-emulator-loopback")
    parser.add_argument("--profile-input", type=Path, help="Approved external definitive input, outside the checkout")
    parser.add_argument("--profile-input-sha256", help="Independently approved SHA-256 of exact input bytes")
    args = parser.parse_args()
    build(args.commit, args.tree, args.out, args.rollback, args.profile, args.profile_input, args.profile_input_sha256)
