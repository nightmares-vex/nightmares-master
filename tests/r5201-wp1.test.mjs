import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { Fields, inline, content, plain, harness, pgA, pgB, scope, profileFields, levels, grants, generation, duellante, ombra } from './r5201-player-fixture.mjs';

test('T01 · v3 priva di CdP e creazione ordinaria', async()=>{
    const h=harness();
    h.bind(pgA,1);
    assert.equal(h.app.state.profile,null);
    assert.equal(h.storage.getItem(scope(pgA)),null);
    const initial=h.app.profileHTML(h.app.profileDefault());
    assert.match(initial,/value="Guerriero"/);
    assert.doesNotMatch(initial,/Duellante|Ombra Danzante/);
    h.app.prepareCreation();
    await h.submit(profileFields());
    assert.deepEqual(levels(h),[{name:'Guerriero',level:1}]);
    assert.deepEqual(grants(h),[]);
    assert.equal(Object.hasOwn(h.app.state,'prestigeGrants'),false);
    const updated=h.reload(pgA,2);
    await updated.act('editProfile');
    await updated.submit({...profileFields(),player:'Nome sintetico aggiornato'});
    await updated.advance('Guerriero');
    const reopened=updated.reload(pgA,2);
    assert.equal(reopened.app.state.profile.player,'Nome sintetico aggiornato');
    assert.deepEqual(levels(reopened),[{name:'Guerriero',level:2}]);
    assert.deepEqual(grants(reopened),[]);
});

test('T02 · abilitazioni persistono dopo avanzamento base, modifica, export e recupero', async()=>{
    const h=harness();
    const old=h.seed(pgA,4,{load:8,stress:2,history:[{t:0,msg:'Evento sintetico'}]});
    h.app.openSettings();
    assert.match(h.modal.html,/Personaggio.*Classi di Prestigio/s);
    await h.act('prestigeSettings');
    assert.match(h.modal.html,/PG sintetico pg-wp1-a/);
    assert.match(h.modal.html,/Guardia Nera/);
    assert.ok(!plain(h.app.levelClassOptions()).flat().includes('guardia-nera'));
    assert.equal(generation(h),old.personal.generation);
    await h.submit({prestige:[duellante,ombra]});
    assert.deepEqual(plain(h.app.state.history),old.history);
    assert.equal(h.app.state.load,8);
    assert.deepEqual(levels(h),[{name:'Guerriero',level:4}]);
    h.bind(pgA,5);
    await h.advance('Guerriero');
    await h.act('editProfile');
    await h.submit({...profileFields(5),player:'Player sintetico B'});
    await h.act('export');
    const restored=harness();
    restored.bind(pgA,5);
    await restored.import(h.downloads.at(-1));
    assert.deepEqual(grants(restored),[duellante,ombra]);
    assert.deepEqual(levels(restored),[{name:'Guerriero',level:5}]);
    assert.equal(restored.app.state.profile.player,'Player sintetico B');
    assert.equal(restored.app.state.load,8);
    assert.equal(restored.app.state.stress,2);
    assert.equal(restored.app.state.history.length,3);
});

test('T03 · entrambi gli ingressi e due passi autorizzati senza duplicati', async()=>{
    const h=harness();
    h.seed(pgA,6);
    await h.act('level');
    assert.equal(h.form,null);
    assert.equal(await h.campaign(),false);
    assert.equal(generation(h),0);
    h.bind(pgA,8);
    await h.advance('Guerriero',{},'campaign');
    assert.equal(levels(h)[0].level,7);
    await h.advance('Guerriero');
    assert.equal(levels(h)[0].level,8);
    assert.equal(await h.campaign(),false);
    assert.equal(generation(h),2);
    assert.ok(!Object.hasOwn(h.app.state.profile,'xp'));
});

async function beforeRegrant() {
    const h=harness();
    h.seed(pgA,6,{load:7,stress:3});
    await h.grant(duellante,ombra);
    h.bind(pgA,7);
    await h.act('level');
    assert.match(h.modal.html,/CdP · Duellante/);
    h.form.fields.class=duellante;
    h.app.updateLevel(true);
    assert.equal(h.form.fields.ref,'4');
    assert.match(h.document.getElementById('levelPreview').innerHTML,/Dado Vita d10/);
    Object.assign(h.form.fields,{gain:'8',increase:'on',a0:'10',a1:'10',a2:'12',a3:'10',a4:'10',a5:'10'});
    h.app.updateLevel();
    const hp=h.app.state.profile.hp;
    await h.submit();
    assert.equal(h.app.state.profile.hp,hp+8);
    assert.deepEqual(levels(h),[{name:'Guerriero',level:6},{prestigeId:duellante,level:1}]);
    await h.grant(ombra);
    assert.deepEqual(grants(h),[ombra]);
    assert.ok(!plain(h.app.levelClassOptions()).some(x=>Array.isArray(x)&&x[0]===duellante));
    h.bind(pgA,8);
    await h.advance('Guerriero');
    return h;
}

