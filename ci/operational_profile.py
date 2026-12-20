"""Offline, explicitly approved input for the definitive Hosting projections."""
from dataclasses import dataclass, field
from hashlib import sha256
import json
from pathlib import Path
import re

import phase_a_profile


QUALIFIED_COMMIT = "e6817ca503c31a9f6606f2f4a3b97a8b7c2c8868"
QUALIFIED_TREE = "aec38f4caf6a1c0f18751c76f1c893d03807d655"
PROFILE = "firebase-hosting-definitive-fixture"
DEFINITIVE = "firebase-hosting-definitive"
PROFILES = (PROFILE, DEFINITIVE)
ORIGIN = "https://nightmares-definitive-hosting.invalid"
SITE = "nightmares-definitive-fixture"
CONFIG = {
    "projectId": "nightmares-definitive-fixture",
    "authDomain": "nightmares-definitive-auth.invalid",
    "databaseURL": "https://nightmares-definitive-db.invalid",
}
NAMESPACE = "definitive"
STORAGE_PREFIX = "twotn-player-definitive:"
CONFIG_SHA256 = "e02249fbb44bc0f3cb298f33888a6c47965a74e4949d46cb81f166cba332e7a8"
MASTER_SHA256 = "526cd224f5431a08d733620ea6ed434b5ba006f9edee3f413277466d697901e6"
RESERVED_PLAYER_SHA256 = "787f5f57e337b73ffc897a1ecab99b20db3f6a35c54bccdb9a2e891ea11a3ebc"
FIXTURE_KEY = "nightmares-definitive-fixture-only"
INPUT_FIELDS = {"schema", "profile", "origin", "site", "projectId", "authDomain", "databaseURL",
                "masterUid", "masterUidSha256"}
DIGEST = re.compile(r"[a-f0-9]{64}\Z")
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\Z")
TARGET = re.compile(r"[a-z][a-z0-9-]{3,28}[a-z0-9]\Z")
FIREBASE_HOST = re.compile(r"(?<![a-z0-9.-])[a-z0-9.-]+\.(?:firebaseapp\.com|web\.app|firebaseio\.com|"
                           r"firebasedatabase\.app)(?![a-z0-9.-])", re.I)

EXPECTED_POLICY = {
    "profile": PROFILE,
    "origin": ORIGIN,
    **CONFIG,
    "hosting_target_reference": SITE,
    "path_prefix": phase_a_profile.PREFIX,
    "profile_files": sorted(phase_a_profile.STAGE_FILES),
    "config_sha256": CONFIG_SHA256,
    "master_uid_sha256": MASTER_SHA256,
    "namespace": NAMESPACE,
    "storage_prefix": STORAGE_PREFIX,
    "fixture_only": True,
}
EXTERNAL_POLICY = {
    "profiles": list(PROFILES),
    "input_schema": 1,
    "input_fields": sorted(INPUT_FIELDS),
    "independent_input_sha256": True,
    "path_prefix": phase_a_profile.PREFIX,
    "profile_files": sorted(phase_a_profile.STAGE_FILES),
    "namespace": NAMESPACE,
    "storage_prefix": STORAGE_PREFIX,
    "master_binding_path": phase_a_profile.PREFIX + phase_a_profile.CONFIG,
    "master_binding_field": "masterUid",
}


@dataclass(frozen=True)
class Definition:
    profile: str
    origin: str
    site: str
    project_id: str
    auth_domain: str
    database_url: str
    master_uid: str = field(repr=False)
    master_fingerprint: str
    input_sha256: str

    @property
    def fixture_only(self):
        return self.profile == PROFILE

    @property
    def config(self):
        return {"projectId": self.project_id, "authDomain": self.auth_domain, "databaseURL": self.database_url}


