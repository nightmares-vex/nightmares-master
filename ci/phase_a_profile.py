"""Firebase Hosting stage projection and the transport-free Phase A fixture."""
import json
from hashlib import sha256
import re
from urllib.request import build_opener, HTTPRedirectHandler

from project_deployment import script_hash


PROFILE = "staging-fixture"
STAGING = "firebase-hosting-staging"
ORIGIN = "https://phase-a-staging.invalid"
PROJECT = "phase-a-staging-fixture"
AUTH_DOMAIN = "phase-a-auth.invalid"
DATABASE_URL = "https://phase-a-database.invalid"
PREFIX = "nightmares-master/"
HOSTING_TARGET = "nightmares-06d3-m0051-stage"
STAGE_ORIGIN = f"https://{HOSTING_TARGET}.web.app"
STAGE_AUTH = f"{HOSTING_TARGET}.firebaseapp.com"
STAGE_DATABASE = f"https://{HOSTING_TARGET}-default-rtdb.europe-west1.firebasedatabase.app"
SDK = "https://www.gstatic.com/firebasejs/13.4.0/"

LEGACY = "alpha-020-b06d2-rc/js"
MASTER = "alpha-050-rules-rc"
PLAYER = "player-050-rules-rc"
CONFIG = f"{LEGACY}/firebase-config.js"
BINDINGS = f"{LEGACY}/bindings.js"
CLOUD_STORE = f"{LEGACY}/cloud-store.js"
ENVIRONMENT = f"{LEGACY}/environment.js"
DEPLOYMENT = f"{PLAYER}/deployment.mjs"
MASTER_CLOUD = f"{MASTER}/js/candidate-cloud.js"
PLAYER_CLOUD = f"{PLAYER}/campaign.mjs"
MASTER_HTML = f"{MASTER}/index.html"
PLAYER_HTML = f"{PLAYER}/index.html"
FILES = {CONFIG, BINDINGS, CLOUD_STORE, ENVIRONMENT, DEPLOYMENT, MASTER_HTML, PLAYER_HTML,
         f"{MASTER}/sw.js", f"{PLAYER}/sw.js"}
STAGE_FILES = FILES | {MASTER_CLOUD, PLAYER_CLOUD}

EXPECTED_POLICY = {
    "profile": PROFILE,
    "origin": ORIGIN,
    "projectId": PROJECT,
    "hosting_target_reference": HOSTING_TARGET,
    "path_prefix": PREFIX,
    "profile_files": sorted(FILES),
}

STAGE_POLICY = {
    "profile": STAGING,
    "origin": STAGE_ORIGIN,
    "projectId": HOSTING_TARGET,
    "authDomain": STAGE_AUTH,
    "databaseURL": STAGE_DATABASE,
    "hosting_target_reference": HOSTING_TARGET,
    "path_prefix": PREFIX,
    "profile_files": sorted(STAGE_FILES),
    "master_uid_sha256": "51bf1e5c2146e8c77bb0eaab6454b6589d49b321145ae5ecdd5878ba8d0698e6",
}
NO_TRANSPORT = "throw Error('FIREBASE_AUTH_PENDING_PHASE_A');"


class NoProfileRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read_attested_master():
    # The current public staging profile supplies only the owner-attested synthetic role ID.
    url = f"{STAGE_ORIGIN}/{PREFIX}{CONFIG}"
    with build_opener(NoProfileRedirect).open(url, timeout=12) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError("Unexpected Firebase Hosting profile response")
        raw = response.read(50001)
    if len(raw) > 50000:
        raise ValueError("Unexpected Firebase Hosting profile size")
    assignments = re.findall(rb"""\bmasterUid\s*=\s*['"]([A-Za-z0-9]{28})['"]""", raw)
    if (len(assignments) != 1 or HOSTING_TARGET.encode() not in raw or
            sha256(assignments[0]).hexdigest() != STAGE_POLICY["master_uid_sha256"]):
        raise ValueError("Published staging Master differs from the attested role")
    return assignments[0].decode("ascii")


def once(text, pattern, replacement):
    result, count = re.subn(pattern, replacement, text)
    if count != 1:
        raise ValueError("Phase A profile projection does not match the pinned source")
    return result


def configuration_module(origin, config, uid, live):
    head = f"export const masterUid = {json.dumps(uid)};\n"
    if not live:
        return head + f"export const firebaseConfig = Object.freeze({json.dumps(config)});\n"
    expected = json.dumps(config, separators=(",", ":"))
    return head + f"""const expected = Object.freeze({expected});

export async function readStageConfig() {{
    if (location.origin !== {json.dumps(origin)}) throw Error('FIREBASE_STAGING_ORIGIN_MISMATCH');
    const response = await fetch('/__/firebase/init.json', {{
        credentials: 'omit', cache: 'no-store', redirect: 'error',
    }});
    if (!response.ok) throw Error('FIREBASE_STAGING_CONFIGURATION_UNAVAILABLE');
    const config = await response.json();
    if (Object.keys(expected).some(key => config?.[key] !== expected[key]) ||
        typeof config.apiKey !== 'string' || !/^AIza[A-Za-z0-9_-]{{35}}$/.test(config.apiKey)) {{
        throw Error('FIREBASE_STAGING_CONFIGURATION_MISMATCH');
    }}
    return Object.freeze({{...expected, apiKey:config.apiKey}});
}}
"""


