"""Exercise the qualification guards against real temporary Git objects."""
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
import unittest

import qualify
import source
import synthetic_payload as payload

WORKFLOW = ".github/workflows/nightmares-r5201-qualification.yml"


class FixtureRepo:
    def __init__(self, path):
        self.path = path
        self.env = {**source.git_env(), "GIT_AUTHOR_NAME": "Synthetic",
                    "GIT_AUTHOR_EMAIL": "synthetic@example.invalid", "GIT_COMMITTER_NAME": "Synthetic",
                    "GIT_COMMITTER_EMAIL": "synthetic@example.invalid",
                    "GIT_AUTHOR_DATE": "2000-01-01T00:00:00+00:00",
                    "GIT_COMMITTER_DATE": "2000-01-01T00:00:00+00:00"}
        self.run("init", "--quiet", "--initial-branch=fixture")

    def run(self, *args):
        return subprocess.check_output(
            ["git", "-c", "core.autocrlf=false", "-C", str(self.path), *args],
            env=self.env, stderr=subprocess.PIPE,
        )

    def put(self, path, data):
        file = self.path / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
        self.run("add", "--", path)

    def commit(self, label):
        self.run("commit", "--quiet", "--no-gpg-sign", "-m", label)
        return source.rev(self.path, "HEAD")

    def entries(self, ref):
        return source.tree_entries(self.path, ref)


class SourceTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory(prefix="r5201-test-")
        self.addCleanup(temporary.cleanup)
        self.fixture = FixtureRepo(Path(temporary.name))
        self.repo = self.fixture.path
        self.fixture.put(source.PLAYER, b"synthetic baseline\n")
        self.base = self.fixture.commit("fixture baseline")

    def create_runtime(self):
        self.fixture.put(source.PLAYER, b"synthetic approved runtime\n")
        self.fixture.put("tests/synthetic.mjs", b"export const fixture = true;\n")
        tip = self.fixture.commit("fixture runtime")
        before, after = self.fixture.entries(self.base), self.fixture.entries(tip)
        lock = {"old_player_blob": before[source.PLAYER][2], "files": []}
        for path in (source.PLAYER, "tests/synthetic.mjs"):
            mode, _, oid = after[path]
            data = source.blob(self.repo, oid)
            lock["files"].append({"path": path, "status": "M" if path in before else "A",
                                  "mode": mode, "blob": oid, "bytes": len(data), "sha256": source.sha(data)})
        source.verify_runtime_delta(self.repo, before, after, lock)
        return tip, lock

    def add_technical_paths(self):
        for path in sorted(source.TECHNICAL):
            self.fixture.put(path, ("entry " + path + "\n").encode())

    def test_exact_parent_and_tree(self):
        tip, _ = self.create_runtime()
        tree, base_tree = (source.rev(self.repo, ref + "^{tree}") for ref in (tip, self.base))
        source.verify_lineage(self.repo, tip, tree, self.base, base_tree)
        with self.assertRaisesRegex(ValueError, "Unexpected direct parent"):
            source.verify_lineage(self.repo, tip, tree, tip, tree)
        with self.assertRaisesRegex(ValueError, "Unexpected commit tree"):
            source.verify_lineage(self.repo, tip, base_tree, self.base, base_tree)
        with self.assertRaisesRegex(ValueError, "Unexpected parent tree"):
            source.verify_lineage(self.repo, tip, tree, self.base, tree)

    def test_altered_runtime_html(self):
        _, lock = self.create_runtime()
        self.fixture.put(source.PLAYER, b"synthetic altered runtime\n")
        after = self.fixture.commit("fixture changed player")
        with self.assertRaisesRegex(ValueError, "Runtime blob.*index.html"):
            source.verify_runtime_delta(self.repo, self.fixture.entries(self.base), self.fixture.entries(after), lock)

    def test_altered_other_runtime_blob(self):
        _, lock = self.create_runtime()
        self.fixture.put("tests/synthetic.mjs", b"export const fixture = false;\n")
        after = self.fixture.commit("fixture changed test")
        with self.assertRaisesRegex(ValueError, "Runtime blob.*synthetic.mjs"):
            source.verify_runtime_delta(self.repo, self.fixture.entries(self.base), self.fixture.entries(after), lock)

    def test_technical_exact_additions_and_extra_path(self):
        tip, _ = self.create_runtime()
        self.add_technical_paths()
        technical = self.fixture.commit("fixture technical additions")
        source.verify_additions(self.fixture.entries(tip), self.fixture.entries(technical))
        self.fixture.put("unexpected.txt", b"extra\n")
        extra = self.fixture.commit("fixture extra file")
        with self.assertRaisesRegex(ValueError, "Technical path delta"):
            source.verify_additions(self.fixture.entries(tip), self.fixture.entries(extra))

    def test_technical_wrong_mode(self):
        tip, _ = self.create_runtime()
        self.add_technical_paths()
        self.fixture.run("update-index", "--chmod=+x", "--", WORKFLOW)
        technical = self.fixture.commit("fixture executable workflow")
        with self.assertRaisesRegex(ValueError, "mode 100644"):
            source.verify_additions(self.fixture.entries(tip), self.fixture.entries(technical))

    def test_technical_runtime_changes(self):
        tip, _ = self.create_runtime()
        self.add_technical_paths()
        self.fixture.put("tests/synthetic.mjs", b"export const fixture = false;\n")
        technical = self.fixture.commit("fixture technical and runtime modifications")
        with self.assertRaisesRegex(ValueError, "Technical path delta"):
            source.verify_additions(self.fixture.entries(tip), self.fixture.entries(technical))

    def test_dirty_checkout(self):
        source.verify_checkout(self.repo)
        (self.repo / "untracked.txt").write_bytes(b"fixture\n")
        with self.assertRaisesRegex(ValueError, "checkout must be clean"):
            source.verify_checkout(self.repo)

    def test_replaced_objects(self):
        tip, _ = self.create_runtime()
        self.fixture.run("replace", self.base, tip)
        with self.assertRaisesRegex(ValueError, "Replacement objects"):
            source.verify_checkout(self.repo)


