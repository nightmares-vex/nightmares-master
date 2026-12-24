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
TABLET_COMMIT = "4376d01296214ce493436d57f42c0347bab98413"
TABLET_TREE = "0e64f8fb8114daa37c77aeeda6df3106605f0a03"
R06_COMMIT = "9803f4555fba32c9e085c8b7e6fb169428863274"
R06_TREE = "6af484166be015b82d7a4bcefdb898eefd6357d2"
R06_RUNTIME_BLOBS = {
    f"{MASTER}/index.html": "4fa41ce87655ad2da19f2e77d00e014f9d18ef57",
    f"{MASTER}/js/app.js": "b7a489035a28f91a4bfc2db06892ba9455694577",
    f"{MASTER}/js/utility-panel.mjs": "76767542e33f32a9061b22f263028b8052cccc53",
    f"{MASTER}/js/npc-domain.mjs": "02ab27a4d4288b8836f34eb8145da74269b256a2",
    f"{MASTER}/js/dragon-data.mjs": "87dc9d66b502165e7ed40f250b80a23bfb7cafea",
    f"{MASTER}/js/dragon-generator.mjs": "13380e62899fd5274f465ee7a2dae39bd9ad7938",
    f"{MASTER}/sw.js": "15876beace36481ebf2d8f5ad203cb534708448c",
    f"{PLAYER}/index.html": "d88284d244166f18f98d44ce8562ebab685c7361",
    f"{PLAYER}/sw.js": "767b957a37bcbbe65e205807fea3e01018428b64",
}


STABLE_RUNTIME_BLOBS = {
    **R06_RUNTIME_BLOBS,
    f"{PLAYER}/index.html": "62f21d2cf9ff06e51fa560431984295f3a95fae6",
    f"{PLAYER}/campaign.mjs": "2347adcaeba7bfa134153f476fa37e67ebb5f24f",
    f"{PLAYER}/sw.js": "70a3ae762a59683a1b2a2e4813a5938c0edfd08d",
}

# UI Cycle 01 is the accepted, immutable application checkpoint, followed by
# one qualification-only commit. Historical runtime pins above remain exact.
UI_STABLE_COMMIT = "3d3d0ea411b303fab3e5ac6e72af2c4e397bcfe1"
UI_STABLE_TREE = "5d9a940ac592d99e9637f9d54c80caaf97cbd0e5"
UI_CHECKPOINT = "f6080a03627b5a6f165e9715ad70cd2c2f012154"
UI_CHECKPOINT_TREE = "85343b4c78c5d046e3919684aa8602eac2c5ec48"
UI_RUNTIME_BLOBS = {
    f"{MASTER}/index.html": "24502366fc65dda7c3c4728c2dce74075faa9d66",
    f"{MASTER}/js/calendar-wheel.js": "e861a48d2171de1b5ecb6bc7d8e930d2cff228e5",
    f"{MASTER}/js/ritual-panel.mjs": "465dd08b56fff965bf3bed7d77c007eec97f9c1f",
    f"{MASTER}/rules.css": "eec678c2db4c4eec621fd9d3fd2e8a863c61bc4a",
    f"{PLAYER}/calendar-panel.mjs": "d45d643f0b024ab12f66e1c96ff24213c23b8cf1",
    f"{PLAYER}/campaign.mjs": "fb694d700ad5d380f12f0a8a3715eba070149f03",
    f"{PLAYER}/index.html": "7b8600f01f3b7ca60d56b63a35c085c4153e0987",
    f"{PLAYER}/ritual-notices.mjs": "5a680688329d551ec7169a6414094243ab491e0f",
}
UI_TECHNICAL_PATHS = {
    "ci/integrity.py", "ci/package_rc.py", "ci/test_operational_package.py",
    "ci/test_phase_a_package.py", "ci/m0123/test_player_upgrade.py",
}
UI_RELEASE = "2.0.1 UI Cycle 01 Candidate"
UI_ARTIFICIAL_DEFINITIVE_INPUT = "6bc714f74028d3ef91bf82b99092744ad98d986cc1c56413d2b34351a191d7f2"

