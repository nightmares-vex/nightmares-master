"""Verify repository evidence against independently approved Git references."""
from dataclasses import dataclass
from hashlib import sha1
from io import BytesIO
from pathlib import PurePosixPath
import json
import re
import unicodedata
from zipfile import ZipFile

from common import ROOT, git, hash_bytes, require, source_identity_mapping


SENSITIVE = re.compile(
    r"AIza[\w-]{35}|github_pat_[\w-]{35,}|gh[pousr]_[A-Za-z0-9]{30,}|"
    r"ya29\.[\w-]{16,}|GOCSPX-[\w-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"
    r"eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{16}"
)
MANIFEST = "SHA256SUMS.txt"
REGULAR_MODES = {"100644", "100755"}


@dataclass(frozen=True)
class Dossier:
    directory: str
    commit: str
    tree: str
    archive: str
    archive_sha256: str


# Review new pins independently of the files they attest. The Git tree supplies
# the exact inventory, including the manifest and file modes.
DOSSIERS = (
    Dossier("docs/M012.1", "a4c70ecd576338533d6c3bc420a735f4715b3b18",
            "530b397675c704a463fcbfdfe5cfe243d88fa1e4", "MISSION-012.1-EVIDENCE.zip",
            "c921f28e037f8d3b83b59faa1c5a2680f5718783c357229f0bbb748b2da564a2"),
    Dossier("docs/M012.1-R1", "bda19bfb7758ae3f3e61611fd709def4be403357",
            "b1a67e4c90e97e5b8fa59c1660fb3add1d903e8d", "MISSION-012.1-R1-EVIDENCE.zip",
            "0b0a197a33f5c2f9b926c22bbed39d6e75320be45d0493c3cc98938fd2055309"),
    Dossier("docs/M012.2", "104ab90ca8e57dad6ff2c2c4dc6eedb414a85815",
            "bfff2fe72bfc6be2af7011d7aeeae57670f05ad3", "MISSION-012.2-EVIDENCE.zip",
            "f1108e8fa4e89df12b5348568cebd2c35f646055a980bac4b97e92c7f19a75ba"),
    Dossier("docs/M012.2-R1", "da84f77757ff823e953415e87ef764fe2d1f0b27",
            "c35e7986e4b0e500eb0a11f51e681135ba76292f", "MISSION-012.2-R1-EVIDENCE.zip",
            "9b16574046fb933f04c51e2d52c35b42517bfa881813b94777b4e834b9efd512"),
    Dossier("docs/M012.2-R2", "e9d0b1ef1ca30dc39d9fcf49802146fd9975fcd5",
            "1fd88f974be3f78434af817b21c2c49da9f54e35", "MISSION-012.2-R2-EVIDENCE.zip",
            "febb5d9653cfa995b716862aae77aed05cb2cdcb71f0a650465cd9c44e34d5e1"),
    Dossier("docs/M012.2-R3", "0a4ec04904a1afb834c9b729a6673ffd12aad64e",
            "a6272cbbb697cc595e3bb0a6db236827d2fbca89", "MISSION-012.2-R3-EVIDENCE.zip",
            "169b4c69619448eef07aeeca2bb9eb7b1bb2069a0c8593f07d04224abc874028"),
    Dossier("docs/M012.3", "4988c9c84518c6bc729bb7d52c6fa388746a7fba",
            "ad17b62d25135d23ee21fdd2a6070fc1df2182a3", "MISSION-012.3-EVIDENCE.zip",
            "b32f91d5249b4e152ef231430957f8566af6bd5f3df4fbaa0e7926790f4d1185"),
)


def checked_paths(paths):
    """Reject alternate spellings and paths whose meaning varies by OS."""
    seen = set()
    for path in paths:
        parts = path.split("/")
        key = unicodedata.normalize("NFC", path).casefold()
        require(key not in seen and all(
            part not in {"", ".", ".."} and not part.endswith((".", " "))
            and not re.search(r'[\\:<>"|?*\x00-\x1f]', part)
            and not re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\..*)?", part, re.I)
            for part in parts
        ), f"Unsafe or ambiguous evidence path: {path!r}")
        seen.add(key)


def tree_files(ref, directory):
    entries = git("ls-tree", "-r", "-z", ref, "--", f":(literal){directory}/").decode().split("\0")
    files = {}
    paths = []
    for entry in filter(None, entries):
        metadata, path = entry.split("\t", 1)
        mode, kind, oid = metadata.split()
        require(kind == "blob" and mode in REGULAR_MODES, f"Unexpected evidence mode: {path}")
        paths.append(path)
        files[path] = (mode, oid)
    checked_paths(paths)
    return files


def scan_text(data, path, identities):
    text = data.decode("utf-8-sig")
    require(not SENSITIVE.search(text), f"Sensitive-value pattern: {path}")
    require(not any(value in text for value in identities), f"Operational UID in new file: {path}")