test('T04 · Guerriero 6 → Duellante 1 → Guerriero 7 → Duellante 2',async()=>{
    const h=await beforeRegrant();
    assert.deepEqual(levels(h),[{name:'Guerriero',level:7},{prestigeId:duellante,level:1}]);
    const old=plain(h.app.state.profile);
    await h.grant(duellante,ombra);
    h.bind(pgA,9);
    await h.advance(duellante);
    assert.deepEqual(levels(h),[{name:'Guerriero',level:7},{prestigeId:duellante,level:2}]);
    assert.deepEqual([h.app.state.profile.fort,h.app.state.profile.ref,h.app.state.profile.will],
        [old.fort,old.ref+1,old.will]);
    assert.equal(h.app.state.load,7);
    assert.equal(h.app.state.stress,3);
});

test('T05 · revoca concorrente, cambio PG, doppio submit e scrittura interrotta',async()=>{
    const h=harness();
    h.seed(pgA,6);
    await h.grant(duellante);
    h.bind(pgA,7);
    await h.act('level');
    h.form.fields.class=duellante;
    const second=h.reload(pgA,7);
    await second.grant();
    await assert.rejects(h.submit(),/altra finestra/);
    assert.deepEqual(levels(second),[{name:'Guerriero',level:6}]);
    assert.equal(second.app.campaignLevelAvailable(),true);
    h.bind(pgB,1);
    assert.equal(h.form,null);
    const active=second.reload(pgA,7);
    await active.grant(duellante);
    await active.act('level');
    active.form.fields.class=duellante;
    active.app.updateLevel(true);
    storageFailure('before');
    await assert.rejects(active.submit(),/before|write interruption/);
    assert.deepEqual(levels(active.reload(pgA,7)),[{name:'Guerriero',level:6}]);
    storageFailure('after');
    await assert.rejects(active.submit(),/after write/);
    await assert.rejects(active.submit(),/altra finestra/);
    const restored=active.reload(pgA,7);
    assert.deepEqual(levels(restored),[{name:'Guerriero',level:6},{prestigeId:duellante,level:1}]);
    assert.equal(restored.app.campaignLevelAvailable(),false);
    restored.bind(pgA,8);
    await restored.act('level');
    const form=restored.form;
    await Promise.all([
        restored.app.withPersonalLock(()=>restored.app.submitForm(form,new Fields(form))),
        restored.app.withPersonalLock(()=>restored.app.submitForm(form,new Fields(form)))
    ]);
    assert.deepEqual(levels(restored),[{name:'Guerriero',level:7},{prestigeId:duellante,level:1}]);
    function storageFailure(stage){active.storage.failNext=stage;}
});

test('T06 · stesso account simulato, nuovo PG e ritorno al precedente',async()=>{
    const h=await beforeRegrant();
    const old=h.storage.getItem(scope(pgA));
    h.bind(pgA,9);
    await h.act('level');
    const oldForm=h.form;
    h.bind(pgB,1,'PG sintetico sostituto');
    assert.equal(h.form,null);
    assert.equal(oldForm.isConnected,false);
    assert.equal(h.storage.getItem(scope(pgB)),null);
    h.app.prepareCreation();
    await h.submit(profileFields());
    assert.equal(h.app.key,scope(pgB));
    assert.deepEqual(grants(h),[]);
    assert.deepEqual(levels(h),[{name:'Guerriero',level:1}]);
    assert.doesNotMatch(JSON.stringify(h.app.state.history),/Duellante/);
    assert.equal(h.storage.getItem(scope(pgA)),old);
    h.bind(pgA,8,'PG sintetico rinominato');
    assert.deepEqual(grants(h),[ombra]);
    assert.equal(h.app.state.profile.classes.at(-1).prestigeId,duellante);
});

test('T07 · recupero compatibile dopo revoca, rifiuto copia estranea o obsoleta',async()=>{
    const h=await beforeRegrant();
    await h.act('export');
    const copy=h.downloads.at(-1);
    const second=harness();
    second.bind(pgA,8);
    assert.equal(second.app.state.profile,null);
    await second.import(copy);
    assert.deepEqual(levels(second),[{name:'Guerriero',level:7},{prestigeId:duellante,level:1}]);
    assert.deepEqual(grants(second),[ombra]);
    assert.equal(second.app.state.personal.lineage,copy.state.personal.lineage);
    const existing=second.storage.getItem(scope(pgA));
    await second.import(copy);
    assert.match(second.toast,/non sostituisce/);
    assert.equal(second.storage.getItem(scope(pgA)),existing);
    second.bind(pgB,8);
    await second.import(copy);
    assert.match(second.toast,/un altro personaggio|Backup non valido o incompleto/);
    assert.equal(second.storage.getItem(scope(pgB)),null);
});

