import importlib.metadata as md
from pathlib import Path
import json
import subprocess
import sys
import hashlib
import os

from playwright.sync_api import sync_playwright

manifest = json.loads(Path("ci/suites.json").read_bytes())
packages = dict(line.split("==") for line in Path("ci/requirements.txt").read_text().splitlines() if line)
actual = {name: md.version(name) for name in packages}
if packages != actual or actual["playwright"] != manifest["runtimes"]["playwright"]:
    sys.exit("Python test-dependency pin mismatch")
emulator = Path(os.environ["FIREBASE_EMULATORS_PATH"]) / "firebase-database-emulator-v4.11.2.jar"
with emulator.open("rb") as stream:
    emulator_hash = hashlib.file_digest(stream, "sha256").hexdigest()
if emulator_hash != "b70d99344caf17c98b6f910fa8f6edf32a7c016cb1035e8915f70d38901eb97f":
    sys.exit("RTDB distribution digest mismatch")
with sync_playwright() as pw:
    chrome_path = Path(pw.chromium.executable_path)
    browser = pw.chromium.launch(chromium_sandbox=True, executable_path=chrome_path)
    browser_version = browser.version
    browser.close()
    with chrome_path.open("rb") as stream:
        chrome_hash = hashlib.file_digest(stream, "sha256").hexdigest()
result = {"python": sys.version.split()[0], "packages": actual, "playwright_requires": md.requires("playwright"),
          "chromium": browser_version, "chromium_path": str(chrome_path), "chromium_sha256": chrome_hash,
          "rtdb_sha256": emulator_hash, "npm_lock_sha256": hashlib.sha256(Path("ci/firebase/package-lock.json").read_bytes()).hexdigest()}
print(json.dumps(result, indent=2))