def verify_dossier(pin, identities):
    checked_paths((pin.directory, pin.archive))
    require(re.fullmatch(r"docs/M[0-9]+(?:[.-][A-Za-z0-9]+)+", pin.directory)
            and re.fullmatch(r"[a-f0-9]{40}", pin.commit) and re.fullmatch(r"[a-f0-9]{40}", pin.tree)
            and "/" not in pin.archive and pin.archive.endswith(".zip")
            and re.fullmatch(r"[a-f0-9]{64}", pin.archive_sha256), "Invalid evidence reference")
    require(git("rev-parse", f"{pin.commit}^{{tree}}").decode().strip() == pin.tree,
            f"Documentary tree mismatch: {pin.directory}")
    git("merge-base", "--is-ancestor", pin.commit, "HEAD")
    expected = tree_files(pin.commit, pin.directory)
    actual = tree_files("HEAD", pin.directory)
    require(expected == actual, f"Documentary inventory or Git blob mismatch: {pin.directory}")
    extra = git("ls-files", "--others", "-z", "--", f":(literal){pin.directory}/")
    require(not extra, f"Untracked evidence path: {pin.directory}")
    payload = {}
    crlf = set()
    for path, (mode, oid) in expected.items():
        local = ROOT / path
        require(local.is_file() and local.resolve() == local and not local.is_symlink(),
                f"Evidence path missing or redirected: {path}")
        if ROOT.drive == "":
            actual_mode = "100755" if local.stat().st_mode & 0o100 else "100644"
            require(mode == actual_mode, f"Evidence file mode mismatch: {path}")
        data = local.read_bytes()
        header = f"blob {len(data)}\0".encode("ascii")
        require(sha1(header + data, usedforsecurity=False).hexdigest() == oid,
                f"Evidence bytes differ: {path}")
        name = path.removeprefix(pin.directory + "/")
        suffix = PurePosixPath(name).suffix.casefold()
        require(not set(PurePosixPath(path).parts) & {"node_modules", "__pycache__", ".cache", ".firebase"},
                f"Unexpected build output: {path}")
        payload[name] = data
        if name == pin.archive:
            continue
        if suffix == ".png":
            require(data.startswith(b"\x89PNG\r\n\x1a\n"), f"Invalid screenshot: {path}")
            continue
        require(suffix not in {".zip", ".jar", ".bak"}, f"Unexpected evidence artifact: {path}")
        scan_text(data, path, identities)
        if b"\r\n" in data:
            crlf.add(path)

    require(MANIFEST in payload and pin.archive in payload, f"Evidence files missing: {pin.directory}")
    require(hash_bytes(payload[pin.archive]) == pin.archive_sha256, f"Evidence ZIP digest mismatch: {pin.directory}")
    rows = []
    for line in payload[MANIFEST].decode("utf-8").splitlines():
        match = re.fullmatch(r"([a-f0-9]{64})  (.+)", line)
        require(match, f"Invalid SHA-256 entry: {pin.directory}")
        rows.append((match[2], match[1]))
    checked_paths(name for name, _ in rows)
    manifest = dict(rows)
    require(set(manifest) == payload.keys() - {MANIFEST}, f"Manifest inventory differs: {pin.directory}")
    require(all(hash_bytes(payload[name]) == digest for name, digest in manifest.items()),
            f"Manifest checksum differs: {pin.directory}")

    with ZipFile(BytesIO(payload[pin.archive])) as archive:
        members = archive.infolist()
        names = [entry.filename for entry in members]
        checked_paths(names)
        require(set(names) == manifest.keys() - {pin.archive}, f"ZIP inventory differs: {pin.directory}")
        for entry in members:
            mode = (entry.external_attr >> 16) & 0o170000
            value = payload[entry.filename]
            require(not entry.is_dir() and mode in {0, 0o100000} and entry.file_size == len(value)
                    and archive.read(entry) == value, f"ZIP bytes or entry mode differ: {entry.filename}")

    return {
        "directory": pin.directory, "commit": pin.commit, "tree": pin.tree,
        "archive_sha256": pin.archive_sha256, "paths": sorted(expected),
        "checksums": len(manifest), "zip_entries": len(names), "crlf_paths": sorted(crlf),
    }


def verify_delivery(pin, technical_commit, technical_tree):
    """Check a new delivery against reference values approved outside the delivery."""
    require(re.fullmatch(r"[a-f0-9]{40}", technical_commit)
            and git("rev-parse", f"{technical_commit}^{{tree}}").decode().strip() == technical_tree,
            "Technical delivery base mismatch")
    require(git("rev-parse", "HEAD").decode().strip() == pin.commit, "Delivery checkout must match its approved commit")
    require(git("rev-list", "--parents", "-n", "1", pin.commit).decode().split() == [pin.commit, technical_commit],
            "Delivery must be a single documentary child of the technical commit")
    report = verify_dossier(pin, tuple(source_identity_mapping()))
    diff = git("diff", "--name-status", "--no-renames", "-z", technical_commit, pin.commit).decode().split("\0")[:-1]
    require(all(status == "A" for status in diff[::2]) and set(diff[1::2]) == set(report["paths"]),
            "Delivery delta exceeds the attested documentary inventory")
    require(not git("status", "--porcelain=v1", "--untracked-files=all"), "Delivery worktree is dirty")
    return report


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Verify a local documentary delivery against independently supplied references")
    parser.add_argument("--technical-commit", required=True)
    parser.add_argument("--technical-tree", required=True)
    parser.add_argument("--directory", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--tree", required=True)
    parser.add_argument("--archive", required=True)
    parser.add_argument("--archive-sha256", required=True)
    args = parser.parse_args()
    pin = Dossier(args.directory, args.commit, args.tree, args.archive, args.archive_sha256)
    print(json.dumps(verify_delivery(pin, args.technical_commit, args.technical_tree), indent=2))
