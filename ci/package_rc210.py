"""Materialize the isolated 2.1.0 RC1 local qualification payload, never an eligible deploy."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BASE = "63f4fd8e05bceeefbbe361873f08b19658c6a0e4"
TREE = "f76fbfe7c780d8352bc3fe7b869de019ba8c2b58"
RELEASE = "2.1.0 RC1"
ADDITIONS = (
    "alpha-050-rules-rc/js/campaign-clock-domain.mjs",
    "alpha-050-rules-rc/js/campaign-clock.mjs",
    "alpha-050-rules-rc/js/narrative-calendar-form.mjs",
    "player-050-rules-rc/campaign-time.mjs",
    "player-050-rules-rc/narrative-light.mjs",
    "player-050-rules-rc/clock-card.css",
    "player-050-rules-rc/clock-card.mjs",
    "player-050-rules-rc/visual-time.css",
    "player-050-rules-rc/visual-time.mjs",
    *(f"player-050-rules-rc/assets/sacra/{name}-v1.webp" for name in ("mattino", "pomeriggio", "sera", "notte")),
)
ROLES = ("alpha-050-rules-rc", "player-050-rules-rc")

def require(condition, message):
    if not condition:
        raise ValueError(message)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def artificial_projection(files, descriptor, digest):
    sys.path.insert(0, str(ROOT / "ci/rules"))
    import operational_profile
    import phase_a_profile

    require(digest == '6bc714f74028d3ef91bf82b99092744ad98d986cc1c56413d2b34351a191d7f2',
            'Unexpected artificial input digest')
    definition = operational_profile.load_input(
        operational_profile.DEFINITIVE, descriptor, digest, ROOT
    )
    require(definition.origin == "https://r03-artificial-definitive.web.app"
            and definition.site == "r03-artificial-definitive", "Artificial coordinates required")
    identities = json.loads((ROOT / "ci/firebase/fixture-manifest.json").read_text(
        encoding="utf-8"))["identities"]
    for path in phase_a_profile.STAGE_FILES:
        projected = operational_profile.project(path, files[path], identities, definition)
        operational_profile.check_isolation(path, projected, definition)
        files[path] = projected
    return definition.origin

def materialize(output, descriptor=None, digest=None, source_commit=None, source_tree=None):
    output = output.resolve()
    require(ROOT != output and ROOT not in output.parents, "Output must be outside the repository")
    require(not output.exists(), "Use a fresh output directory")
    require(bool(source_commit) == bool(source_tree), "Both commit and tree are required")
    if source_commit:
        from qualify_rc210 import verify_source
        verify_source(source_commit, source_tree)

        def read_source(name):
            return subprocess.check_output(["git", "show", f"{source_commit}:{name}"], cwd=ROOT)
    else:
        for expression, expected in (("HEAD", BASE), ("HEAD^{tree}", TREE)):
            actual = subprocess.check_output(["git", "rev-parse", expression], cwd=ROOT, text=True).strip()
            require(actual == expected, "Unexpected source pin")

        def read_source(name):
            source = (ROOT / name).resolve(strict=True)
            require(ROOT in source.parents and source.is_file(), name)
            return source.read_bytes()

    policy = json.loads(read_source("ci/pages-payload.json"))
    paths = sorted(policy["files"] + list(ADDITIONS))
    require(len(paths) == len(set(paths)), "Duplicate payload entry")
    files = {}
    for name in paths:
        path = PurePosixPath(name)
        require(not path.is_absolute() and ".." not in path.parts, name)
        data = read_source(name)
        if path.suffix in {".js", ".mjs", ".html", ".css", ".webmanifest", ".md"}:
            data = data.replace(b"\r\n", b"\n")
        files[name] = data
    require(bool(descriptor) == bool(digest), "Artificial input digest required")
    origin = artificial_projection(files, descriptor, digest) if descriptor else None
    require(b"export const RELEASE_CAMPAIGN_TIME = false;" in files["player-050-rules-rc/deployment.mjs"],
            "Clock must be disabled in the default qualification payload")
    require(sum(len(data) for name, data in files.items() if name.endswith(".webp")) <= 1_000_000, "G01")
    for role in ROLES:
        index = files[f"{role}/index.html"].decode()
        require(RELEASE in index and not re.search(r"2\.0\.[01] Stable", index), f"{role} version")
        manifest = json.loads(files[f"{role}/manifest.webmanifest"])
        require((manifest["id"], manifest["scope"], manifest["start_url"]) == ("./", "./", "./index.html"),
                f"{role} PWA identity")
        require(all(f"{role}/{icon['src']}" in files for icon in manifest["icons"]), f"{role} icons")
        require("210-rc1-" in files[f"{role}/sw.js"].decode(), f"{role} worker version")
    records = [{"path": name, "bytes": len(data), "sha256": sha(data)} for name, data in files.items()]
    inventory = {"release": RELEASE, "base_commit": BASE, "base_tree": TREE, "source": "git-blob" if source_commit else "local worktree",
                 "profile": "artificial-definitive" if origin else "local-qualification",
                 "artificial_origin": origin, "release_eligible": False, "clock_enabled": False,
                 "prefix": "nightmares-master/", "files": records}
    if source_commit:
        inventory.update(source_commit=source_commit, source_tree=source_tree)
    output.mkdir()
    payload = output / "payload"
    for name, data in files.items():
        destination = payload / "nightmares-master" / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
    encoded = (json.dumps(inventory, ensure_ascii=True, indent=2) + "\n").encode()
    (output / "INVENTARIO-PAYLOAD.json").write_bytes(encoded)
    # DOS timestamp, Unix mode and stored entries keep the container independent
    # of the builder OS and bundled deflate implementation.
    with zipfile.ZipFile(output / "NIGHTMARES-2.1.0-RC1-LOCAL.zip", "w") as archive:
        members = {**{f"nightmares-master/{name}": data for name, data in files.items()},
                   "INVENTARIO-PAYLOAD.json": encoded}
        for name, data in members.items():
            member = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            member.create_system = 3
            member.external_attr = 0o100644 << 16
            archive.writestr(member, data)
    print(f"{RELEASE}: {len(records)} payload entries; clock disabled; local qualification")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--artificial-profile-input", type=Path)
    parser.add_argument("--approved-input-sha256")
    parser.add_argument("--commit")
    parser.add_argument("--tree")
    args = parser.parse_args()
    materialize(args.out, args.artificial_profile_input, args.approved_input_sha256, args.commit, args.tree)