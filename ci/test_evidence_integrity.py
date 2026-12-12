"""Focused Integrity qualification using disposable repositories and artificial data."""
from dataclasses import replace
from io import BytesIO
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import evidence_integrity as evidence
import integrity


class EvidenceIntegrityTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory(prefix="integrity-r3-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        for module, attribute, value in ((evidence, "ROOT", self.root), (evidence, "git", self.git),
                                         (integrity, "git", self.git)):
            mocked = patch.object(module, attribute, value)
            mocked.start()
            self.addCleanup(mocked.stop)
        self.git("init", "--quiet")
        self.write(".gitattributes", b"* -text\n")
        self.write("ci/approved.py", b"# initial fixture\n")
        self.commit()
        self.base = self.rev("HEAD")
        self.base_tree = self.rev("HEAD^{tree}")
        self.folder = "docs/M000.0"
        self.pin = self.delivery(b"artificial evidence\r\n")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, stderr=subprocess.STDOUT)

    def write(self, name, data):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
        return file

    def commit(self):
        self.git("add", "--all")
        self.git("-c", "user.name=Nightmares test", "-c", "user.email=synthetic@example.invalid", "commit",
                 "--quiet", "-m", "Synthetic Integrity fixture")

    def rev(self, ref):
        return self.git("rev-parse", ref).decode().strip()

    def delivery(self, body, *, zip_member="report.md"):
        output = BytesIO()
        with ZipFile(output, "w") as archive:
            archive.writestr(zip_member, body)
        zipped = output.getvalue()
        self.write(f"{self.folder}/report.md", body)
        self.write(f"{self.folder}/EVIDENCE.zip", zipped)
        manifest = "".join(f"{evidence.hash_bytes(data)}  {name}\n"
                           for name, data in [("report.md", body), ("EVIDENCE.zip", zipped)])
        self.write(f"{self.folder}/SHA256SUMS.txt", manifest.encode())
        self.commit()
        return evidence.Dossier(self.folder, self.rev("HEAD"), self.rev("HEAD^{tree}"), "EVIDENCE.zip",
                                evidence.hash_bytes(zipped))

    def verify(self, pin=None):
        return evidence.verify_dossier(pin or self.pin, ())

    def test_attested_crlf_and_manifest_pass(self):
        """PASS: exact CRLF payload, SHA-256 manifest and three known Git paths."""
        report = self.verify()
        self.assertEqual(report["checksums"], 2)
        self.assertEqual(len(report["paths"]), 3)
        self.assertEqual(report["zip_entries"], 1)
        self.assertEqual(report["crlf_paths"], [f"{self.folder}/report.md"])
        integrity.strict_whitespace(self.base, report["crlf_paths"])

    def test_technical_and_documentary_references_are_separate(self):
        """PASS: a delivery-only child validates against independently supplied refs."""
        result = evidence.verify_delivery(self.pin, self.base, self.base_tree)
        self.assertEqual(result["commit"], self.pin.commit)
        self.assertNotEqual(result["commit"], self.base)
        self.assertEqual(b"", self.git("status", "--porcelain"))

    def test_modified_payload_fails(self):
        """FAIL: change one byte in the original working-copy payload."""
        self.write(f"{self.folder}/report.md", b"Artificial evidence\r\n")
        with self.assertRaisesRegex(RuntimeError, "Evidence bytes differ"):
            self.verify()

    def test_updated_manifest_cannot_legitimize_modified_payload(self):
        """FAIL: update the manifest after altering the copy of the report."""
        path = self.write(f"{self.folder}/report.md", b"changed\r\n")
        manifest = self.root / self.folder / "SHA256SUMS.txt"
        rows = manifest.read_text().splitlines()
        rows[0] = f"{evidence.hash_bytes(path.read_bytes())}  report.md"
        self.write(f"{self.folder}/SHA256SUMS.txt", ("\n".join(rows) + "\n").encode())
        with self.assertRaisesRegex(RuntimeError, "Evidence bytes differ"):
            self.verify()

    def test_extra_untracked_evidence_fails(self):
        """FAIL: introduce an untracked report outside the anchored path inventory."""
        self.write(f"{self.folder}/other.md", b"synthetic extra\n")
        with self.assertRaisesRegex(RuntimeError, "Untracked evidence path"):
            self.verify()

    def test_deleted_evidence_fails(self):
        """FAIL: remove one path from the attested tree."""
        self.git("rm", "--quiet", f"{self.folder}/report.md")
        self.commit()
        with self.assertRaisesRegex(RuntimeError, "Documentary inventory or Git blob mismatch"):
            self.verify()

    def test_renamed_evidence_fails(self):
        """FAIL: rename a known path while preserving its bytes."""
        self.git("mv", f"{self.folder}/report.md", f"{self.folder}/renamed.md")
        self.commit()
        with self.assertRaisesRegex(RuntimeError, "Documentary inventory or Git blob mismatch"):
            self.verify()

    def test_committed_mode_change_fails(self):
        """FAIL: change the executable bit in the Git inventory."""
        self.git("update-index", "--chmod=+x", f"{self.folder}/report.md")
        self.git("-c", "user.name=Nightmares test", "-c", "user.email=synthetic@example.invalid",
                 "commit", "--quiet", "-m", "Synthetic evidence mode change")
        with self.assertRaisesRegex(RuntimeError, "Documentary inventory or Git blob mismatch"):
            self.verify()

    def test_altered_archive_fails(self):
        """FAIL: append an extra byte to the archive copy."""
        with (self.root / self.folder / "EVIDENCE.zip").open("ab") as archive:
            archive.write(b"\x00")
        with self.assertRaisesRegex(RuntimeError, "Evidence bytes differ"):
            self.verify()

    def test_false_archive_reference_fails(self):
        """FAIL: provide the wrong independently supplied archive digest."""
        with self.assertRaisesRegex(RuntimeError, "Evidence ZIP digest mismatch"):
            self.verify(replace(self.pin, archive_sha256="0" * 64))

    def test_wrong_documentary_tree_fails(self):
        """FAIL: reference a different Git tree while keeping the commit."""
        with self.assertRaisesRegex(RuntimeError, "Documentary tree mismatch"):
            self.verify(replace(self.pin, tree=self.base_tree))

    def test_zip_path_outside_inventory_fails(self):
        """FAIL: archive contains a synthetic member outside its declared root."""
        self.verify()
        pin = self.delivery(b"artificial\n", zip_member="../report.md")
        with self.assertRaisesRegex(RuntimeError, "Unsafe or ambiguous evidence path"):
            self.verify(pin)

    def test_ambiguous_path_fails(self):
        """FAIL: two spellings collide on a case-insensitive filesystem."""
        with self.assertRaisesRegex(RuntimeError, "Unsafe or ambiguous evidence path"):
            evidence.checked_paths(["report.md", "Report.md"])

    def test_synthetic_sensitive_content_fails(self):
        """FAIL: the existing scan flags an artificial credential-like pattern."""
        token = ("AI" + "za" + "Z" * 35).encode()
        pin = self.delivery(token + b"\n")
        with self.assertRaisesRegex(RuntimeError, "Sensitive-value pattern"):
            self.verify(pin)

    def test_local_inventory_manifest_and_payload_cannot_self_authorize(self):
        """FAIL: a replacement archive, manifest and inventory differ from the approved pin."""
        replacement = self.delivery(b"replacement evidence\n")
        self.write(f"{self.folder}/inventory.json", b'{"self_approved":true}\n')
        self.commit()
        self.assertNotEqual(replacement.commit, self.pin.commit)
        with self.assertRaisesRegex(RuntimeError, "Documentary inventory or Git blob mismatch"):
            self.verify()

    def test_trailing_whitespace_in_technical_code_fails(self):
        """FAIL: code with trailing spaces remains subject to strict whitespace."""
        self.write("ci/approved.py", b"# changed fixture \n")
        self.commit()
        with self.assertRaises(subprocess.CalledProcessError) as error:
            integrity.strict_whitespace(self.base, self.verify()["crlf_paths"])
        self.assertIn(b"ci/approved.py", error.exception.output)

    def test_unattested_crlf_in_technical_code_fails(self):
        """FAIL: committed CRLF in technical code receives no evidence exception."""
        self.write("ci/approved.py", b"# changed fixture\r\n")
        self.commit()
        with self.assertRaises(subprocess.CalledProcessError) as error:
            integrity.strict_whitespace(self.base, self.verify()["crlf_paths"])
        self.assertIn(b"ci/approved.py", error.exception.output)

    def test_attested_crlf_does_not_hide_trailing_spaces(self):
        """FAIL: a CRLF report with ordinary trailing spaces still violates whitespace."""
        pin = self.delivery(b"artificial evidence \r\n")
        with self.assertRaises(subprocess.CalledProcessError) as error:
            integrity.strict_whitespace(self.base, self.verify(pin)["crlf_paths"])
        self.assertIn(b"report.md", error.exception.output)

    def test_approved_technical_edit_passes(self):
        """PASS: an edit to the permitted technical path with unchanged scope."""
        self.write("ci/approved.py", b"# changed fixture\n")
        self.commit()
        integrity.verify_technical_delta(self.pin.commit, {"ci/approved.py"}, set())

    def test_technical_edit_outside_scope_fails(self):
        """FAIL: even clean committed code outside the permitted paths is rejected."""
        self.write("ci/extra.py", b"# outside technical scope\n")
        self.commit()
        with self.assertRaisesRegex(RuntimeError, "outside the M012.2-R3 technical scope"):
            integrity.verify_technical_delta(self.pin.commit, {"ci/approved.py"}, set())


if __name__ == "__main__":
    unittest.main(verbosity=2)
