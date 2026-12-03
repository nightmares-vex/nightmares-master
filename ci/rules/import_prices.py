"""Import named price pairs from pinned Open Game Content equipment tables."""
import argparse
from pathlib import Path
import json
import re
import sys
import subprocess

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'combat'))
from import_bestiary import TABLE, Table, REVISION, REPOSITORY, slug

SECTION = {
    'Adventuring Gear': 'Equipaggiamento', 'Special Substances and Items': 'Alchimia',
    'Tools and Skill Kits': 'Strumenti', 'Clothing': 'Abbigliamento',
    'Food, Drink, and Lodging': 'Vitto e alloggio', 'Mounts and Related Gear': 'Trasporti',
    'Transport': 'Trasporti', 'Spellcasting and Services': 'Prestazioni',
}
ALIASES = {'Flint and steel':'Acciarino e pietra focaia','Artisan’s tools':'Arnesi da artigiano',
           'Thieves’ tools':'Arnesi da scasso','Rope, hempen (50 ft.)':'Corda di canapa',
           'Rope, silk (50 ft.)':'Corda di seta','Healer’s kit':'Kit da guaritore',
           'Lantern, hooded':'Lanterna schermabile','Rations, trail (per day)':'Razioni da viaggio',
           'Torch':'Torcia','Backpack (empty)':'Zaino','Arrow (20)':'Frecce (20)'}
SOURCES={'trade':'goodsAndServices.htm','goods':'goodsAndServices.htm','arms':'weapons.htm','armor':'armor.htm'}


def generate(src):
    command=['git','-c','safe.directory='+src.as_posix(),'-C',src]
    assert subprocess.check_output(command+['rev-parse','HEAD']).decode().strip()==REVISION
    assert not subprocess.check_output(command+['status','--porcelain']).strip()
    path='basic-rules-and-legal/equipment.md'
    tables=[Table(m[0]).rows for m in TABLE.finditer((src/path).read_text(encoding='utf-8-sig'))]
    rows={}
    for index,family,start,initial in [(1,'trade',1,'Beni commerciali'),(3,'arms',1,'Armi e munizioni'),
                                      (4,'armor',2,'Armature e scudi'),(7,'goods',0,'Equipaggiamento')]:
        group=initial
        subsection=''
        for marked in tables[index][start:]:
            cell=[v for _,v in marked]
            if len(cell)<2 or marked[0][0]=='th':
                if cell and cell[0] in SECTION:
                    group=SECTION[cell[0]]
                subsection=''
                continue
            if len(set(cell))==1:
                continue
            name,price=cell[:2]
            if family=='trade':
                name,price=price,name
            if not name or not price or name==price or name=='—' or re.match(r'\d+ ',name) and len(name)>70:
                if name and not price:
                    subsection=name
                continue
            price=re.sub(r'([csgp]p)\d+$',r'\1',price)
            if not (re.search(r'\b[0-9][0-9,.]* [csgp]p\b',price) or re.fullmatch(r'[×x]\s*\d+',price) or price=='—'):
                continue
            if family=='goods' and subsection in {'Ale','Inn stay (per day)','Meals (per day)','Barding','Saddle','Saddle, Exotic','Wine'}:
                name=subsection+' – '+name
            category='Magia' if name.startswith('Spell,') else group
            key=family+'-'+slug(name)
            if key in rows:
                assert rows[key]['original']==price, (key, price)
                continue
            rows[key]={'id':key,'name':ALIASES.get(name,name),'en':name,'category':category,'original':price,
                       'source':'https://www.d20srd.org/srd/equipment/'+SOURCES[family],
                       'detail':('La tariffa SRD non determina disponibilità o autorizzazione locale.' if category=='Magia' else '')}
    rows['world-treatment']={'id':'world-treatment','name':'Trattamento di una Ferita','en':'','category':'Cure',
                             'original':'Variabile','source':'','detail':'Costo da concordare con il Master.'}
    return sorted(rows.values(),key=lambda row:row['id'])


if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('source',type=Path)
    args.add_argument('output',type=Path)
    options=args.parse_args()
    data=generate(options.source.resolve())
    options.output.write_text('export const prices = Object.freeze('+json.dumps(data,ensure_ascii=False,indent=2)+');\n',
                              encoding='utf-8',newline='\n')
    print(len(data),sorted({row['category'] for row in data}))