# Q04 extends the qualified UI candidate by one accepted application
# checkpoint and one qualification-only commit. The previous pins are immutable.
UI_QUALIFIED_COMMIT = "66dcef248dbb63c390dae1b80ff8ed20c30a0c78"
UI_QUALIFIED_TREE = "783868b5af4288e84e56af9b4325180f0a45343c"
Q04_CHECKPOINT = "949a9ef6e024c53e7a4c3299fc64e696bec26eb9"
Q04_CHECKPOINT_TREE = "cca931179d547f58217ebe32ee4b3a2455a994eb"
Q04_RUNTIME_BLOBS = {
    f"{PLAYER}/index.html": "d7c17650de467e64d7f723d5b5f54bfe94c0816a",
    f"{PLAYER}/campaign.mjs": "a7e2ccd35bdc923ce058f85abb3ef8d3f200be3c",
    f"{PLAYER}/combat-indicator.mjs": "f107c5772a02245e5bf8339167306f6084d4c6fe",
}
Q04_TECHNICAL_PATHS = {
    "ci/integrity.py", "ci/package_rc.py", "ci/test_operational_package.py",
    "ci/test_phase_a_package.py", "ci/m0123/test_player_upgrade.py",
}
Q04_RELEASE = "2.0.1 UI Cycle 01 Q04 Candidate"

STABLE_201_PARENT = "724a796a84b52d486f1fede85feeee223df873f5"
STABLE_201_PARENT_TREE = "70c35ac2489ad95a088dd2d8d4888cc84a4dc51c"
STABLE_201_RELEASE = "2.0.1 Stable"
STABLE_201_ARCHIVE = "NIGHTMARES-2.0.1-STABLE-DEFINITIVE.zip"
STABLE_201_TECHNICAL_DELTA = {
    "ci/integrity.py": "M",
    "ci/package_rc.py": "M",
    "ci/test_operational_package.py": "M",
    "ci/m0123/test_player_upgrade.py": "M",
    "ci/verify_po_201.py": "A",
}

STABLE_NEW_PATHS = {f"{MASTER}/js/dragon-data.mjs", f"{MASTER}/js/dragon-generator.mjs"}
STAGING_WIP_MODULES = [
    {"id": "spells", "name": "Incantesimi (WIP)", "icon": "spark", "version": "0.5.0",
     "description": "Consultazione degli incantesimi in roadmap."},
    {"id": "treasure", "name": "Tesori (WIP)", "icon": "chest", "version": "0.7.0",
     "description": "Generazione dei tesori e gestione delle ricompense in roadmap."},
]


def stable_policy(tablet_policy):
    check(not (set(tablet_policy["files"]) & STABLE_NEW_PATHS), "New runtime paths already in historical policy")
    return {**tablet_policy, "files": sorted(set(tablet_policy["files"]) | STABLE_NEW_PATHS)}


def project_staging_wip(data, live):
    def extend(match):
        definition = json.loads(match[1])
        check(definition.get("name") == ("staging" if live else phase_a_profile.PROFILE)
              and "wipModules" not in definition, "Unexpected staging projection")
        definition["wipModules"] = STAGING_WIP_MODULES
        return "export const DEPLOYMENT = Object.freeze(" + json.dumps(definition, ensure_ascii=False) + ");"
    return substitute(data.decode("utf-8-sig"), r"(?s)export const DEPLOYMENT = Object\.freeze\((\{.*?\})\);",
                      extend).encode("utf-8")


def is_stable_source(commit):
    common = git("merge-base", TABLET_COMMIT, commit).decode().strip()
    check(common in {commit, TABLET_COMMIT}, "Source is outside the accepted release history")
    return commit != TABLET_COMMIT and common == TABLET_COMMIT


def is_ui_cycle_source(commit):
    return git("merge-base", UI_CHECKPOINT, commit).decode().strip() == UI_CHECKPOINT


def is_q04_source(commit):
    return git("merge-base", Q04_CHECKPOINT, commit).decode().strip() == Q04_CHECKPOINT


