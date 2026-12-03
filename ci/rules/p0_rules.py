"""Compose the P0 RTDB policy on an approved, already-extended legacy ruleset."""
import argparse
import copy
import json
from pathlib import Path
import re


KEY = r"/^[A-Za-z0-9_-]{1,80}$/"
REVISION = "newData.child('revision').val() === (data.exists() ? data.child('revision').val() + 1 : 1)"
CATEGORIES = ('Armi e munizioni', 'Armature e scudi', 'Equipaggiamento', 'Alchimia', 'Strumenti', 'Abbigliamento',
              'Vitto e alloggio', 'Trasporti', 'Prestazioni', 'Cure', 'Magia', 'Beni commerciali')
AVAILABILITY = ('Da verificare', 'Disponibile', 'Non disponibile')


def constraint(expression):
    return {'.validate': expression}


def integer(low=0):
    return f'newData.isNumber() && newData.val() % 1 === 0 && newData.val() >= {low} && newData.val() <= 9007199254740991'


def string(limit, required=False):
    nonblank = r' && newData.val().matches(/.*[^ \t\r\n].*/)' if required else ''
    return f'newData.isString() && newData.val().length <= {limit}{nonblank}'


def choices(values):
    return '(' + ' || '.join(f'newData.val() === {value!r}' for value in values) + ')'


def identifier(value):
    return f"{value}.matches({KEY}) && " + ' && '.join(f'{value} !== {key!r}' for key in ('__proto__', 'constructor', 'prototype'))


def shape(required=(), *, check=None, **fields):
    conditions = ['newData.getPriority() === null']
    if required:
        conditions.append('newData.hasChildren(' + json.dumps(required) + ')')
    if check:
        conditions.append(check)
    return {'.validate': ' && '.join(conditions), **fields, '$other': constraint(False)}


def map_of(name, row):
    return {'.validate': 'newData.getPriority() === null && newData.hasChildren()', name: row}


def pressure_schema():
    circle = shape(('capacity', 'load', 'failed', 'compromised'),
                   check=f'{identifier("$circle")} && newData.child("load").val() <= newData.child("capacity").val() && '
                         '(newData.child("failed").val() === false || newData.child("load").val() === 0)',
                   capacity=constraint(integer(1)), load=constraint(integer()),
                   failed=constraint('newData.isBoolean()'), compromised=constraint('newData.isBoolean()'))
    note_change = shape(('before', 'after'), before=constraint(string(500)), after=constraint(string(500)))
    numeric_change = shape(('before', 'after'), before=constraint(integer()), after=constraint(integer()))
    pressure_value = constraint(f"({integer()}) || newData.val() === 'collapsed'")
    capacity_before = constraint(f"({integer(1)}) || newData.val() === 'absent'")
    state = constraint(choices(('active', 'failed')))
    changes = shape(pressure=shape(('before', 'after'), before=pressure_value, after=pressure_value), load=numeric_change,
                    capacity=shape(('before', 'after'), before=capacity_before, after=constraint(integer(1))),
                    state=shape(('before', 'after'), before=state, after=state))
    kinds = ('seed', 'add', 'current', 'pressure', 'note', 'circle', 'load', 'cast', 'fail', 'restore')
    event = shape(('at', 'kind', 'ambient', 'confined'), check=f'{identifier("$event")} && '
                  "(!newData.hasChild('noteChange') || newData.child('kind').val() === 'note')",
                  at=constraint(integer(1)), kind=constraint(choices(kinds)), ambient=constraint(integer()),
                  confined=constraint(integer()), changes=changes, noteChange=note_change)
    place = shape(('label', 'note'), check=identifier('$place'), label=constraint(string(100, True)),
                  pressure=constraint(integer()), note=constraint(string(500)),
                  circles=map_of('$circle', circle), events=map_of('$event', event))
    current = "newData.child('current')"
    return shape(('current',), check=f"({current}.val() === '' || newData.child('places').child({current}.val()).exists())",
                 current=constraint(f"newData.isString() && (newData.val() === '' || ({identifier('newData.val()')}))"),
                 places=map_of('$place', place))