test('T08 · editor protetto e cinque curve DV/TS/cap',async()=>{
    const h=await beforeRegrant();
    await h.act('editProfile');
    assert.match(h.modal.html,/CdP · Duellante 1/);
    assert.doesNotMatch(h.modal.html,/value="duellante"/);
    await h.act('removeClass',{i:'1'});
    await h.submit({...profileFields(7),class1:'Ladro',level1:'1',player:'Aggiornato'});
    assert.deepEqual(levels(h),[{name:'Guerriero',level:7},{prestigeId:duellante,level:1}]);
    assert.equal(h.app.state.profile.player,'Aggiornato');
    await h.act('editProfile');
    await h.submit({...profileFields(7),class0:duellante});
    assert.match(h.error,/classi distinte/);
    assert.equal(h.app.state.profile.classes[0].name,'Guerriero');

    const expected=[
        ['arciere-arcano',8,[1,1,0]],
        ['difensore-nanico',12,[1,0,1]],
        [duellante,10,[0,1,0]],
        [ombra,8,[0,1,0]],
        ['viandante-dell-orizzonte',8,[1,0,0]]
    ];
    assert.equal(h.app.PRESTIGE.size,16);
    assert.equal([...h.app.PRESTIGE.values()].reduce((sum,c)=>sum+c.max,0),145);
    assert.deepEqual([...h.app.PRESTIGE].filter(([,c])=>c.max===5).map(([id])=>id),['arcimago','gerofante','taumaturgo']);
    for(const [id,dv,high] of expected){
        const entry=h.app.PRESTIGE.get(id);
        assert.equal(entry.max,10);
        assert.equal(entry.progression[0],dv);
        const base={name:'Guerriero',level:1};
        for(let level=1;level<=10;level++){
            const classes=[base,{prestigeId:id,level}];
            const tso=h.app.standardSaves({attrs:[10,10,10,10,10,10],classes});
            const expectedSaves=high.map((flag,i)=>(i===0?2:0)+(flag?2+Math.floor(level/2):Math.floor(level/3)));
            assert.deepEqual([tso.fort,tso.ref,tso.will],expectedSaves);
            assert.equal(h.app.validClassLevels(classes,true),true);
        }
        assert.equal(h.app.validClassLevels([base,{prestigeId:id,level:11}],true),false);
        assert.equal(h.app.validClassLevels([base,{prestigeId:id,level:1},{prestigeId:id,level:2}],true),false);
        assert.equal(h.app.validClassLevels([{prestigeId:id,level:1},base],true),false);
    }
    assert.equal(h.app.validClassLevels([{name:'Guerriero',level:20},{prestigeId:duellante,level:1}],true),false);
    assert.equal(h.app.validClassLevels([{name:'Guerriero',level:1},{prestigeId:'guardia-nera',level:1}],true),false);
});

test('T09 · CSP inline corrisponde al codice e sintassi JavaScript valida',()=>{
    const expected=createHash('sha256').update(inline).digest('base64');
    assert.ok(content.includes("'sha256-"+expected+"'"));
    assert.doesNotThrow(()=>new vm.Script(inline));
});


test('T08 · ingressi ordinari e confronto dati con CSV R01, se fornito',async()=>{
    const h=harness();
    h.seed(pgA,6);
    const entries=[...h.app.PRESTIGE];
    const wp1Ids=['arciere-arcano','difensore-nanico',duellante,ombra,'viandante-dell-orizzonte'];
    const supported=entries.filter(([id])=>wp1Ids.includes(id));
    for(const [id,entry] of supported){
        const one=h.reload(pgA,6);
        await one.grant(id);
        one.bind(pgA,7);
        await one.advance(id);
        assert.equal(levels(one).at(-1).prestigeId,id);
        assert.match(one.app.state.history.at(-1).msg,new RegExp(entry.label));
        // Work from an independent synthetic sheet for each advancement.
        h.seed(pgA,6);
    }
    await h.act('prestigeSettings');
    await h.submit({prestige:['cdp-inesistente']});
    assert.match(h.error,/Controlla le classi/);
    assert.deepEqual(grants(h),[]);

    if(!process.env.WP1_PROGRESSION_CSV)return;
    const rows=readFileSync(process.env.WP1_PROGRESSION_CSV,'utf8').trim().split(/\r?\n/).slice(1);
    assert.equal(rows.length,145);
    const keys=new Set();
    for(const line of rows){
        const columns=line.split(';');
        assert.equal(columns.length,13);
        const [index,label,level,max,dv,fort,ref,will,magic]=columns;
        const [id,entry]=entries[Number(index)-1];
        const key=id+':'+level;
        assert.ok(!keys.has(key));
        keys.add(key);
        assert.equal(entry.label.replaceAll('’',"'"),label);
        assert.equal(entry.max,Number(max));
        assert.ok(Number(level)>0&&Number(level)<=entry.max);
        if(!wp1Ids.includes(id))continue;
        assert.equal(magic,'assente');
        assert.equal('d'+entry.progression[0],dv);
        const before=h.app.standardSaves(h.app.profileDefault());
        const after=h.app.standardSaves({...h.app.profileDefault(),classes:[
            {name:'Guerriero',level:1},{prestigeId:id,level:Number(level)}
        ]});
        assert.deepEqual(['fort','ref','will'].map(k=>after[k]-before[k]),[fort,ref,will].map(Number));
    }
});