def verify_q04_source(commit):
    check(identity(UI_QUALIFIED_COMMIT)["tree"] == UI_QUALIFIED_TREE, "Qualified UI baseline tree differs")
    verify_ui_cycle_source(UI_QUALIFIED_COMMIT)
    check(identity(Q04_CHECKPOINT)["tree"] == Q04_CHECKPOINT_TREE, "Q04 checkpoint tree differs")
    check(git("show", "-s", "--format=%P", Q04_CHECKPOINT).decode().strip() == UI_QUALIFIED_COMMIT,
          "Q04 application checkpoint parent differs")
    delta = git("diff", "--name-status", "--no-renames", "-z", UI_QUALIFIED_COMMIT, Q04_CHECKPOINT).decode().split("\0")[:-1]
    check(set(zip(delta[::2], delta[1::2], strict=True)) == {("M", path) for path in Q04_RUNTIME_BLOBS},
          "Accepted Q04 application delta differs")
    for path, digest in Q04_RUNTIME_BLOBS.items():
        check(git("ls-tree", "-z", Q04_CHECKPOINT, "--", path) ==
              f"100644 blob {digest}\t{path}\0".encode(), "Accepted Q04 runtime blob or mode differs")
    check(git("show", "-s", "--format=%P", commit).decode().strip() == Q04_CHECKPOINT,
          "Q04 qualification must directly follow the accepted checkpoint")
    delta = git("diff", "--name-status", "--no-renames", "-z", Q04_CHECKPOINT, commit).decode().split("\0")[:-1]
    check(set(zip(delta[::2], delta[1::2], strict=True)) == {("M", path) for path in Q04_TECHNICAL_PATHS},
          "File outside the Q04 technical qualification scope modified")
    for path in Q04_TECHNICAL_PATHS:
        check(git("ls-tree", "-z", commit, "--", path).startswith(b"100644 blob "),
              "Q04 technical file mode differs")


def is_stable_201_source(commit):
    return commit != STABLE_201_PARENT and git("merge-base", STABLE_201_PARENT, commit).decode().strip() == STABLE_201_PARENT


def verify_stable_201_source(commit):
    check(identity(STABLE_201_PARENT)["tree"] == STABLE_201_PARENT_TREE, "Accepted Q04 tree differs")
    verify_q04_source(STABLE_201_PARENT)
    check(git("show", "-s", "--format=%P", commit).decode().strip() == STABLE_201_PARENT,
          "Stable 2.0.1 qualification must directly follow the accepted Q04 pin")
    delta = git("diff", "--name-status", "--no-renames", "-z", STABLE_201_PARENT, commit).decode().split("\0")[:-1]
    expected = {(status, path) for path, status in STABLE_201_TECHNICAL_DELTA.items()}
    check(len(delta) == 2 * len(expected) and set(zip(delta[::2], delta[1::2], strict=True)) == expected,
          "Stable 2.0.1 technical delta differs")
    for path in STABLE_201_TECHNICAL_DELTA:
        check(git("ls-tree", "-z", commit, "--", path).startswith(b"100644 blob "),
              "Stable 2.0.1 technical file mode differs")


def verify_ui_cycle_source(commit):
    if is_q04_source(commit):
        if is_stable_201_source(commit):
            verify_stable_201_source(commit)
            return
        verify_q04_source(commit)
        return
    check(identity(UI_STABLE_COMMIT)["tree"] == UI_STABLE_TREE, "UI Stable baseline tree differs")
    check(identity(UI_CHECKPOINT)["tree"] == UI_CHECKPOINT_TREE, "UI checkpoint tree differs")
    check(git("show", "-s", "--format=%P", commit).decode().strip() == UI_CHECKPOINT,
          "UI qualification must directly follow the accepted checkpoint")
    ui_delta = git("diff", "--name-status", "--no-renames", "-z", UI_STABLE_COMMIT, UI_CHECKPOINT)
    expected_ui = {f"M\0{path}" for path in UI_RUNTIME_BLOBS}
    rows = ui_delta.decode().split("\0")[:-1]
    check(set("\0".join(pair) for pair in zip(rows[::2], rows[1::2], strict=True)) == expected_ui,
          "Accepted UI runtime delta differs")
    check(all(git("rev-parse", f"{UI_CHECKPOINT}:{path}").decode().strip() == digest
              for path, digest in UI_RUNTIME_BLOBS.items()), "Accepted UI runtime blobs differ")
    delta = git("diff", "--name-status", "--no-renames", "-z", UI_CHECKPOINT, commit).decode().split("\0")[:-1]
    check(set(zip(delta[::2], delta[1::2], strict=True)) == {("M", path) for path in UI_TECHNICAL_PATHS},
          "File outside the UI Cycle 01 technical qualification scope modified")
    for path in UI_TECHNICAL_PATHS:
        check(git("ls-tree", "-z", commit, "--", path).startswith(b"100644 blob "),
              "UI Cycle 01 technical file mode differs")


