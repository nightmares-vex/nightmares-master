import assert from 'node:assert/strict';
import { test } from 'node:test';
import { harness, pgA, plain, levels, grants, profileFields } from './r5201-player-fixture.mjs';

const wizard='Mago', cleric='Chierico', druid='Druido';
const white='mago-bianco-di-enndor', archmage='arcimago', theurge='teurgo-mistico';
const magic=h=>h.app.state.profile.magic;
const values=(h,key)=>[magic(h)[key].li,magic(h)[key].slot,h.app.limit(key)];
const base=(name,level)=>({name,level});
const step=(level,...targets)=>({level,targets});
function setup(spec,options={}){
    const h=harness();
    const attrs=options.attrs??[10,10,10,16,16,16];
    const classes=spec.map(([name,level])=>base(name,level));
    const total=classes.reduce((x,c)=>x+c.level,0);
    const profile={classes,attrs,magic:{}};
    for(const key of h.app.eligible(profile)){
        const {stage,liOnly}=h.app.magicProgress(profile,key);
        profile.magic[key]={...h.app.magicDefaults(key,stage,attrs,liOnly),...options.magic?.[key]};
    }
    h.seed(pgA,total,options.state??{},profile);
    return h;
}
async function open(h,cls,attrs={}){
    const target=h.app.state.profile.classes.reduce((sum,c)=>sum+c.level,0)+1;
    h.bind(pgA,target);
    await h.act('level');
    // The VM driver resets levelForm.fields after mounting the markup.
    // Copy back the six real initial values like the browser's FormData.
    const scores=[...h.modal.html.matchAll(/name="(a[0-5])"[^>]*value="([^"]+)"/g)];
    assert.equal(scores.length,6);
    for(const [,name,value] of scores)h.form.fields[name]=value;
    h.present(cls,attrs);
}
async function next(h,cls,targets=[],attrs={}){
    await open(h,cls,attrs);
    const fields=Object.fromEntries(targets.map((key,i)=>['magic-target-'+i,key]));
    if(targets.length)h.present(cls,fields);
    await h.submit();
}
function steps(h,id){return levels(h).find(c=>c.prestigeId===id)?.magicSteps??[];}


function event(h,type,name){
  h.document.dispatchEvent({type,target:{name,id:'f-'+name,form:h.form, value:h.form.fields[name],checked:Object.hasOwn(h.form.fields,name)}});
}
function watch(h){
  const node=h.document.getElementById('levelAttrs');
  let hidden=true;
  node.classList.toggle=(cls,value)=>{ if(cls==='hidden')hidden=value; };
  return ()=>hidden;
}
const attrs=[10,10,10,22,10,10];

