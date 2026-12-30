
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { DAY, clockText, projected, readSnapshot } from '../player-050-rules-rc/campaign-time.mjs';
import { START_DATE } from '../player-050-rules-rc/calendar.mjs';
import { harness, pgA, pgB, scope, plain, levels, grants, profileFields } from './r5201-player-fixture.mjs';

const white = 'mago-bianco-di-enndor';
const archmage = 'arcimago';
const dragon = 'discepolo-dei-draghi';
const reminder = h => h.document.getElementById('levelReminder').innerHTML;
const preview = h => h.document.getElementById('levelPreview').innerHTML;

async function offer(h, target) {
    const total = levels(h).reduce((sum, row) => sum + row.level, 0);
    h.bind(pgA, total + 1);
    await h.act('level');
    h.change('class', target);
    h.change('gain','3','input');
}

test('W402 · Enndor 1, scelta ordinaria e Arcimago con un solo salvataggio', async () => {
    const h = harness();
    const attrs = [10,10,10,22,10,10];
    h.seed(pgA,5,{load:3},{
        classes:[{name:'Mago',level:5}], attrs,
        magic:{Mago:plain(h.app.magicDefaults('Mago',5,attrs))}
    });
    await h.grant(white,archmage);
    await offer(h,white);
    const before = h.storage.getItem(scope(pgA));
    assert.match(reminder(h), /scuola aggiuntiva/);
    assert.match(preview(h), /Enndor.*0 → 1<\/p>/);
    h.change('class','Mago');
    assert.equal(reminder(h),'');
    assert.doesNotMatch(preview(h), /Enndor/);
    h.change('class',white);
    assert.match(reminder(h), /scuola aggiuntiva/);
    assert.equal(h.storage.getItem(scope(pgA)),before);
    await h.submit();
    assert.equal(h.app.state.personal.generation,JSON.parse(before).personal.generation+1);
    assert.equal(h.form,null);
    await offer(h,white);
    assert.equal(reminder(h),'');
    assert.match(preview(h), /Enndor.*1 → 2<\/p>/);
    h.change('class',archmage);
    assert.match(reminder(h), /slot sacrificato.*Alta Arcana/);
    assert.equal(Number(h.form.fields['slot-Mago']),4);
    await h.submit();
    assert.equal(h.app.state.profile.magic.Mago.slot,4);
    assert.equal(h.app.state.load,3);
});

test('W402 · Discepolo dei Draghi, avanzamento pertinente e niente doppia applicazione', async () => {
    const h = harness();
    h.seed(pgA,5);
    await h.grant(dragon);
    const expected = new Map([[2,/FOR \+2/],[4,/FOR \+2/],[6,/COS \+2.*PF/],
        [8,/INT \+2/],[10,/FOR \+4 e CAR \+2/]]);
    for(let stage=1; stage<=10; stage++){
        await offer(h,dragon);
        const saved=h.storage.getItem(scope(pgA));
        if(expected.has(stage)) assert.match(reminder(h),expected.get(stage));
        else assert.equal(reminder(h),'');
        if(stage===2){
            h.change('increase','on');
            h.change('a0','12','input');
            assert.equal(reminder(h),'');
            h.change('a0','10','input');
            assert.match(reminder(h),expected.get(stage));
            h.change('a0','12','input');
        }
        if(stage===6){
            h.change('increase','on');
            h.change('a2','12','input');
            assert.doesNotMatch(reminder(h),/COS \+2/);
            assert.match(reminder(h), /PF.*Costituzione/);
        }
        assert.equal(h.storage.getItem(scope(pgA)),saved);
        await h.submit();
        assert.equal(levels(h).find(row=>row.prestigeId===dragon)?.level,stage);
        assert.equal(h.app.state.profile.attrs[0],stage>=2?12:10);
        assert.equal(h.app.state.profile.attrs[2],stage>=6?12:10);
        assert.doesNotMatch(h.storage.getItem(scope(pgA)), /aumento permanente|deve già includere/);
    }
});

test('R02-01 · Enndor riparte dai TS registrati, alternanza senza scritture',async()=>{
    const h=harness();
    const attrs=[10,10,10,22,10,10];
    h.seed(pgA,5,{},{
        classes:[{name:'Mago',level:5}], attrs, fort:8, ref:8, will:4,
        magic:{Mago:plain(h.app.magicDefaults('Mago',5,attrs))}
    });
    await h.grant(white);
    h.bind(pgA,6);
    const raw=h.storage.getItem(scope(pgA));
    const saves=state=>['fort','ref','will'].map(key=>Number(state[key]));
    await h.act('level');
    assert.equal(h.form.fields.class,'Mago');
    assert.deepEqual(saves(h.form.fields),[9,9,5]);
    for(const choice of [white,'Mago',white,'Mago',white]){
        h.change('class',choice);
        assert.deepEqual(saves(h.form.fields),choice===white?[8,8,6]:[9,9,5]);
        assert.equal(h.storage.getItem(scope(pgA)),raw);
    }
    await h.submit();
    assert.deepEqual(saves(h.app.state.profile),[8,8,6]);
    assert.deepEqual(plain(h.app.state.profile.attrs),attrs);
    assert.equal(levels(h).at(-1)?.prestigeId,white);
    assert.equal(h.app.state.personal.generation,JSON.parse(raw).personal.generation+1);
});