def release_metadata(commit, profile, rollback=False):
    if rollback:
        check(profile == "firebase-emulator-loopback", "Only the local emulator profile has a rollback build")
        return "0.8.0 RC", "NIGHTMARES-0.8.0-RC-LOCAL-ROLLBACK.zip", "080"
    if is_ui_cycle_source(commit):
        variants = {
            "firebase-emulator-loopback": ("LOCAL", "201-ui-cycle-01-local-emulator"),
            phase_a_profile.STAGING: ("STAGING", "201-ui-cycle-01-staging"),
            phase_a_profile.PROFILE: ("STAGING-FIXTURE", "201-ui-cycle-01-staging-fixture"),
            operational_profile.PROFILE: ("DEFINITIVE-FIXTURE", "201-ui-cycle-01-definitive-fixture"),
            operational_profile.DEFINITIVE: ("ARTIFICIAL-DEFINITIVE", "201-ui-cycle-01-artificial-definitive"),
        }
        check(profile in variants, "Unsupported UI Cycle 01 profile")
        variant, label = variants[profile]
        if is_q04_source(commit):
            if profile == operational_profile.DEFINITIVE and is_stable_201_source(commit):
                return STABLE_201_RELEASE, STABLE_201_ARCHIVE, "201-definitive"
            return Q04_RELEASE, f"NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-{variant}.zip", label.replace(
                "201-ui-cycle-01-", "201-ui-cycle-01-q04-", 1)
        return UI_RELEASE, f"NIGHTMARES-2.0.1-UI-CYCLE-01-{variant}.zip", label
    if is_stable_source(commit):
        variants = {
            "firebase-emulator-loopback": ("LOCAL", "200-local-emulator"),
            phase_a_profile.STAGING: ("STAGING", "200-staging"),
            phase_a_profile.PROFILE: ("STAGING-FIXTURE", "200-staging-fixture"),
            operational_profile.PROFILE: ("DEFINITIVE-FIXTURE", "200-definitive-fixture"),
            operational_profile.DEFINITIVE: ("DEFINITIVE", "200-definitive"),
        }
        check(profile in variants, "Unsupported Stable profile")
        variant, label = variants[profile]
        return "2.0.0 Stable", f"NIGHTMARES-2.0.0-STABLE-{variant}.zip", label

    historical = {
        "firebase-emulator-loopback": ("NIGHTMARES-1.9.0-CANDIDATE-LOCAL.zip", "190"),
        phase_a_profile.STAGING: ("NIGHTMARES-1.9.0-CANDIDATE-STAGING.zip", "190-phase-a-staging"),
        phase_a_profile.PROFILE: ("NIGHTMARES-1.9.0-CANDIDATE-STAGING-FIXTURE.zip", "190-phase-a-staging-fixture"),
        operational_profile.PROFILE: ("NIGHTMARES-1.9.5-DEFINITIVE-FIXTURE.zip", "195-definitive-fixture"),
        operational_profile.DEFINITIVE: ("NIGHTMARES-1.9.5-DEFINITIVE.zip", "195-definitive"),
    }
    check(profile in historical, "Unsupported historical profile")
    archive, label = historical[profile]
    return "1.9.0 Candidate", archive, label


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