def project(path, raw, identities, live=False):
    origin, project_id, auth, database = (
        (STAGE_ORIGIN, HOSTING_TARGET, STAGE_AUTH, STAGE_DATABASE) if live else
        (ORIGIN, PROJECT, AUTH_DOMAIN, DATABASE_URL)
    )
    config = {"projectId": project_id, "authDomain": auth, "databaseURL": database}
    return project_hosting(path, raw, identities, origin, config, live)


def project_hosting(path, raw, identities, origin, config, live, *,
                    name=None, storage_prefix="twotn-player-m0051-staging:",
                    personal_environment=None):
    """Project a Hosting profile while keeping the historical wrapper byte-stable."""
    project_id, database = config["projectId"], config["databaseURL"]
    if path == CONFIG:
        return configuration_module(origin, config, identities["master"], live).encode()

    text = raw.decode("utf-8-sig")
    if path == BINDINGS:
        text = once(text, r"(const DEMO_UID\s*=\s*)'[A-Za-z0-9]{28}'", lambda match:
                    match[1] + repr(identities["reserved_player"]))
    elif path == CLOUD_STORE:
        if live:
            text = once(text, r"\{firebaseConfig,masterUid\} from", "{readStageConfig,masterUid} from")
            text = once(text, r"\),firebaseConfig,masterUid\);", "),await readStageConfig(),masterUid);")
        else:
            text = once(text, r"(?m)^const base=.*\n", "")
            text = once(text, r"(?s)(export async function connect\([^)]*\)\{).*?\n\}",
                        lambda match: match[1] + "\n " + NO_TRANSPORT + "\n}")
        text = once(text, r"(?s) let emulatorTransport;.*?\n const \[\{initializeApp\}",
                    lambda _: " if(mode!=='campaign'||!config||config.projectId!=='" + project_id +
                    "'||config.databaseURL!=='" + database + "'||uid!==masterUid) " +
                    "throw Error('FIREBASE_STAGING_CONFIGURATION_MISMATCH');\n const [{initializeApp}")
        text = once(text, r"(?m)^ if\(emulatorTransport\)emulatorTransport\.configureEmulators.*\n", "")
    elif path == ENVIRONMENT:
        text = once(text, r"(?m)^export const CLOUD_ORIGIN=.*$", f"export const CLOUD_ORIGIN='{origin}';")
        text = once(text, r"(?m)^ if\(loc\.protocol==='http:'.*\n", "")
    elif path == DEPLOYMENT:
        values = {"name": name if name is not None else ("staging" if live else PROFILE),
                  "origin": origin, **config}
        text = once(text, r"(?s)export const DEPLOYMENT = Object\.freeze\(\{.*?\}\);",
                    "export const DEPLOYMENT = Object.freeze(" + json.dumps(values) + ");")
        text = once(text, r"(?s)    const loopback =.*?\n    return 'blocked';", "    return 'blocked';")
        start = text.index("const localRoot = ")
        text = text[:start] + """
function unavailable() {
    throw Error('FIREBASE_AUTH_PENDING_PHASE_A');
}
export const readEmulatorProfile = unavailable;
export const configureEmulators = unavailable;
export const emulatorDatabaseURL = unavailable;
export const assertEmulatorConfig = unavailable;
"""
        if live:
            text += f"""
export function loadCompanionSdk(mode) {{
    if (mode !== 'campaign' || location.origin !== DEPLOYMENT.origin) return unavailable();
    const base = {json.dumps(SDK)};
    return Promise.all([
        import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-database.js'),
    ]);
}}
"""
        else:
            text += "export const loadCompanionSdk = unavailable;\n"
    elif path == MASTER_CLOUD:
        text = once(text, r"\{ firebaseConfig as productionConfig, masterUid as productionMaster \}",
                    "{ readStageConfig, masterUid as stagingMaster }")
        text = once(text, r"\{ firebaseConfig: productionConfig, masterUid: productionMaster \}",
                    "{ firebaseConfig: await readStageConfig(), masterUid: stagingMaster }")
    elif path == PLAYER_CLOUD:
        target = r" : await import\(masterModules \+ 'firebase-config\.js'\);"
        text = once(text, target, """ : await import(masterModules + 'firebase-config.js')
        .then(async profile => ({
            firebaseConfig: await profile.readStageConfig(), masterUid: profile.masterUid,
        }));""")
    elif path in {MASTER_HTML, PLAYER_HTML}:
        connect = "connect-src 'self'"
        if live:
            connect += (" https://identitytoolkit.googleapis.com https://securetoken.googleapis.com "
                        + database + " " + database.replace("https:", "wss:"))
        text = once(text, r'connect-src [^";]+', connect)
        if not live:
            text = text.replace(" https://www.gstatic.com", "")
        if path == PLAYER_HTML:
            old_hash = script_hash(text)
            if text.count(old_hash) != 1:
                raise ValueError("Player inline CSP hash differs")
            text = once(text, r"(?m)^  const STORAGE_PREFIX=.*$", f"  const STORAGE_PREFIX='{storage_prefix}';")
            text = once(text, r"(?m)^  const deploymentOrigin=.*$", f"  const deploymentOrigin='{origin}';")
            if personal_environment is not None:
                text = once(text, r"(?m)^  const staging=STORAGE_PREFIX===.*;\n", "")
                text = once(text, r"\(staging\?'staging':'production'\)", repr(personal_environment))
            text = text.replace(old_hash, script_hash(text))
    return text.encode()


def check_staging_isolation(path, data):
    text = data.decode("utf-8-sig")
    if re.search(r"mickylink7\.github\.io|nightmares-companion-(?:default|firebase)|nightmares-companion\.firebaseapp|"
                 r"__nightmares-local/", text, re.I):
        raise ValueError(f"Different environment in staging asset {path}")
