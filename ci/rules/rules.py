"""Add the 0.5.0 private registries and one public-to-associated projection."""
import argparse
import json
from pathlib import Path
import re


def extend(base):
    rules = base['rules']
    master = rules['campaign']['v1']['.read']
    if (rules.get('.read') is not False or rules.get('.write') is not False
            or 'combat' not in rules or 'calendar' not in rules
            or 'pressure' in rules or 'market' in rules
            or not re.fullmatch(r"auth != null && auth.uid === '[A-Za-z0-9_-]+'", master)):
        raise ValueError('Unexpected base rules')
    archive = "root.child('campaign/v1/master')"
    binding = f"{archive}.child('bindings').child(auth.uid)"
    character = f"{archive}.child('players').child({binding}.val())"
    associated = (f"auth != null && {binding}.isString() && "
                  f"{archive}.child('owners').child({binding}.val()).val() === auth.uid && "
                  f"{character}.child('active').val() === true")
    current = "newData.child('data/current')"
    label = f"newData.child('data/places').child({current}.val()).child('label')"
    projection = ("newData.child('place').exists() ? "
                  f"{current}.isString() && {label}.isString() && "
                  f"newData.child('place/label').val() === {label}.val() : "
                  f"(!{current}.exists() || {current}.val() === '')")
    revision = {
        '.validate': ('newData.isNumber() && newData.val() % 1 === 0 && '
                      'newData.val() >= 1 && newData.val() <= 9007199254740991'),
    }
    progression = ("newData.hasChild('revision') && newData.child('revision').val() === "
                   "(data.exists() ? data.child('revision').val() + 1 : 1)")
    ownership = {'.read': master, '.write': master + ' && newData.exists()'}
    rules['pressure'] = {'v1': {
        **ownership,
        '.validate': f'{progression} && ({projection})',
        'revision': revision,
        'data': {'places': {}, 'current': {}, 'history': {}, '$other': {'.validate': False}},
        'place': {
            '.read': associated,
            '.validate': "newData.hasChild('label')",
            'label': {'.validate': 'newData.isString() && newData.val().length > 0 && newData.val().length <= 100'},
            '$other': {'.validate': False},
        },
        '$other': {'.validate': False},
    }}
    rules['market'] = {'v1': {
        **ownership,
        '.validate': progression,
        'revision': revision,
        'data': {'entries': {}, '$other': {'.validate': False}},
        '$other': {'.validate': False},
    }}
    return base


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('base', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    base = json.loads(args.base.read_text(encoding='utf-8-sig'))
    args.output.write_text(json.dumps(extend(base), indent=2) + '\n', encoding='utf-8')