def project_ui_release(path, data, release=UI_RELEASE):
    text = data.decode("utf-8-sig")
    if path == f"{MASTER}/index.html":
        check(text.count("2.0.0 Stable") == 2, "Unexpected Master release label")
        text = text.replace("2.0.0 Stable", release)
    elif path == f"{PLAYER}/index.html":
        before = script_hash(text)
        check(text.count(before) == 1, "UI Cycle 01 inline CSP differs before version projection")
        text = substitute(text, r"const VERSION='2\.0\.0 Stable'", f"const VERSION='{release}'")
        text = text.replace(before, script_hash(text))
    else:
        raise ValueError("Unexpected UI release label projection path")
    return text.encode("utf-8")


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
    stable = not rollback and is_stable_source(commit)
    ui_cycle = not rollback and is_ui_cycle_source(commit)
    q04 = ui_cycle and is_q04_source(commit)
    if ui_cycle:
        verify_ui_cycle_source(commit)
        if profile == operational_profile.DEFINITIVE and not (q04 and is_stable_201_source(commit)):
            check(profile_input_sha256 == UI_ARTIFICIAL_DEFINITIVE_INPUT,
                  "UI Cycle 01 definitive profile is restricted to the qualified artificial input")
    if rollback and is_stable_source(actor["commit"]):
        check(identity(TABLET_COMMIT)["tree"] == TABLET_TREE, "1.9.5 accepted tree differs")
        historical_policy_bytes = blob(TABLET_COMMIT, POLICY)
        historical_policy = json.loads(historical_policy_bytes)
        check(policy == stable_policy(historical_policy), "Stable policy differs before historical rollback")
        policy_bytes, policy = historical_policy_bytes, historical_policy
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
    if operational or stable:
        qualified = operational_profile.QUALIFIED_COMMIT
        check(identity(qualified)["tree"] == operational_profile.QUALIFIED_TREE, "Qualified payload tree differs")
        previous_policy = json.loads(blob(qualified, POLICY))
        check(identity(TABLET_COMMIT)["tree"] == TABLET_TREE, "1.9.5 accepted tree differs")
        tablet_policy = json.loads(blob(TABLET_COMMIT, POLICY))
        check({key: value for key, value in tablet_policy.items()
               if key not in {"hosting_definitive_fixture", "hosting_definitive_external"}} == previous_policy,
              "Qualified historical policy or allowlist differs")
        check(policy == (stable_policy(tablet_policy) if stable else tablet_policy),
              "Qualified policy or allowlist differs")
        projection_count = 11 if live or operational else 9
        check(len(paths) == (74 if stable else 72) and len(projected_paths) == projection_count,
              "Qualified profile path count differs")
        git("merge-base", "--is-ancestor", qualified, TABLET_COMMIT)
        git("merge-base", "--is-ancestor", TABLET_COMMIT, commit)
        historical_paths = tablet_policy["files"]
        qualified_runtime = git("ls-tree", "-rz", qualified, "--", *historical_paths)
        tablet_runtime = git("ls-tree", "-rz", TABLET_COMMIT, "--", *historical_paths)
        check(qualified_runtime == tablet_runtime, "1.9.5 qualified runtime source blobs or modes differ")
        tablet_track = {}
        for entry in tablet_runtime.decode().split("\0")[:-1]:
            meta, name = entry.split("\t", 1)
            tablet_track[name] = meta.split()
        check(set(tablet_track) == set(historical_paths), "1.9.5 runtime allowlist differs")
        changed = {path: track[path][2] for path in paths if track[path] != tablet_track.get(path)}
        if stable:
            check(identity(R06_COMMIT)["tree"] == R06_TREE, "Qualified R06 runtime tree differs")
            if ui_cycle:
                expected = {**STABLE_RUNTIME_BLOBS, **UI_RUNTIME_BLOBS}
                if q04:
                    expected.update(Q04_RUNTIME_BLOBS)
            else:
                expected = R06_RUNTIME_BLOBS if commit == R06_COMMIT else STABLE_RUNTIME_BLOBS
        else:
            expected = {}
        check(changed == expected, "Qualified runtime source blobs or modes differ from the approved release delta")
    if live:
        ids = {**ids, "master": phase_a_profile.read_attested_master()}
    files = {}
    release, _, label = release_metadata(commit, profile, rollback)
    for path in paths:
        raw = b"" if path == CONFIG else git("cat-file", "blob", track[path][2])
        if path not in projected_paths or path.endswith("/sw.js"):
            files[path] = raw
        elif operational:
            files[path] = operational_profile.project(path, raw, ids, definition)
        else:
            files[path] = phase_a_profile.project(path, raw, ids, live) if staging else project(path, raw, ids)
        if stable and staging and path == DEPLOYMENT:
            files[path] = project_staging_wip(files[path], live)
        if ui_cycle and path in {f"{MASTER}/index.html", f"{PLAYER}/index.html"}:
            files[path] = project_ui_release(path, files[path], release)
    edges = {path: references(path, files[path]) for path in paths}
    for path, used in edges.items():
        check(used <= files.keys(), f"Runtime references outside the allowlist: {path} -> {sorted(used - files.keys())}")
    role_closure = {}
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
    release, cart, _ = release_metadata(commit, profile, rollback)
    artifacts = {cart: zip_bytes, "artifact.tar": tar_bytes}
    hosting_config = json_bytes({"hosting": {
        "site": definition.site if operational else phase_a_profile.HOSTING_TARGET,
        "public": "payload",
        "ignore": [],
        "redirects": [],
        "rewrites": [],
    }}) if live or operational else None
    manifest = {
        "schema": 1, "release": release, "profile": profile,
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