class ContractTests(unittest.TestCase):
    def test_actual_runtime_and_immutable_lock(self):
        source.verify_lineage(source.ROOT, source.RUNTIME, source.RUNTIME_TREE, source.PARENT, source.PARENT_TREE)
        raw = (source.ROOT / source.LOCK).read_bytes()
        lock = source.read_lock(raw)
        source.verify_runtime_delta(source.ROOT, source.tree_entries(source.ROOT, source.PARENT),
                                    source.tree_entries(source.ROOT, source.RUNTIME), lock)
        # Re-encoding the same data also violates the independently approved byte digest.
        for changed in (raw + b"\n", json.dumps(lock, sort_keys=True).encode()):
            with self.assertRaisesRegex(ValueError, "lock digest differs"):
                source.read_lock(changed)

    def test_context_repository_event_ref_and_sha(self):
        head = source.RUNTIME
        env = {"GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": source.REPOSITORY, "GITHUB_EVENT_NAME": "push",
               "GITHUB_REF": source.REF, "GITHUB_SHA": head}
        source.verify_context(env, head)
        for key, value in (("GITHUB_ACTIONS", "false"), ("GITHUB_REPOSITORY", "synthetic/test"),
                           ("GITHUB_EVENT_NAME", "pull_request"), ("GITHUB_REF", "refs/heads/another"),
                           ("GITHUB_SHA", source.PARENT)):
            with self.subTest(key=key), self.assertRaises(ValueError):
                source.verify_context({**env, key: value}, head)

    def test_wrong_payload_source(self):
        with self.assertRaisesRegex(ValueError, "exact accepted runtime"):
            payload.payload_inventory(source.ROOT, source.PARENT)

    def test_wrong_player_csp(self):
        data = source.blob(source.ROOT, payload.PLAYER_BLOB)
        payload.verify_player_csp(data)
        changed = data.replace(b"<script>", b"<script>\n/* synthetic mutation */", 1)
        self.assertNotEqual(data, changed)
        with self.assertRaisesRegex(ValueError, "inline CSP digest differs"):
            payload.verify_player_csp(changed)

    def test_missing_and_nonpassing_supplements(self):
        history = {"job": "package", "status": "PASS"}
        fixture = {"runtime": source.RUNTIME, "paths": 87, "deterministic": True,
                   "release_eligible": False, "clock_enabled": False}
        versions = qualify.TAP_COUNTS
        qualify.require_supplements(history, fixture, versions)
        for current in ((None, fixture, versions), ({**history, "status": "FAIL"}, fixture, versions),
                        (history, None, versions), (history, {**fixture, "deterministic": False}, versions),
                        (history, fixture, None), (history, fixture, {**versions, "skipped": 1})):
            with self.assertRaises(ValueError):
                qualify.require_supplements(*current)
        tap = "\n".join(f"# {key} {count}" for key, count in versions.items())
        self.assertEqual(qualify.tap_counts(tap), versions)
        with self.assertRaisesRegex(ValueError, "TAP summary differs"):
            qualify.tap_counts(tap.replace("# skipped 0", "# skipped 1"))

    def test_payload_all_paths_identical_in_technical_tree(self):
        contract = source.verify_source()
        expected = payload.payload_inventory(source.ROOT, source.RUNTIME)
        technical = source.tree_entries(source.ROOT, contract["technical_commit"])
        self.assertEqual(len(expected), 87)
        for path, (mode, oid) in expected.items():
            self.assertEqual(technical[path], (mode, "blob", oid))

    def test_lab_lock_and_real_blob_mutations(self):
        raw = (source.ROOT / source.LAB_LOCK).read_bytes()
        lock = source.read_lab_lock(raw)
        before = source.tree_entries(source.ROOT, source.RUNTIME)
        after = source.tree_entries(source.ROOT, source.rev(source.ROOT, "HEAD"))
        source.verify_lab_delta(source.ROOT, before, after, lock)
        with self.assertRaisesRegex(ValueError, "LAB lock digest"):
            source.read_lab_lock(raw + b"\n")
        for path in source.LAB_PATHS:
            with self.subTest(path=path):
                with self.assertRaisesRegex(ValueError, "Approved LAB blob or mode"):
                    source.verify_lab_delta(source.ROOT, before, {**after, path: before[path]}, lock)
                with self.assertRaisesRegex(ValueError, "Approved LAB blob or mode"):
                    source.verify_lab_delta(source.ROOT, before,
                                            {**after, path: ("100755", *after[path][1:])}, lock)

    def test_audit_diagnostic_does_not_publish_raw_data_or_claim_pass(self):
        with TemporaryDirectory() as directory:
            out = Path(directory)
            log = out / "audit-command.log"
            log.write_text("npm high or critical advisory blocks the gate\nsynthetic-private-marker")
            formal = out / "formal"
            formal.mkdir()
            levels = dict(info=0, low=0, moderate=0, high=1, critical=0, total=1)
            (formal / "npm-audit.json").write_text(json.dumps({
                "metadata": {"vulnerabilities": levels}, "ignored": "synthetic-private-marker"
            }))
            report = qualify.audit_diagnostic(out, 1)
            self.assertEqual(report["stage"], "npm_policy")
            self.assertEqual(report["exit_code"], 1)
            self.assertEqual(report["result"], "not_attested")
            self.assertEqual(report["npm_severity"], levels)
            self.assertNotIn("synthetic-private-marker", json.dumps(report))
            log.write_text("urllib.error.URLError: synthetic-private-marker")
            (formal / "npm-audit.json").write_text("invalid")
            report = qualify.audit_diagnostic(out, 1)
            self.assertEqual(report["stage"], "registry_or_transport")
            self.assertEqual(report["npm_report"], "unreadable")
            self.assertNotIn("synthetic-private-marker", json.dumps(report))

    def test_workflow_structure(self):
        # The file uses YAML's JSON-compatible flow syntax, parsed with the standard library.
        workflow = json.loads((source.ROOT / WORKFLOW).read_bytes())
        historic = source.git(source.ROOT, "show", f"{source.PARENT}:.github/workflows/nightmares-ci.yml").decode()
        approved_actions = set(re.findall(r"uses: ([\w/-]+@[0-9a-f]{40})", historic))
        self.assertEqual(workflow["on"], {"push": {"branches": [source.REF.removeprefix("refs/heads/")]}})
        self.assertEqual(workflow["permissions"], {"contents": "read"})
        for forbidden in ("pull_request_target", "secrets.", "id-token", "continue-on-error", "workflow_dispatch"):
            self.assertNotIn(forbidden, json.dumps(workflow))
        jobs = workflow["jobs"]
        required = list(qualify.SUITES["required_jobs"])
        self.assertEqual(set(jobs), {*required, "gate"})
        self.assertEqual(jobs["gate"]["needs"], required)
        self.assertEqual(jobs["gate"]["if"], "$" + "{{ always() }}")
        all_steps = [step for job in jobs.values() for step in job["steps"]]
        self.assertEqual({step["uses"] for step in all_steps if "uses" in step}, approved_actions)
        for name, job in jobs.items():
            self.assertEqual(job["runs-on"], "ubuntu-22.04")
            self.assertNotIn("permissions", job)
            self.assertNotIn("environment", job)
            if name != 'gate':
                self.assertNotIn('if', job)
            checkout, python, context = job["steps"][:3]
            self.assertEqual(checkout["with"], {"persist-credentials": False, "fetch-depth": 0})
            self.assertEqual(python["with"], {"python-version": qualify.SUITES["runtimes"]["python"]})
            self.assertEqual(context["run"], "python -B ci/r5201/qualify.py context")
            check = next(step for step in job["steps"] if step.get("id") == "check")
            command = name if name in {"integrity", "javascript"} else f"native --job {name}"
            self.assertIn(f"qualify.py {command} ", check["run"])
            if name == "gate":
                self.assertEqual(check["env"], {"CI_NEEDS": "$" + "{{ toJSON(needs) }}"})
            else:
                self.assertNotIn("env", check)
                self.assertEqual(job["outputs"], {"result": "$" + "{{ steps.check.outputs.result }}"})
            upload = job["steps"][-1]
            self.assertEqual(upload["with"]["retention-days"], 1)
            prefix = "$" + "{{ runner.temp }}" + f"/r5201-public-{name}/"
            expected = {prefix + name + ".json"}
            if name == "javascript":
                expected.add(prefix + "payload-inventory.json")
            if name == "audit":
                expected.add(prefix + "audit-diagnostic.json")
                self.assertEqual(job["steps"][-2]["if"], "$" + "{{ always() }}")
                self.assertIn("native_diagnostic_unavailable", job["steps"][-2]["run"])
                self.assertEqual(upload["if"], "$" + "{{ always() }}")
            self.assertEqual(set(upload["with"]["path"].splitlines()), expected)


if __name__ == "__main__":
    unittest.main()