async function restore(h,total){
  await h.act('export');
  const r=harness();r.bind(pgA,total);await r.import(h.downloads.at(-1));
  assert.deepEqual(levels(r),levels(h));assert.deepEqual(plain(magic(r)),plain(magic(h)));
  assert.deepEqual(grants(r),grants(h));return r;
}
test('A1 · Mago 5 / Enndor 10 / Arcimago 5, salvataggi e ripristino a ogni livello', async()=>{
 let h=setup([[wizard,5]],{attrs,state:{load:7,stress:2}});
 await h.grant(white);
 for(let n=6;n<=20;n++){
  if(n===16){assert.equal(h.app.nextClasses(white),null);assert.equal(h.app.nextClasses(archmage),null);await h.grant(archmage);}
  await next(h,n<=15?white:archmage);
  assert.deepEqual(values(h,wizard),[n,Math.min(9,Math.ceil(n/2)),n+8]);
  assert.deepEqual(Object.keys(magic(h)),[wizard]);
  assert.equal(steps(h,white).length,Math.min(n-5,10));assert.equal(steps(h,archmage).length,Math.max(0,n-15));
  h=await restore(h,n);assert.equal(h.app.state.load,7);assert.equal(h.app.state.stress,2);
  if([6,15,16,17,20].includes(n))console.log('PG',n,'livelli',levels(h).map(x=>x.level),'LI,slot,limite',values(h,wizard));
 }
 assert.deepEqual(levels(h).map(x=>x.level),[5,10,5]);assert.equal(h.app.campaignLevelAvailable(),false);
});
test('A2 · Teurgo con due arcane e due divine, editor, revoca e ripristino',async()=>{
 const h=setup([[wizard,3],['Stregone',4],[cleric,3],[druid,3]],{state:{load:4}});
 await h.grant(theurge);await next(h,theurge,[wizard,druid]);await next(h,theurge,['Stregone',cleric]);
 await h.grant(); const r=await restore(h,15);await r.act('editProfile');
 const fields={...profileFields(3),player:'Verifica',class0:wizard,class1:'Stregone',level1:'4',class2:cleric,level2:'3',class3:druid,level3:'3',attr3:'16',attr4:'16',attr5:'16'};
 for(const [k,v] of Object.entries(magic(r)))Object.assign(fields,{['li-'+k]:String(v.li),['slot-'+k]:String(v.slot)});
 fields['anchor-Chierico']='on'; await r.submit(fields);
 assert.equal(r.app.state.profile.player,'Verifica');assert.deepEqual(plain(magic(r)),plain(magic(h)));
 assert.deepEqual(steps(r,theurge),[step(1,wizard,druid),step(2,'Stregone',cleric)]);
 assert.equal(r.app.nextClasses(theurge),null);await r.grant(theurge);await next(r,theurge,[wizard,cleric]);
 assert.deepEqual(Object.values(magic(r)).map(t=>t.li),[5,5,5,4]);assert.equal(r.app.state.load,4);
});
test('A3 · selezione della casella apre i punteggi senza altri input',async()=>{
 const h=setup([['Guerriero',3]]);const hidden=watch(h);await open(h,'Guerriero');
 assert.equal(hidden(),true);h.form.fields.increase='on';event(h,'input','increase');event(h,'change','increase');
 assert.equal(hidden(),false,'La sezione resta nascosta dopo la spunta');
});
test('A4 · deselezione COS prima di confermare, TS e Concentrazione invariati',async()=>{
 const h=setup([[wizard,3]]);const hidden=watch(h);await open(h,wizard);
 const f=h.form.fields;const before=[f.fort,f.conc].map(Number);f.increase='on';event(h,'input','increase');event(h,'change','increase');
 event(h,'input','gain');assert.equal(hidden(),false);f.a2='12';event(h,'input','a2');
 assert.deepEqual([f.fort,f.conc].map(Number),before.map(n=>n+1));
 delete f.increase;event(h,'input','increase');event(h,'change','increase');
 const hiddenAfter=hidden();await h.submit();assert.equal(h.form,null,h.error);const p=h.app.state.profile;
 console.log('COS,Tempra,Conc,hidden',p.attrs[2],p.fort,p.conc,hiddenAfter);
 assert.deepEqual([p.attrs[2],p.fort,p.conc,hiddenAfter],[10,...before,true]);
});
test('A5 · deselezione INT prima della conferma su Enndor 3',async()=>{
 const h=setup([[wizard,5]],{attrs:[10,10,10,13,10,10]});await h.grant(white);await next(h,white);await next(h,white);await open(h,white);
 const f=h.form.fields;f.increase='on';event(h,'change','increase');event(h,'input','gain');f.a3='14';event(h,'input','a3');assert.equal(+f['slot-Mago'],4);
 delete f.increase;event(h,'input','increase');event(h,'change','increase');await h.submit();
 console.log('INT, slot memorizzato, slot utilizzabile',h.app.state.profile.attrs[3],magic(h).Mago.slot,h.app.usableSlot(wizard));
 assert.deepEqual([h.app.state.profile.attrs[3],magic(h).Mago.slot,h.app.usableSlot(wizard)],[13,3,3]);
});
test('A6 · cambio ripetuto e conferma con COS, LI manuale e doppia destinazione',async()=>{
 const h=setup([[wizard,3],['Stregone',3],[cleric,3]],{state:{load:3}});
 const hidden=watch(h);await h.grant(theurge);await open(h,theurge);
 const f=h.form.fields;
 f['magic-target-0']=wizard;event(h,'change','magic-target-0');
 f['li-Mago']='6';event(h,'change','li-Mago');
 const before=[f.fort,f.conc].map(Number);f.increase='on';event(h,'change','increase');
 f.a2='12';event(h,'input','a2');
 for(let i=0;i<3;i++){
  delete f.increase;event(h,'change','increase');
  assert.equal(hidden(),true);assert.deepEqual([f.fort,f.conc].map(Number),before);
  f.increase='on';event(h,'change','increase');
  assert.equal(hidden(),false);assert.deepEqual([f.fort,f.conc].map(Number),before.map(n=>n+1));
 }
 await h.submit();assert.equal(h.form,null,h.error);const p=h.app.state.profile;
 assert.deepEqual([p.attrs[2],p.fort,p.conc,p.magic.Mago.li,p.magic.Chierico.li],[12,before[0]+1,before[1]+1,6,4]);
 assert.deepEqual(steps(h,theurge),[{level:1,targets:[wizard,cleric]}]);assert.equal(h.app.state.load,3);
});
