"""Verify provisioned audit evidence against the same dependency inputs and thresholds as CI."""
from datetime import datetime, timezone
import json

from common import CI, LAB, hash_bytes, require, write_json


def audit_offline(logs, directory):
    manifest = json.loads((directory / 'manifest.json').read_bytes())
    lock_bytes = (LAB / 'package-lock.json').read_bytes()
    requirements = (CI / 'requirements.txt').read_bytes()
    require(manifest['npm_lock_sha256'] == hash_bytes(lock_bytes), 'Advisory npm lock digest differs')
    require(manifest['python_requirements_sha256'] == hash_bytes(requirements), 'Advisory Python requirements digest differs')
    retrieved = datetime.fromisoformat(manifest['retrieved_at'])
    require(retrieved.tzinfo is not None and retrieved <= datetime.now(timezone.utc), 'Invalid advisory timestamp')

    def report(filename, source):
        record = manifest['reports'][filename]
        raw = (directory / filename).read_bytes()
        require(record['source'] == source and record['sha256'] == hash_bytes(raw), 'Advisory report provenance or digest differs')
        return json.loads(raw)

    npm = report('npm-audit.json', 'https://registry.npmjs.org/')
    severity = npm['metadata']['vulnerabilities']
    require(isinstance(npm['vulnerabilities'], dict) and set(severity) == {'info', 'low', 'moderate', 'high', 'critical', 'total'}
            and all(type(value) is int and value >= 0 for value in severity.values())
            and severity['total'] == sum(value for key, value in severity.items() if key != 'total'), 'Incomplete npm advisory report')
    python = []
    for requirement in requirements.decode('utf-8').splitlines():
        name, version = requirement.split('==')
        package = report(f'{name}-{version}.json', f'https://pypi.org/pypi/{name}/{version}/json')
        require(package['info']['name'].lower() == name.lower() and package['info']['version'] == version
                and isinstance(package['vulnerabilities'], list), 'Missing Python advisory response')
        python.append({'name': name, 'version': version,
                       'active_advisories': [row['id'] for row in package['vulnerabilities'] if not row.get('withdrawn')]})
    lock = json.loads(lock_bytes)
    summary = {'npm': severity, 'python': python, 'npm_lock_sha256': hash_bytes(lock_bytes),
               'retrieved_at': retrieved.isoformat(), 'npm_direct': lock['packages']['']['devDependencies'],
               'locked_packages': len(lock['packages']) - 1,
               'deprecated': [{'path': path, 'version': row['version']} for path, row in sorted(lock['packages'].items())
                              if row.get('deprecated')]}
    write_json(logs / 'dependency-audit.json', summary)
    require(not (severity['high'] or severity['critical']), 'npm high or critical advisory blocks the gate')
    require(not any(package['active_advisories'] for package in python), 'Active Python advisory blocks the gate')
    return summary