def market_schema():
    entry = shape(('homebrew', 'label', 'category', 'price', 'note', 'status', 'favorite'),
                  check=f'{identifier("$item")} && (newData.child("homebrew").val() === false || '
                        '(newData.child("label").val().length > 0 && newData.child("category").val().length > 0))',
                  homebrew=constraint('newData.isBoolean()'), label=constraint(string(100)),
                  category=constraint(choices(('', *CATEGORIES))), price=constraint(string(65)), note=constraint(string(500)),
                  status=constraint(choices(('', *AVAILABILITY))), favorite=constraint('newData.isBoolean()'))
    return shape(entries=map_of('$item', entry))


def compose(legacy):
    candidate = copy.deepcopy(legacy)
    root = candidate['rules']
    account = root['campaign']['v1']['.read']
    if root.get('.read') is not False or root.get('.write') is not False or not re.fullmatch(
        r"auth != null && auth.uid === '[A-Za-z0-9_-]+'", account
    ) or not {'pressure', 'market', 'calendar', 'combat'} <= set(root) or any(
        branch in root for branch in ('masterAccess', 'masterContent', 'campaignContext')
    ):
        raise ValueError('Ruleset di partenza incompatibile')
    master = account + " && root.child('masterAccess/v1').child(auth.uid).val() === true"
    association = "root.child('campaign/v1/master')"
    binding = f"{association}.child('bindings').child(auth.uid)"
    associated = (f"auth != null && {binding}.isString() && "
                  f"{association}.child('owners').child({binding}.val()).val() === auth.uid && "
                  f"{association}.child('players').child({binding}.val()).child('active').val() === true")
    new_root = 'newData.parent().parent().parent()'
    new_current = "newData.child('data/current').val()"
    old_current = "data.child('data/current').val()"
    previous_label = "root.child('campaignContext/v1/place/label')"
    next_label = f"{new_root}.child('campaignContext/v1/place/label')"
    confirmed = "newData.child('sharingRevision').val() === newData.child('revision').val()"
    no_implicit_share = (f"({new_current} === {old_current} || !{next_label}.exists() || "
                         f"({confirmed} && {previous_label}.exists() && {next_label}.val() === {previous_label}.val()))")

    def registry(schema, extra=None):
        required = REVISION + (f' && {extra}' if extra else '')
        write = master + ' && newData.exists() && ' + required
        fields = {'revision': constraint(integer(1)), 'data': schema}
        if extra:
            fields['sharingRevision'] = constraint(f"({integer(1)}) && newData.val() === newData.parent().child('revision').val() && {new_root}.parent().child('campaignContext/v1/place/label').exists()")
        return {'.read': master, '.write': write, **shape(('revision', 'data') if extra else ('revision',), check=required, **fields)}

    editorial = {'.read': master, '.write': False}
    root['masterAccess'] = {'v1': {'$uid': {'.read': account + ' && $uid === auth.uid', '.write': False}}}
    root['masterContent'] = {'v1': {
        'compendium': {'index': editorial, 'topics': {'$topic': editorial}},
        'catalog': editorial,
        'pressure': registry(pressure_schema(), no_implicit_share),
        'market': registry(market_schema()),
    }}
    prior_pressure = "root.child('masterContent/v1/pressure')"
    after_pressure = f"{new_root}.child('masterContent/v1/pressure')"
    explicit = (f"{prior_pressure}.child('data/current').isString() && {prior_pressure}.child('data/current').val() !== '' && "
                f"{after_pressure}.child('data/current').val() !== '' && "
                f"{after_pressure}.child('revision').val() === {prior_pressure}.child('revision').val() + 1 && "
                f"{after_pressure}.child('sharingRevision').val() === {after_pressure}.child('revision').val() && "
                f"({after_pressure}.child('data/current').val() === {prior_pressure}.child('data/current').val() || "
                "(data.hasChild('label') && newData.child('label').val() === data.child('label').val()))")
    root['campaignContext'] = {'v1': {'place': {
        '.read': f'({master}) || ({associated})', '.write': f'({master}) && (!newData.exists() || ({explicit}))',
        **shape(('label',), check=explicit, label=constraint(string(100, True))),
    }}}
    for branch in ('pressure', 'market'):
        root[branch] = {'.read': False, '.write': False}
    return candidate


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('legacy', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    rules = compose(json.loads(args.legacy.read_text(encoding='utf-8-sig')))
    args.output.write_text(json.dumps(rules, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