def config_fingerprint(config):
    raw = json.dumps(config, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return sha256(raw).hexdigest()


def validate_policy(policy, identities):
    if (policy != EXPECTED_POLICY or policy["fixture_only"] is not True
            or config_fingerprint(CONFIG) != CONFIG_SHA256):
        raise ValueError("Definitive fixture policy or configuration differs")
    if not isinstance(identities, dict) or set(identities) != {"master", "reserved_player"}:
        raise ValueError("Definitive fixture identity fields differ")
    validate_binding(identities["master"], MASTER_SHA256, True)
    validate_binding(identities["reserved_player"], RESERVED_PLAYER_SHA256, True)


def validate_binding(value, fingerprint, fixture_only):
    if (not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9]{28}", value)
            or not isinstance(fingerprint, str) or not DIGEST.fullmatch(fingerprint)
            or sha256(value.encode("ascii")).hexdigest() != fingerprint):
        raise ValueError("Definitive Master binding differs from approved fingerprint")
    synthetic = value.startswith("NightmaresCISynthetic")
    if synthetic != fixture_only or (not fixture_only and fingerprint in {
            MASTER_SHA256, RESERVED_PLAYER_SHA256, phase_a_profile.STAGE_POLICY["master_uid_sha256"]}):
        raise ValueError("Definitive Master binding belongs to a different profile")


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate external profile field")
        result[key] = value
    return result


def https_host(value):
    host = value.removeprefix("https://")
    if not HOST.fullmatch(host) or value != "https://" + host:
        raise ValueError("Expected canonical HTTPS profile coordinate")
    return host


def validate_coordinates(definition):
    origin_host = https_host(definition.origin)
    database_host = https_host(definition.database_url)
    if not (TARGET.fullmatch(definition.site) and TARGET.fullmatch(definition.project_id)
            and HOST.fullmatch(definition.auth_domain)):
        raise ValueError("Invalid definitive target coordinate")
    if definition.fixture_only:
        if (definition.origin, definition.site, definition.config, definition.master_fingerprint) != (
                ORIGIN, SITE, CONFIG, MASTER_SHA256):
            raise ValueError("Definitive synthetic input differs from pinned fixture")
        return
    if (definition.site in {SITE, phase_a_profile.HOSTING_TARGET, phase_a_profile.PROJECT}
            or definition.project_id in {CONFIG["projectId"], phase_a_profile.HOSTING_TARGET, phase_a_profile.PROJECT}
            or definition.origin == "https://mickylink7.github.io"):
        raise ValueError("Definitive target overlaps another environment")
    for host in (origin_host, definition.auth_domain, database_host):
        if (host.endswith((".invalid", ".test", ".example", ".localhost"))
                or any(marker in host for marker in (phase_a_profile.HOSTING_TARGET, SITE,
                        phase_a_profile.PROJECT, "phase-a-staging", "phase-a-auth", "phase-a-database"))):
            raise ValueError("Definitive target overlaps staging or a synthetic environment")
    if origin_host.endswith((".web.app", ".firebaseapp.com")) and origin_host not in {
            definition.site + ".web.app", definition.site + ".firebaseapp.com"}:
        raise ValueError("Hosting origin and site differ")
    if not database_host.endswith((".firebaseio.com", ".firebasedatabase.app")):
        raise ValueError("Definitive RTDB host is not a Firebase endpoint")


def load_input(profile, input_path, approved_sha256, repository):
    """Read once, require an independently supplied SHA-256, never contact Hosting."""
    if profile not in PROFILES:
        if input_path is not None or approved_sha256 is not None:
            raise ValueError("External profile input is not allowed for this profile")
        return None
    if input_path is None or not isinstance(approved_sha256, str) or not DIGEST.fullmatch(approved_sha256):
        raise ValueError("External profile and independently approved SHA-256 are required")
    path = Path(input_path)
    if not path.is_absolute() or path.drive.startswith("\\\\"):
        raise ValueError("External profile must use an absolute local path")
    try:
        resolved = path.resolve(strict=True)
        if (path != resolved or not resolved.is_file() or resolved.is_relative_to(Path(repository).resolve())
                or any((parent / ".git").exists() for parent in resolved.parents)):
            raise ValueError("External profile must be a regular file outside any checkout")
        with resolved.open("rb") as stream:
            raw = stream.read(16385)
    except (OSError, RuntimeError):
        raise ValueError("External profile cannot be read") from None
    if not raw or len(raw) > 16384 or sha256(raw).hexdigest() != approved_sha256:
        raise ValueError("External profile differs from independently approved SHA-256")
    try:
        document = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_fields)
    except (UnicodeError, ValueError):
        raise ValueError("Invalid external profile JSON") from None
    if (not isinstance(document, dict) or set(document) != INPUT_FIELDS or type(document["schema"]) is not int
            or document["schema"] != 1 or document["profile"] != profile
            or any(not isinstance(document[name], str) for name in INPUT_FIELDS - {"schema"})):
        raise ValueError("External profile schema or selection differs")
    definition = Definition(profile, document["origin"], document["site"], document["projectId"],
                            document["authDomain"], document["databaseURL"], document["masterUid"],
                            document["masterUidSha256"], approved_sha256)
    validate_binding(definition.master_uid, definition.master_fingerprint, definition.fixture_only)
    validate_coordinates(definition)
    return definition


