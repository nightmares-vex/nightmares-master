"""Project the allowlisted candidate files for the existing isolated staging."""
from base64 import b64encode
from hashlib import sha256
import re


PROD = 'nightmares-companion'
STAGE = 'nightmares-06d3-m0051-stage'
PROD_ORIGIN = 'https://mickylink7.github.io'
STAGE_ORIGIN = f'https://{STAGE}.web.app'
MASTER = 'alpha-050-rules-rc'
PLAYER = 'player-050-rules-rc'
PROFILE = f'{PLAYER}/deployment.mjs'
PRIVATE_STORAGE = 'twotn-player-200-b06d3:'
STAGE_STORAGE = 'twotn-player-m0051-staging:'


def script_hash(html):
    scripts = re.findall(r'<script>(.*?)</script>', html.replace('\r\n', '\n'), re.S)
    if len(scripts) != 1:
        raise ValueError('Unexpected Player inline script count')
    return 'sha256-' + b64encode(sha256(scripts[0].encode()).digest()).decode()


def project_file(path, body):
    if path == PROFILE:
        return (body.replace("name: 'production'", "name: 'staging'")
                .replace(PROD_ORIGIN, STAGE_ORIGIN).replace(PROD, STAGE))
    if path == f'{MASTER}/index.html':
        return body.replace(PROD, STAGE).replace('ARCHIVIO REALE', 'ARCHIVIO DI COLLAUDO')
    if path == f'{MASTER}/js/app.js':
        return (body.replace('Archivio reale', 'Archivio di collaudo').replace('archivio reale', 'archivio di collaudo')
                .replace('ARCHIVIO REALE', 'ARCHIVIO DI COLLAUDO').replace('CAMPAGNA REALE', 'CAMPAGNA DI COLLAUDO')
                .replace('Nome reale del PG', 'Nome fittizio del PG'))
    if path == f'{PLAYER}/index.html':
        before = script_hash(body)
        if body.count(before) != 1 or body.count(PRIVATE_STORAGE) != 1:
            raise ValueError('Player CSP or storage prefix differs')
        result = (body.replace(PROD, STAGE).replace(PRIVATE_STORAGE, STAGE_STORAGE)
                  .replace(' http://127.0.0.1:9099 http://127.0.0.1:9000 ws://127.0.0.1:9000', ''))
        return result.replace(before, script_hash(result))
    return body
