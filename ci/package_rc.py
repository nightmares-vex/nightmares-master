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


def inventory(commit, tree, rollback):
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
    check(policy["schema"] == 1 and policy["profile"] == "firebase-emulator-loopback", "Only the local profile is authorized")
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
    check(PROJECTION_PATHS | LICENSES | set(entries) | {".nojekyll"} <= set(paths), "Required runtime files missing")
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
    files = {}
    for path in paths:
        raw = b"" if path == CONFIG else git("cat-file", "blob", track[path][2])
        files[path] = project(path, raw, ids) if path in PROJECTION_PATHS and not path.endswith("/sw.js") else raw
    edges = {path: references(path, files[path]) for path in paths}
    for path, used in edges.items():
        check(used <= files.keys(), f"Runtime references outside the allowlist: {path} -> {sorted(used - files.keys())}")
    role_closure = {}
    label = "080" if rollback else "090"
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
            scan_text(data, path, protected_identities)
            check(not FORBIDDEN_PROFILE.search(data.decode("utf-8-sig")), f"Operational profile in {path}")
    return files, track, policy, sha(policy_bytes), role_closure, len(tree_files) - len(files)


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


def build(commit, tree, out, rollback):
    files, track, policy, policy_hash, closure, excluded = inventory(commit, tree, rollback)
    zip_bytes, tar_bytes = archives(files)
    out = out.resolve()
    check(not out.exists(), "Use a fresh output directory")
    cart = "NIGHTMARES-0.8.0-RC-LOCAL-ROLLBACK.zip" if rollback else "NIGHTMARES-0.9.0-RC-LOCAL.zip"
    artifacts = {cart: zip_bytes, "artifact.tar": tar_bytes}
    manifest = {
        "schema": 1, "release": "0.8.0 RC" if rollback else "0.9.0 RC", "profile": policy["profile"],
        "commit": commit, "tree": tree, "allowlist_sha256": policy_hash,
        "public_root": "excluded", "release_eligible": False, "excluded_git_paths": excluded,
        "entrypoints": policy["entrypoints"], "runtime_closure": closure,
        "laboratory_path_requirements": policy["laboratory_path_requirements"],
        "archives": {name: {"bytes": len(data), "sha256": sha(data)} for name, data in artifacts.items()},
        "files": [{"path": path, "source_blob": track[path][2], "bytes": len(data), "sha256": sha(data),
                   "projection": "local-emulator" if path in PROJECTION_PATHS else "git-blob"}
                  for path, data in files.items()],
    }
    manifest_data = json_bytes(manifest)
    out.mkdir()
    for path, data in files.items():
        target = out / "payload" / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        check(target.read_bytes() == data, "Materialized bytes differ")
    manifest_name = "PAYLOAD-MANIFEST.json"
    hashes = (f"{sha(data)}  {name}\n" for name, data in sorted(dict(artifacts, **{manifest_name: manifest_data}).items()))
    (out / "PAYLOAD-SHA256SUMS.txt").write_bytes("".join(hashes).encode("ascii"))
    for name, data in dict(artifacts, **{manifest_name: manifest_data}).items():
        (out / name).write_bytes(data)
    print(json.dumps({"profile": manifest["profile"], "files": len(files), "commit": commit,
                      "tree": tree, "zip_sha256": sha(zip_bytes), "tar_sha256": sha(tar_bytes)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--tree", required=True)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--rollback", action="store_true", help="Build the accepted M012.4 tree for local rollback")
    args = parser.parse_args()
    build(args.commit, args.tree, args.out, args.rollback)