def binding_line(definition):
    return f"export const masterUid = {json.dumps(definition.master_uid)};\n".encode("utf-8")


def configuration_module(definition):
    validate_binding(definition.master_uid, definition.master_fingerprint, definition.fixture_only)
    expected = json.dumps(definition.config, separators=(",", ":"))
    origin = json.dumps(definition.origin)
    key_check = (f"config.apiKey !== {json.dumps(FIXTURE_KEY)}" if definition.fixture_only else
                 "typeof config.apiKey !== 'string' || !/^AIza[A-Za-z0-9_-]{35}$/.test(config.apiKey)")
    fixture_shape = ("        Object.keys(config).length !== Object.keys(expected).length + 1 ||\n"
                     if definition.fixture_only else "")
    return binding_line(definition) + f"""const expected = Object.freeze({expected});
const origin = {origin};
const initUrl = origin + '/__/firebase/init.json';
const routes = ['/nightmares-master/alpha-050-rules-rc/', '/nightmares-master/player-050-rules-rc/'];

export async function readDefinitiveConfig() {{
    if (location.origin !== origin || location.search || location.hash ||
        !routes.some(route => location.pathname === route || location.pathname === route + 'index.html')) {{
        throw Error('FIREBASE_DEFINITIVE_ORIGIN_MISMATCH');
    }}
    const response = await fetch('/__/firebase/init.json', {{
        credentials: 'omit', cache: 'no-store', redirect: 'error',
    }});
    if (!response.ok || response.redirected || response.url !== initUrl) {{
        throw Error('FIREBASE_DEFINITIVE_CONFIGURATION_UNAVAILABLE');
    }}
    const config = await response.json();
    if (!config || typeof config !== 'object' || Array.isArray(config) ||
{fixture_shape}        Object.keys(expected).some(key => config[key] !== expected[key]) || {key_check}) {{
        throw Error('FIREBASE_DEFINITIVE_CONFIGURATION_MISMATCH');
    }}
    return Object.freeze({{...expected, apiKey:config.apiKey}});
}}
""".encode("utf-8")


