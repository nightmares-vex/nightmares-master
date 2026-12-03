"""Validate a local editorial seed without echoing its values or connecting to Firebase."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from p0_rules import CATEGORIES


def require(condition, field):
    if not condition:
        raise ValueError(f'Schema non valido: {field}')


def object_fields(value, required, optional=(), field='oggetto'):
    require(isinstance(value, dict) and set(required) <= value.keys() <= set(required) | set(optional), field)


def unique_fields(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), 'chiavi duplicate')
    return result


def text(value, limit, field, optional=False):
    require(isinstance(value, str) and len(value.encode('utf-16-le')) // 2 <= limit and (optional or bool(value.strip())), field)


def identifier(value):
    return isinstance(value, str) and bool(re.fullmatch(r'[A-Za-z0-9_-]{1,80}', value)) and value not in {
        '__proto__', 'constructor', 'prototype'
    }


def keyed(value, limit, field):
    require(isinstance(value, dict) and 1 <= len(value) <= limit and all(map(identifier, value)), field)


def link(value):
    text(value, 2048, 'URL')
    url = urlsplit(value)
    require(url.scheme == 'https' and bool(url.hostname) and url.username is None and url.password is None
            and not any(c.isspace() for c in value), 'URL HTTPS')


def tables(value):
    require(isinstance(value, list) and 1 <= len(value) <= 16, 'tabelle')
    for table in value:
        object_fields(table, ('title', 'columns', 'rows'), field='tabella')
        text(table['title'], 150, 'intestazione tabella')
        columns, rows = table['columns'], table['rows']
        require(isinstance(columns, list) and 1 <= len(columns) <= 12, 'colonne')
        require(isinstance(rows, list) and 1 <= len(rows) <= 200, 'righe')
        for column in columns:
            text(column, 100, 'colonna')
        for row in rows:
            require(isinstance(row, list) and len(row) == len(columns), 'riga')
            for cell in row:
                text(cell, 1000, 'cella', optional=True)


def validate(seed):
    object_fields(seed, ('compendium', 'catalog'), field='seed')
    object_fields(seed['compendium'], ('index', 'topics'), field='compendio')
    index, topics = (seed['compendium'][name] for name in ('index', 'topics'))
    keyed(index, 1000, 'indice')
    keyed(topics, 1000, 'voci')
    require(index.keys() == topics.keys(), 'corrispondenza indice e voci')
    for row in index.values():
        object_fields(row, ('title', 'category'), ('keywords',), 'voce indice')
        text(row['title'], 150, 'titolo voce')
        text(row['category'], 80, 'categoria compendio')
        text(row.get('keywords', ''), 500, 'parole chiave', optional=True)
    for row in topics.values():
        object_fields(row, ('answer', 'source'), ('quick', 'cases', 'extended', 'related', 'tables', 'module'), 'voce')
        text(row['answer'], 4000, 'risposta')
        for level in ('quick', 'cases', 'extended'):
            if level in row:
                text(row[level], 8000, 'livello')
        source = row['source']
        if isinstance(source, list):
            require(len(source) == 2, 'fonte con link')
            text(source[0], 200, 'fonte')
            link(source[1])
        else:
            text(source, 200, 'fonte')
        require('module' not in row or row['module'] in ('prices', 'pressure'), 'modulo')
        related = row.get('related', [])
        require(isinstance(related, list) and len(related) <= 32 and all(identifier(ref) and ref in index for ref in related), 'rimandi')
        if 'tables' in row:
            tables(row['tables'])
    catalog = seed['catalog']
    keyed(catalog, 2000, 'catalogo')
    for row in catalog.values():
        object_fields(row, ('name', 'category'), ('en', 'original', 'detail', 'source'), 'voce catalogo')
        text(row['name'], 100, 'nome catalogo')
        require(row['category'] in CATEGORIES, 'categoria catalogo')
        for field, limit in (('en', 150), ('original', 65), ('detail', 2000)):
            if field in row:
                text(row[field], limit, field, optional=True)
        if 'source' in row:
            link(row['source'])
    return len(index), len(catalog)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('seed', type=Path)
    args = parser.parse_args()
    try:
        require(args.seed.stat().st_size <= 2 * 1024 * 1024, 'dimensione file')
        raw = args.seed.read_bytes()
        topics, prices = validate(json.loads(raw, object_pairs_hook=unique_fields))
    except (ValueError, OSError, TypeError) as error:
        detail = error.args[0] if type(error) is ValueError and str(error).startswith('Schema non valido: ') else 'Seed non valido o non leggibile.'
        parser.exit(1, detail + '\n')
    print(json.dumps({'sha256': hashlib.sha256(raw).hexdigest(), 'topics': topics, 'catalog': prices}))