const pinPath = process.env.WP4_PIN_PLAYER;
test('W405 · creazione v3 col Player del pin, riapertura, scrittura e ripristino',
    {skip:pinPath?false:'Serve WP4_PIN_PLAYER con il blob originale indicato nel mandato'}, async () => {
    const bytes=readFileSync(pinPath);
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),
        '108733147b1d35e7c9a028aa766ee59be9bae5b1');
    const oldInline=bytes.toString('utf8').replaceAll('\r\n','\n').match(/<script>([\s\S]*?)<\/script>/)[1];
    const old=harness(undefined,oldInline);
    old.bind(pgA,1);
    old.app.prepareCreation();
    await old.submit(profileFields());
    const raw=old.storage.getItem(scope(pgA));
    assert.ok(raw,old.error);
    const prior=JSON.parse(raw);
    assert.equal(prior.version,3);
    const h=harness(old.storage);
    h.bind(pgA,1);
    assert.equal(h.storage.getItem(scope(pgA)),raw);
    assert.deepEqual(grants(h),[]);
    assert.deepEqual(levels(h),prior.profile.classes);
    await h.grant('duellante');
    await offer(h,'Guerriero');
    await h.submit();
    assert.equal(h.app.state.profile.player,prior.profile.player);
    assert.deepEqual(plain(h.app.state.profile.attrs),prior.profile.attrs);
    assert.equal(h.app.state.profile.hp,prior.profile.hp+3);
    await h.act('export');
    assert.equal(h.downloads.length,1);
    const restored=harness();
    restored.bind(pgB,2);
    await restored.import(h.downloads[0]);
    assert.equal(restored.app.state.profile,null);
    restored.bind(pgA,2);
    await restored.import(h.downloads[0]);
    assert.deepEqual(grants(restored),['duellante']);
    await offer(restored,'duellante');
    await restored.submit();
    assert.equal(levels(restored).at(-1)?.prestigeId,'duellante');
});

test('W406 · priorità locale combattimento, rituale e Level Up con scheduler del pin', () => {
    const file=readFileSync(new URL('../player-050-rules-rc/campaign.mjs',import.meta.url),'utf8');
    const scheduler=file.match(/^function scheduleNotices\(\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(scheduler);
    const opens=[], pending=[];
    const popup=name=>({open:false, showModal(){opens.push(name);this.open=true;}});
    const combatPopup=popup('combat'), ritualPopup=popup('rituale'), levelPopup=popup('livello');
    const context=vm.createContext({
        noticeScheduled:false, queueMicrotask:callback=>pending.push(callback),
        levelState:()=>({kind:'authorized',scope:'sintetico',confirmed:4,epoch:1}),
        priorityRequested:true, ritualRequests:[{key:'sintetico'}], deferredRituals:new Set(),
        levelHandoff:null, updateLevelCard(){}, levelPopup, levelBusy:()=>false, live:true,
        modalRoot:{childElementCount:0}, document:{querySelector:()=>null}, combatPopup,
        combat:{open(urgent){if(urgent&&context.priorityCombat)combatPopup.showModal();}},
        priorityCombat:true, invitationDialog:{open(){}}, sessionPopup:popup('sessione'),
        ritualTitle:{}, ritualText:{}, ritualReview:{}, ritualPopup,
        mailDialog:{show(){}}, mailPopup:popup('posta'), notifiedLevel:()=>3,
        updateLevelPopup(){}, rememberLevel(){}
    });
    vm.runInContext(scheduler,context);
    function tick(){context.scheduleNotices();assert.equal(pending.length,1);pending.shift()();}
    tick();
    assert.deepEqual(opens,['combat']);
    context.priorityCombat=false;
    combatPopup.open=false;
    tick();
    assert.deepEqual(opens,['combat','rituale']);
    context.ritualRequests=[];
    ritualPopup.open=false;
    tick();
    assert.deepEqual(opens,['combat','rituale','livello']);
});

test('W406 · orologio Player, avanzamento con lease e pausa combattimento', () => {
    const day=START_DATE, position=day*DAY;
    const raw={revision:2,generation:1,position,day,anchor:1_000,leaseUntil:21_000,
        committedAt:1_000, mode:'ordinary'};
    assert.equal(readSnapshot(raw),raw);
    assert.equal(projected(raw,11_000),position+30_000);
    assert.equal(projected(raw,101_000),position+60_000);
    assert.equal(clockText(raw,{date:day},21_000),'00:01');
    const combat={...raw,mode:'combat'};
    assert.equal(projected(combat,21_000),position);
    assert.equal(clockText(combat,{date:day},21_000),'00:00');
    assert.equal(clockText(raw,{date:day+1},21_000),'');
    assert.equal(readSnapshot({...raw,generation:3}),null);
});

test('W406 · Ferita e Stress registrati, condizione e clock personale conservati', async () => {
    const h=harness();
    const clock=12, conditions=[{kind:'shaken',label:'Condizione sintetica',until:20}];
    h.seed(pgA,4,{clock,conditions});
    await h.act('directWound');
    assert.equal(h.form?.id,'directForm');
    await h.submit({zone:'1',dc:'15'});
    assert.equal(h.app.state.zones[1].w?.dc,15);
    await h.act('stressAdd',{n:'2'});
    assert.equal(h.app.state.stress,2);
    const before=plain(h.app.state);
    const saved=h.storage.getItem(scope(pgA));
    await offer(h,'Guerriero');
    assert.equal(h.storage.getItem(scope(pgA)),saved);
    await h.submit();
    const reopened=h.reload(pgA,5).app.state;
    assert.deepEqual(plain(reopened.zones),before.zones);
    assert.deepEqual(plain(reopened.conditions),conditions);
    assert.equal(reopened.stress,2);
    assert.equal(reopened.clock,clock);
});