def project(path, raw, identities, definition):
    validate_binding(definition.master_uid, definition.master_fingerprint, definition.fixture_only)
    validate_binding(identities["reserved_player"], RESERVED_PLAYER_SHA256, True)
    if path not in phase_a_profile.STAGE_FILES:
        raise ValueError("Unexpected definitive projection path")
    if path == phase_a_profile.CONFIG:
        return configuration_module(definition)
    projected = phase_a_profile.project_hosting(
        path, raw, {**identities, "master": definition.master_uid}, definition.origin, definition.config,
        True, name=NAMESPACE, storage_prefix=STORAGE_PREFIX, personal_environment=NAMESPACE,
    )
    if path == phase_a_profile.PLAYER_HTML:
        # The definitive namespace is available only on its pinned origin and route.
        text = projected.decode("utf-8")
        previous_hash = phase_a_profile.script_hash(text)
        if text.count(previous_hash) != 1:
            raise ValueError("Definitive inline CSP hash differs")
        text = phase_a_profile.once(text, r"(?ms)^  const loopback=.*?\n  const environment=.*?;\n",
                                    "  const environment='standard';\n")
        text = phase_a_profile.once(text, r"(?m)^  const localPath=.*;\n", "")
        text = phase_a_profile.once(text, r"(?m)^    loopback&&localPath\?[^\n]*:\n", "")
        return text.replace(previous_hash, phase_a_profile.script_hash(text)).encode("utf-8")
    if path not in {phase_a_profile.CLOUD_STORE, phase_a_profile.MASTER_CLOUD,
                    phase_a_profile.PLAYER_CLOUD, phase_a_profile.DEPLOYMENT}:
        return projected
    text = projected.decode("utf-8")
    text = text.replace("readStageConfig", "readDefinitiveConfig")
    text = text.replace("stagingMaster", "definitiveMaster")
    text = text.replace("FIREBASE_STAGING_CONFIGURATION_MISMATCH", "FIREBASE_DEFINITIVE_CONFIGURATION_MISMATCH")
    if path == phase_a_profile.CLOUD_STORE:
        if definition.fixture_only:
            text = phase_a_profile.once(text, r"(?m)^const base=.*\n", "")
            loader = "()=>Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-database.js')])"
            text = phase_a_profile.once(text, re.escape(loader),
                                        "()=>Promise.reject(Error('FIREBASE_DEFINITIVE_FIXTURE_TRANSPORT_DISABLED'))")
        key_check = (f"config.apiKey!=={json.dumps(FIXTURE_KEY)}" if definition.fixture_only else
                     "typeof config.apiKey!=='string'||!/^AIza[A-Za-z0-9_-]{35}$/.test(config.apiKey)")
        text = phase_a_profile.once(text, r"\|\|uid!==masterUid\)", lambda _:
                                    f"||config.authDomain!=={json.dumps(definition.auth_domain)}"
                                    f"||{key_check}||uid!==masterUid)")
    elif path == phase_a_profile.DEPLOYMENT:
        if definition.fixture_only:
            text = phase_a_profile.once(text, r"(?s)\nexport function loadCompanionSdk\(mode\) \{.*?\n\}\n",
                                        "\nexport const loadCompanionSdk = unavailable;\n")
            text = text.replace("FIREBASE_AUTH_PENDING_PHASE_A", "FIREBASE_DEFINITIVE_FIXTURE_TRANSPORT_DISABLED")
        key_check = (f"config.apiKey !== {json.dumps(FIXTURE_KEY)}" if definition.fixture_only else
                     "typeof config.apiKey !== 'string' || !/^AIza[A-Za-z0-9_-]{35}$/.test(config.apiKey)")
        text = phase_a_profile.once(text, r"config\.databaseURL !== DEPLOYMENT\.databaseURL\)", lambda _:
                                    f"config.databaseURL !== DEPLOYMENT.databaseURL || {key_check})")
    return text.encode("utf-8")


def scan_input_binding(path, data, definition):
    """Return the bytes to scan, with only the exact approved Master export omitted."""
    if path == phase_a_profile.CONFIG:
        expected = binding_line(definition)
        if not data.startswith(expected) or data.count(expected) != 1:
            raise ValueError("Unexpected definitive Master binding field")
        return data[len(expected):]
    return data


def check_isolation(path, data, definition):
    text = data.decode("utf-8-sig")
    if re.search(r"mickylink7\.github\.io|__nightmares-local/|nightmares-06d3-m0051-stage|"
                 r"twotn-player-m0051-staging|phase-a-(?:staging(?:\.invalid|-fixture)|auth\.invalid|database\.invalid)|"
                 r"190-phase-a-staging|200-staging(?:-fixture)?|200-local-emulator", text, re.I):
        raise ValueError(f"Different environment in definitive asset {path}")
    allowed = {https_host(definition.origin), definition.auth_domain, https_host(definition.database_url)}
    if any(match.group(0).lower() not in allowed for match in FIREBASE_HOST.finditer(text)):
        raise ValueError(f"Unexpected Firebase host in definitive asset {path}")
    if not definition.fixture_only and re.search(r"nightmares-definitive-(?:fixture|hosting\.invalid|auth\.invalid|db\.invalid)|"
                                                r"FIREBASE_DEFINITIVE_FIXTURE_TRANSPORT_DISABLED", text, re.I):
        raise ValueError(f"Synthetic transport in definitive asset {path}")
