import {CLOUD_COMMANDS,joinedIds,mergeJoins,levelEligible,nextLevelXp} from '../../alpha-020-b06d2-rc/js/shared-session.js';
import {deliveryCount,mergeReceipts} from '../../alpha-020-b06d2-rc/js/messages.js';
import {ownCharacter,validCampaignUid,validUid} from '../../alpha-020-b06d2-rc/js/bindings.js';
import {makeBackup,parseBackup,archiveSummary,canonical,MAX_BACKUP_BYTES,ordinaryCloudRestore} from '../../alpha-020-b06d2-rc/js/backup.js';
import {initialState,apply,xpTotal,elapsed,sessionPolicy,MIN_CAPACITY,MAX_CAPACITY} from '../../alpha-020-b06d2-rc/js/session-domain.js';
import {previewStore} from './candidate-preview.js';
import {resolveEnvironment} from './environment.js';
import {DEPLOYMENT} from '../../player-050-rules-rc/deployment.mjs';
import {makeAttendanceList, makeMessageHistory} from './ux-elements.js';
import {createCalendarPanel} from './calendar-panel.js';
import {previewCalendar} from './calendar-store.js';
import {createCombatPanel} from './combat-panel.mjs';
import {previewCombat} from './combat-store.mjs';
import {createWorld} from './world-panel.mjs';
import {createDmScreen} from './dm-screen.mjs';
import {backupManifest,manifestPanel} from './backup-manifest.mjs';
// Le sole definizioni WIP provengono dalla proiezione staging autorizzata.
const stagingModules=['staging','staging-fixture'].includes(DEPLOYMENT.name)&&Array.isArray(DEPLOYMENT.wipModules)?DEPLOYMENT.wipModules:[];
const modules = [
 {id:'home',name:'Home',icon:'home',version:'0.1.0',description:'Dashboard operativa della campagna.'},
 {id:'session',name:'Sessione',icon:'users',version:'0.2.0',description:'Lobby, presenze, timer, esperienza e gestione della sessione.'},
 {id:'players',name:'Personaggi',icon:'users',version:'0.2.0',description:'Presenze e informazioni condivise dei personaggi. Le schede cartacee restano il riferimento.'},
 {id:'messages',name:'Messaggi',icon:'message',version:'0.2.0',description:'Comunicazioni riservate ai destinatari e conferma di presa visione.'},
 {id:'accounts',name:'Account',icon:'user',version:'0.2.0',description:'Associazioni univoche account e personaggi.'},
 {id:'archive',name:'Archivio',icon:'chest',version:'0.2.0',description:'Backup JSON, verifica integrità e ripristino controllato.'},
 {id:'calendar',name:'Calendario',icon:'calendar',version:'0.3.0',description:'Calendario della Ferita, data corrente e ricorrenze.'},
 {id:'places',name:'Luoghi',icon:'pin',version:'0.5.0',description:'Registro delle località, Pressione Locale, Cerchi Abiurativi e storico delle variazioni.'},
 {id:'combat',name:'Combattimento',icon:'sword',version:'0.4.0',description:'Iniziativa, ordine dei turni e supporto al combattimento.'},
 {id:'bestiary',name:'Bestiario',icon:'book',version:'0.4.0',description:'Consultazione delle creature e collegamento all’iniziativa.'},
 {id:'dm',name:'DM Screen',icon:'panel',version:'0.5.0',description:'Riferimenti rapidi e regole di consultazione.'},
 {id:'travel',name:'Viaggi e percorsi',icon:'route',version:'0.6.0',description:'Percorsi, distanze e tempi di viaggio.'},
 {id:'prices',name:'Prezzi',icon:'coin',version:'0.5.0',description:'Prezzi SRD, servizi e condizioni di campagna.'},
 {id:'utility',name:'Utility',icon:'pen',version:'0.7.0',description:'Strumenti per la plancia Master.'},
 {id:'names',name:'Generatore di nomi',icon:'pen',version:'0.7.0',description:'Cinque nomi su misura per razza, sesso e fascia d’età.'},
 {id:'trauma',name:'Calcolatore Trauma',icon:'gauge',version:'0.7.0',description:'Soglia di Trauma e CD Tempra per una singola fonte di danno.'},
 {id:'dragons',name:'Generatore draconico',icon:'spark',version:'2.0.0',description:'Draghi narrativi per stirpe ed età.'},
 {id:'npc',name:'Registro PNG',navName:'PNG',icon:'user',version:'0.7.0',description:'Registro dei personaggi non giocanti.'},
 {id:'rituals',name:'Rituali',icon:'spark',version:'0.8.0',description:'Preparazione e risoluzione dei rituali.'},
 ...stagingModules
];
const paths={home:'<path d="M3 11 12 3l9 8v10h-6v-7H9v7H3z"/>',users:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3"/>',user:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',message:'<path d="M3 4h18v13H9l-6 4z"/><path d="M7 9h10M7 12h7"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2"/>',pin:'<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.5"/>',sword:'<path d="m4 20 5-5m-4-4 8 8M9 15l9-10 4-2-2 4-10 9M3 21l2-2"/>',book:'<path d="M12 5C8 2 4 3 2 4v15c4-2 7-1 10 1 3-2 6-3 10-1V4c-2-1-6-2-10 1zm0 0v15"/>',panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16"/>',spark:'<path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z"/>',route:'<circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 5h9a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h9"/>',coin:'<circle cx="12" cy="12" r="9"/><path d="M15 8h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v12"/>',pen:'<path d="m3 21 5-1L21 7l-4-4L4 16zM14 6l4 4"/>',chest:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 11h18m-11 0v4h4v-4"/>',gauge:'<path d="M3 19a9 9 0 1 1 18 0zM12 15l4-5"/>',circle:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3"/>'};
function icon(name){const el=document.createElement('span');el.className='ico';el.setAttribute('aria-hidden','true');el.innerHTML=`<svg viewBox="0 0 24 24">${paths[name]||paths.circle}</svg>`;return el;}


const $=id=>document.getElementById(id);
const byId=id=>modules.find(m=>m.id===(['pressure','circles'].includes(id)?'places':id));
const quick=['dm','bestiary','prices','utility',...stagingModules.map(module=>module.id)];
const utilityTools=['names','dragons','trauma'];
const navigationGroups=[
 ['Sessione e gruppo',['home','session','players','messages']],
 ['Campagna',['calendar','places','combat','travel','rituals']],
 ['Registri e accessi',['npc','accounts','archive']],
];
const homeShortcuts=['dm','combat','npc','rituals','travel'];
const compactNavigation=matchMedia('(max-width: 999px)');
let active='home',authorized=false,service=null,signingOut=false;
const mailboxView={filter:'all',expanded:new Set()};
const environment=resolveEnvironment(location);
const preview=environment==='preview';
let privateSession, npcPanel, refreshNameActions, ritualPanel, ritualModule, campaignClock;
let campaignClockBlocked = false;
const clockUnavailable = 'Orologio di campagna non disponibile. Riapri il Companion per riprovare.';
const dmScreen=createDmScreen(() => authorized && loaded && !signingOut && privateSession?.ready()?privateSession:null, openModule);
const world=createWorld({realm:preview?'preview':location.origin,
    canWrite:()=>authorized&&loaded&&!signingOut&&privateSession?.ready(),isSession:()=>Boolean(campaign.current)});
function setPrivate(next){
 privateSession=next;
 dmScreen.reset();
 world.connect(next);
 synchronizeUtility();
 ritualPanel?.sync();
}
function npcAccess(){
 return authorized&&loaded&&ready&&!signingOut&&navigator.onLine&&privateSession?.ready()?privateSession:null;
}
function synchronizeUtility(){
 npcPanel?.connect(npcAccess(),navigator.onLine);
 refreshNameActions?.();
}
function releaseUtility(){
 npcPanel?.destroy();
 npcPanel=refreshNameActions=undefined;
}
try {
 localStorage.removeItem('nightmares-050-dm-rule:'+location.pathname.replace(/index[.]html$/,''));
 for(const key of ['nightmares-050-preview:pressure/v1','nightmares-050-preview:market/v1','nightmares-world-050-place'])localStorage.removeItem(key);
} catch {}
function mountRituals(page){
 if(ritualPanel){ritualPanel.mount(page);return;}
 const notice=make('p',navigator.onLine?'Caricamento rituali…':'Rituali disponibili alla riconnessione.','work-notice');
 page.append(notice);
 if(!navigator.onLine)return;
 ritualModule??=import('./ritual-panel.mjs').catch(error=>{ritualModule=null;throw error;});
 void ritualModule.then(({createRitualPanel})=>{
  if(!notice.isConnected||!authorized||active!=='rituals')return;
  ritualPanel??=createRitualPanel({campaign:()=>campaign,preview,
   access:()=>authorized&&loaded&&ready&&!signingOut&&navigator.onLine?(preview||npcAccess()):null});
  notice.remove();
  ritualPanel.mount(page);
 }).catch(()=>{
  if(notice.isConnected)notice.textContent='Rituali non disponibili. Riapri il modulo per riprovare.';
 });
}
const combatPanel=createCombatPanel({realm:preview?'preview':location.origin,
 campaign:()=>campaign,present:()=>campaign.current?.state==='active'?present().map(pg=>({pg,name:campaign.players[pg].name})):[],
 ready:()=>authorized&&loaded&&ready&&navigator.onLine,openModule});
const calendarPanel=createCalendarPanel({canWrite:()=>ready&&authorized&&loaded&&navigator.onLine,
 players:()=>campaign.players,realm:preview?'preview':location.origin,
 mountClock:(management,reference)=>{if(campaignClock?.visual)campaignClock.mount(management,reference);}});
function status(text,state=''){const e=$('connection');e.textContent=text;e.dataset.state=state;}
function loginStatus(text,error=false){$('login-status').textContent=text;$('login-status').className='status'+(error?' error':'');}
function buttonFor(m,type){const b=document.createElement('button');b.type='button';b.className=type;b.dataset.open=m.id;b.append(icon(m.icon));if(type==='module'){const copy=document.createElement('span');copy.className='module-copy';const strong=document.createElement('strong');strong.textContent=m.name;const small=document.createElement('small');small.textContent=['combat','bestiary'].includes(m.id)?'Disponibile · 0.4.0':m.id==='calendar'?'Disponibile · 0.3.0':m.id==='travel'?'Disponibile':['dm','places','prices'].includes(m.id)?'Disponibile · 0.5.0':'Previsto · '+m.version;copy.append(strong,small);const arrow=document.createElement('span');arrow.className='arrow';arrow.textContent='›';b.append(copy,arrow);}else{const t=document.createElement('span');t.textContent=type==='home-shortcut'?m.name:m.navName??m.name;b.append(t);}return b;}
function updateNav(){
 const current=utilityTools.includes(active)?'utility':byId(active)?.id;
 for(const button of $('master-navigation').querySelectorAll('[data-open]')){
  const selected=button.dataset.open===current;
  button.classList.toggle('active',selected);
  if(selected)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
 }
}
function navGroup(title,ids){
 const group=make('div',undefined,'nav-group');
 group.append(make('p',title,'nav-group-title'),...ids.map(id=>buttonFor(byId(id),'nav-item')));
 return group;
}
function initNav(){
 const main=$('bottom-nav'),tools=$('quick-nav');
 main.replaceChildren(...navigationGroups.map(([title,ids])=>navGroup(title,ids)));
 tools.replaceChildren(navGroup('Strumenti',quick));
}
function updateMenu(expanded){
 const toggle=$('master-menu');
 toggle.hidden=!compactNavigation.matches;
 toggle.setAttribute('aria-expanded',String(expanded));
 $('master-navigation').hidden=compactNavigation.matches&&!expanded;
}
compactNavigation.addEventListener('change',()=>updateMenu(false));
$('master-menu').addEventListener('click',()=>updateMenu($('master-menu').getAttribute('aria-expanded')!=='true'));
$('master-navigation').addEventListener('keydown',event=>{
 if(event.key!=='Escape'||!compactNavigation.matches)return;
 updateMenu(false);
 $('master-menu').focus();
});
updateMenu(false);
function mount(parent,id){const el=make('div');el.id=id;parent.append(el);}
function render(id,proposal,focusBackup){if(!authorized)return;const m=byId(id)||byId('home');const page=$('page');if(m.id==='travel'&&page.querySelector('#travel-panel'))return;if(m.id===active&&page.querySelector('#utility-page'))return;releaseUtility();active=m.id;page.replaceChildren();page.inert=false;if(!loaded){page.append(make('p','Caricamento archivio…','muted'));if(flash)page.append(make('p',flash,'work-notice'));updateNav();return;}if(m.id==='home'){page.append($('home-template').content.cloneNode(true));updateHome();const facts=page.querySelector('.home-facts');if(campaignClock)campaignClock.mountHome(facts);else if(campaignClockBlocked)facts.append(make('p',clockUnavailable,'muted'));}else if(m.id==='session'){sessionPage(page);mount(page,'world-session');}else if(m.id==='players'){playerPage(page);}else if(m.id==='accounts'){accountsPage(page);}else if(m.id==='messages'){messagePage(page);}else if(m.id==='rituals'){mountRituals(page);}else if(['combat','bestiary'].includes(m.id)){const panel=make('div');panel.id='combat-module';panel.dataset.view=m.id;page.append(panel);combatPanel.repaint();}else if(m.id==='calendar'){pageHead(page,'Calendario della Ferita','Data della campagna e ricorrenze dei personaggi.');const calendar=make('div');calendar.id='master-calendar';page.append(calendar);}else if(m.id==='places'){pageHead(page,'Luoghi',m.description);mount(page,'world-pressure');}else if(m.id==='prices'){mount(page,'world-market');}else if(m.id==='travel'){openTravel(page);}else if(m.id==='utility'||m.id==='npc'||utilityTools.includes(m.id)){openUtility(page,m,proposal,focusBackup);}else if(m.id==='archive'){archivePage(page);const calendar=make('div');calendar.id='master-calendar-archive';page.append(calendar);mount(page,'world-backup');}else{const back=document.createElement('button');back.className='back';back.dataset.open='home';back.textContent='← Home';const section=document.createElement('section');section.className='panel placeholder';const tag=document.createElement('span');tag.className='planned';tag.textContent='In roadmap · '+m.version;const h=document.createElement('h2');h.textContent=m.name;const p=document.createElement('p');p.textContent=m.description;const note=document.createElement('p');note.className='muted';note.textContent='Modulo predisposto. Le funzioni operative saranno implementate nella release indicata; nessun dato è stato creato.';section.append(tag,h,p,note);page.append(back,section);}if(m.id==='session'||m.id==='players'||m.id==='accounts'||m.id==='messages'){page.inert=(m.id!=='messages'&&pending)||!ready;if((m.id!=='messages'&&pending)||!ready){const note=make('p',pending?'Salvataggio in attesa di conferma…':'Connessione non pronta: modifiche bloccate.','work-notice');page.prepend(note);}}calendarPanel.repaint();if(m.id==='session'||m.id==='calendar'&&!campaignClock?.visual)campaignClock?.mount(page);world.render();updateNav();window.scrollTo(0,0);}
function openTravel(page){
 const panel=make('section');
 panel.id='travel-panel';
 page.append(panel);
 import('./travel-panel.mjs').then(({mountTravelPanel})=>{
  if(panel.isConnected)mountTravelPanel(panel,icon('route'));
 }).catch(()=>{
  if(panel.isConnected)panel.append(make('p','Viaggi e percorsi non disponibile. Riapri il modulo dopo aver verificato il caricamento della plancia.','work-notice'));
 });
}
function openUtility(page,module,proposal,focusBackup){
 const section=make('section');
 section.id='utility-page';
 if(module.id==='utility'){
  section.className='panel utility-menu';
  const choices=make('div',undefined,'utility-grid');
  for(const id of utilityTools){
   const tool=byId(id);
   const button=make('button');
   button.type='button';
   button.dataset.open=id;
   button.append(make('strong',tool.name),make('span',tool.description,'muted'));
   choices.append(button);
  }
  section.append(make('h1',module.name),choices);
  page.append(section);
  return;
 }
 const back=make('div',undefined,'utility-back');
 const backButton=make('button','← Utility');
 backButton.type='button';
 backButton.dataset.open='utility';
 back.append(backButton);
 page.append(back,section);
 const mountTool=module.id==='npc'?import('./npc-panel.mjs').then(({mountNpcPanel})=>{
  if(!section.isConnected)return;
  const access=npcAccess();
  npcPanel=mountNpcPanel(section,access?proposal:undefined,focusBackup);
  npcPanel.connect(access,navigator.onLine);
 }):import('./utility-panel.mjs').then(({mountUtilityTool})=>{
  if(!section.isConnected)return;
  refreshNameActions=mountUtilityTool(section,module.id,module.name,{
   canRegister:()=>Boolean(npcAccess()),
   register:proposal=>{if(npcAccess())openModule('npc',proposal);},
  });
 });
 mountTool.catch(()=>{
  if(section.isConnected){
   section.remove();
   page.append(make('p','Strumento non disponibile. Riapri Utility dopo aver verificato il caricamento della plancia.','work-notice'));
  }
 });
}
function openModule(id,proposal,discard=false,focusBackup=false){
 if(id==='dm'||!authorized||!byId(id))return;
 if(active==='npc'&&id!==active&&!discard&&npcPanel&&!npcPanel.promptLeave(()=>openModule(id,proposal,true)))return;
 clearSearch();
 dmScreen.close();
 render(id,proposal,focusBackup);
 updateMenu(false);
 $('page').focus({preventScroll:true});
 ritualPanel?.sync();
}
function clearSearch(){$('search').value='';$('search-results').replaceChildren();$('search-results').hidden=true;}
function search(){const query=$('search').value.trim().toLocaleLowerCase('it');const results=$('search-results');results.replaceChildren();results.hidden=!query;if(!query)return;const found=modules.filter(m=>(m.name+' '+m.description).toLocaleLowerCase('it').includes(query));for(const m of found){const b=document.createElement('button');b.type='button';b.dataset.open=m.id;const name=document.createElement('span');name.textContent=m.name;const v=document.createElement('span');v.className='muted';v.textContent=m.version;b.append(name,v);results.append(b);}if(!found.length){const p=document.createElement('p');p.className='muted';p.textContent='Nessun modulo corrispondente.';results.append(p);}}
function session(ok){releaseUtility();epoch++;mailboxView.filter='all';mailboxView.expanded.clear();mailDraft={to:'',text:''};archiveDraft=archiveManifest=null;archiveStatus='';flash='';loaded=false;ready=false;pending=false;uncertainSession=false;review=null;campaign={...initialState(),revision:0};authorized=ok;$('workspace').hidden=!ok;updateMenu(false);$('login').hidden=ok;$('logout').hidden=!ok||preview;if(!ok){dmScreen.reset();$('page').replaceChildren();clearSearch();$('email').value='';$('password').value='';return;}initNav();render('home');}
document.addEventListener('click',e=>{
 const b=e.target.closest('button[data-open]');
 if(b?.dataset.open==='dm'){
  if($('workspace').contains(b))dmScreen.open(b);
 }else if(b)openModule(b.dataset.open);
 else if(!e.target.closest('.search'))$('search-results').hidden=true;
});
$('search').addEventListener('input',search);$('search').addEventListener('focus',search);$('search').addEventListener('keydown',e=>{if(e.key==='Enter'){const b=$('search-results').querySelector('button');if(b){e.preventDefault();b.click();}}if(e.key==='Escape')clearSearch();});
document.addEventListener('keydown',e=>{if(authorized&&e.key==='/'&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)&&!$('dm-dialog').open){e.preventDefault();$('search').focus();}});

// Offline prototype adapter. All state is volatile; no network or storage.
let archiveDraft=null,archiveManifest=null,archiveStatus='',mailDraft={to:'',text:''};
let campaign={...initialState(),revision:0}, review=null, flash='', ready=false, pending=false, loaded=false, epoch=0;
let uncertainSession=false;
const now=()=>service?.now()??Date.now();
const connectedLabel=()=>resolveEnvironment(location)==='emulator'?'Campagna sintetica · emulatori locali':
 ['staging','staging-fixture'].includes(DEPLOYMENT.name)?'Archivio di collaudo · sessioni e comunicazioni':'Archivio reale · sessioni e comunicazioni';
function connection(ok){ready=ok;if(!ok&&!preview)dmScreen.close();status(ok?(preview?'Archivio locale · TEST':connectedLabel()):(preview?'Non disponibile':'Non pronto'),ok?(preview?'preview':'online'):'offline');if(authorized)render(active);combatPanel.sync();campaignClock?.wake();synchronizeUtility();ritualPanel?.sync();}
function receive(next){if(!authorized)return;if(loaded&&next.revision<campaign.revision)return;if(loaded&&next.revision===campaign.revision){next=mergeJoins(campaign,mergeReceipts(campaign,next));if(canonical(next)===canonical(campaign))return;}if(review){if(next.current?.id===campaign.current?.id)campaignClock?.review(false,now());review=null;flash='Dati modificati: ricontrolla il riepilogo.';}if(archiveDraft&&canonical(archiveDraft.before)!==canonical(next)){archiveDraft=null;archiveStatus='Archivio modificato: seleziona nuovamente il backup.';}campaign=next;loaded=true;render(active);combatPanel.sync();campaignClock?.wake();ritualPanel?.sync();}
function errorMessage(msg){flash=msg;const n=$('work-notice');if(n)n.textContent=msg;else if(authorized)render(active);else loginStatus(msg,true);}
const labels={
 CLOCK_SESSION_PENDING:'Verifica il saldo e le operazioni in attesa nell’orologio prima di proseguire.',
 SESSION_RECHECKED:'Archivio riletto dopo una conferma incerta. Verifica lo stato prima di riprovare.',
 SESSION_MIGRATION_READBACK:'Migrazione in verifica. Rileggi l’archivio prima di proseguire.',
 CAPACITY_BELOW_ROSTER:'La capacità non può essere inferiore al numero di PG attivi.',
 INVALID_SESSION_CONFIG:'Capacità o quorum incompatibile. Verifica i valori.',
 QUORUM_NOT_MET:'Il quorum della sessione non è raggiunto.',
 INVALID_QUORUM_EXCEPTION:'La deroga non corrisponde alla policy o alle presenze confermate.',
 NO_PARTICIPANTS:'Serve almeno un partecipante.',
 ATTENDANCE_CHANGED:'Presenze cambiate: verifica il nuovo elenco prima di avviare.',LEVEL_NOT_ELIGIBLE:'EXP insufficienti o livello non valido.',INVALID_SESSION_STATE:'La sessione non è più nello stato atteso.',MESSAGE_LIMIT:'Limite delle consegne raggiunto.',INVALID_MESSAGE:'Testo non valido (1–500 caratteri).',UNBOUND_RECIPIENT:'Destinatario non attivo o non associato.',INVALID_RECIPIENTS:'Seleziona i destinatari.',INVALID_ARCHIVE_REASON:'Motivo di archiviazione non valido.',INACTIVE_PLAYER:'Personaggio archiviato.',BINDING_EXISTS:'Account o personaggio già associato. Revoca prima l’associazione precedente.',INVALID_UID:'UID non valido o riservato.',BINDING_CHANGED:'Associazione già modificata.',UNKNOWN_PLAYER:'Personaggio non disponibile.',ROSTER_LOCKED:'Anagrafica bloccata durante una sessione.',ROSTER_FULL:'È stata raggiunta la capacità dei PG attivi.',INVALID_PLAYER:'Controlla nome, livello ed EXP.',INVALID_XP:'Inserisci EXP interi non negativi.',INVALID_LEVEL:'Inserisci un livello intero positivo.',INVALID_SESSION:'Inserisci un titolo valido.'};
const make=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e;};
function action(txt,fn,cls='',disabled=false){const b=make('button',txt,cls);b.type='button';b.disabled=disabled;b.addEventListener('click',fn);return b;}
function block(title,...children){const el=make('section',undefined,'panel work-panel');el.append(make('h2',title),...children);return el;}
function field(label,type,value='',opts={}){const wrap=make('label',undefined,'work-field');wrap.append(make('span',label,'muted'));const input=make('input');input.type=type;input.value=value;Object.assign(input,opts);wrap.append(input);return [wrap,input];}
function group(...children){const el=make('div',undefined,'work-actions');el.append(...children);return el;}
function fmt(ms){const n=Math.floor(Math.max(0,ms)/1000);return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');}
const num=n=>n.toLocaleString('it-IT');
const roster=()=>Object.entries(campaign.players).filter(([,p])=>p.active);
const present=()=>joinedIds(campaign);
const uid=prefix=>prefix+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
const launchCommands = new Set(['START_SHARED','START_SHARED_OVERRIDE','START','START_OVERRIDE']);
const coordinatedCommands = new Set([...launchCommands,'OPEN_SHARED','FINALIZE_SHARED','FINALIZE',
  'MIGRATE_SESSION_CONFIG','SET_SESSION_CONFIG']);

async function reconcileSession(adapter, generation){
 if(!uncertainSession)return;
 const observed=await adapter.snapshot();
 if(generation!==epoch)throw Error('NOT_READY');
 uncertainSession=false;
 receive(observed);
 campaignClock?.wake();
 throw Error('SESSION_RECHECKED');
}

async function command(c,message='',onConfirmed=()=>{}){
 if(!authorized||!ready||!loaded||pending||!service)return false;
 if(!preview&&!CLOUD_COMMANDS.includes(c?.type))return false;
 const coordinated=coordinatedCommands.has(c.type);
 if(campaignClockBlocked&&coordinated){flash=clockUnavailable;render(active);return false;}
 const g=epoch, expected=campaign.revision, commands=Array.isArray(c)?c:[c];
 const adapter=service, clock=campaignClock, scope=campaign.current?.state==='active'?campaign.current.id:'';
 pending=true;render(active);
 try{
  await reconcileSession(adapter,g);
  const submit=async()=>{
   if(g!==epoch)throw Error('NOT_READY');
   try{return await adapter.submit(expected,commands);}
   catch(error){
    if(coordinated&&g===epoch&&!labels[error.message]&&error.message!=='REVISION_CONFLICT')uncertainSession=true;
    if(g===epoch&&error.message==='SESSION_MIGRATION_READBACK')uncertainSession=true;
    throw error;
   }
  };
  const next=clock&&coordinated?await clock.guardSession(scope,submit):await submit();
  if(g!==epoch)return false;
  onConfirmed();receive(next);
  flash=message||'Modifica confermata.';
  if(clock&&launchCommands.has(c.type)){
   try{await clock.startSession(c.id);}
   catch{if(g===epoch)flash='Sessione avviata. Conferma orologio in attesa: verifica il saldo e il collegamento.';}
  }else if(coordinated)clock?.wake();
  return true;
 }catch(e){if(g===epoch){flash=e.message==='REVISION_CONFLICT'?'Dati modificati da un’altra scheda. Ricontrolla prima di riprovare.':(labels[e.message]??'Salvataggio non confermato. Verifica connessione e archivio.');}return false;}
 finally{if(g===epoch){pending=false;render(active);}}
}
function pageHead(page,title,subtitle){const h=make('section',undefined,'heading');const left=make('div');left.append(make('h1',title),make('p',subtitle,'muted'));h.append(left);page.append(h);const n=make('p',flash,'work-notice');n.id='work-notice';n.setAttribute('role','status');page.append(n);if(campaignClockBlocked&&['calendar','session','archive'].includes(active)){const warning=make('p',clockUnavailable,'muted');warning.setAttribute('role','status');page.append(warning);}flash='';}
function fillRoster(){if(!preview||campaign.current||Object.keys(campaign.players).length)return;const cmds=Array.from({length:sessionPolicy(campaign).capacity},(_,i)=>({type:'ADD_PLAYER',id:'demo-'+(i+1),name:'PG '+(i+1),level:1,baseXp:0}));command(cmds,'Personaggi dimostrativi creati.');}
function playerPage(page){const {capacity}=sessionPolicy(campaign);pageHead(page,'Personaggi','Anagrafica essenziale; nessuna sostituzione delle schede cartacee.');const list=make('div',undefined,'work-list');for(const [id,p] of roster()){const row=make('div',undefined,'player-line');const name=make('div');name.append(make('strong',p.name),make('p',num(xpTotal(campaign,id))+' EXP · Livello '+p.level,'muted'));row.append(name);const xp=xpTotal(campaign,id),threshold=nextLevelXp(p.level);if(threshold!==null)row.append(make('p',levelEligible(p.level,xp)?'Puoi avanzare di livello!':'Prossimo livello: '+num(threshold)+' EXP','muted'),action('Conferma livello '+(p.level+1),()=>{if(confirm('Confermare il passaggio di '+p.name+' al livello '+(p.level+1)+'?'))command({type:'LEVEL_UP',id,level:p.level+1},'Livello aggiornato.');},'',!!campaign.current||!levelEligible(p.level,xp)));const archive=make('select');archive.setAttribute('aria-label','Motivo archiviazione '+p.name);for(const [v,label] of [['','Seleziona motivo'],['deceased','Deceduto'],['retired','Ritirato']]){const opt=make('option',label);opt.value=v;archive.append(opt);}archive.disabled=!!campaign.current;const archiveButton=action('Archivia personaggio',()=>{if(!['deceased','retired'].includes(archive.value))return;if(!confirm('Archiviare '+p.name+' come '+(archive.value==='deceased'?'deceduto':'ritirato')+'? L’associazione sarà revocata, lo storico e gli EXP resteranno. Operazione non annullabile dalla scheda.'))return;command({type:'ARCHIVE_PLAYER',pg:id,reason:archive.value},'Personaggio archiviato e associazione revocata.');},'',true);archive.onchange=()=>archiveButton.disabled=!!campaign.current||!archive.value;row.append(group(archive,archiveButton));list.append(row);}if(!roster().length)list.append(make('p','Nessun personaggio registrato.','muted'));page.append(block('Gruppo · '+roster().length+'/'+capacity,make('p',Object.keys(campaign.players).length+' PG registrati · '+Object.keys(campaign.owners??{}).length+' associati','muted'),list));const archived=make('div',undefined,'work-list');for(const [id,p] of Object.entries(campaign.players).filter(([,p])=>!p.active)){const row=make('div',undefined,'player-line');row.append(make('strong',p.name),make('p',(p.archiveReason==='deceased'?'Deceduto':p.archiveReason==='retired'?'Ritirato':'Archiviato (stato precedente)')+' · Livello '+p.level+' · '+num(xpTotal(campaign,id))+' EXP','muted'));archived.append(row);}if(!archived.childElementCount)archived.append(make('p','Nessun personaggio archiviato.','muted'));page.append(block('Personaggi archiviati',archived));const form=make('form',undefined,'work-form');const [nw,n]=field('Nome del PG','text','',{required:true,maxLength:80,placeholder:preview?'Nome dimostrativo':'Nome reale del PG'});const [lw,l]=field('Livello','number','1',{min:1,step:1,required:true,disabled:!preview});const [xw,x]=field('EXP iniziali','number','0',{min:0,step:1,required:true,disabled:!preview});const add=make('button','Aggiungi PG','primary');add.disabled=!!campaign.current||roster().length>=capacity;form.append(nw,lw,xw,add);form.addEventListener('submit',e=>{e.preventDefault();if(!preview&&!confirm('Registrare questo personaggio nell’archivio reale?'))return;command({type:'ADD_PLAYER',id:uid('pg'),name:n.value,level:Number(l.value),baseXp:Number(x.value)},'Personaggio aggiunto.');});page.append(block('Nuovo personaggio',campaign.current?make('p','Anagrafica bloccata durante lobby e sessione.','muted'):make('p','Massimo '+capacity+' PG attivi.','muted'),form,...(preview?[action('Carica PG dimostrativi',fillRoster,'',!!campaign.current||!!Object.keys(campaign.players).length)]:[])));page.append(sessionConfigPanel());}
function sessionConfigPanel(){
 const {capacity,quorum}=sessionPolicy(campaign);
 const locked=Boolean(campaign.current)||pending||!ready||!campaign.revision;
 const form=make('form',undefined,'work-form');
 const [cw,c]=field('Capacità PG attivi','number',capacity,{min:MIN_CAPACITY,max:MAX_CAPACITY,step:1,required:true,disabled:locked});
 const [qw,q]=field('Quorum personalizzato','number',campaign.config?.quorum??quorum,{min:1,max:capacity,step:1,required:true});
 const custom=make('input');custom.type='checkbox';custom.checked=campaign.config?.quorumMode==='custom';custom.disabled=locked;
 const mode=make('label',undefined,'attendance-row');mode.append(custom,make('span','Usa un quorum personalizzato'));
 const save=make('button',campaign.schemaVersion===1?'Attiva configurazione sessioni':'Salva configurazione','primary');
 save.disabled=locked;
 const effective=make('p',undefined,'muted');
 const refresh=()=>{
  q.disabled=locked||!custom.checked;
  q.max=c.value;
  effective.textContent=custom.checked?'Quorum personalizzato: '+q.value:'Quorum predefinito: '+(Number(c.value)-2);
 };
 c.addEventListener('input',refresh);q.addEventListener('input',refresh);custom.addEventListener('change',refresh);refresh();
 form.append(cw,mode,qw,effective,save);
 form.addEventListener('submit',e=>{
  e.preventDefault();
  if(locked||!form.reportValidity())return;
  const config={capacity:c.valueAsNumber,quorumMode:custom.checked?'custom':'default'};
  if(custom.checked)config.quorum=q.valueAsNumber;
  const migrating=campaign.schemaVersion===1;
  if(migrating&&!confirm('Attivare la configurazione delle sessioni? Le versioni Master precedenti non potranno più usare questo archivio.'))return;
  command({type:migrating?'MIGRATE_SESSION_CONFIG':'SET_SESSION_CONFIG',config},'Configurazione confermata.');
 });
 return block('Capacità e quorum',form);
}
function accountsPage(page){
 pageHead(page,'Account e personaggi','Un account Firebase per PG attivo. Gli UID sono identificativi, non credenziali.');
 const locked=!!campaign.current||pending||!ready;
 const map=campaign.bindings??{};const list=make('div',undefined,'work-list');
 for(const [id,p] of roster()){
  const entry=Object.entries(map).find(([,pg])=>pg===id);const row=make('div',undefined,'player-line');const left=make('div');left.append(make('strong',p.name),make('p',entry?'UID: '+entry[0]:'Nessun account associato','muted'));row.append(left);
  if(entry)row.append(action('Revoca associazione',()=>{if(confirm('Revocare l’accesso di questo UID a '+p.name+'?'))command({type:'UNBIND',uid:entry[0],pg:id},'Associazione revocata.');},'',locked));
  else{const [w,u]=field('UID account','text','',{maxLength:128,required:true,autocomplete:'off',disabled:locked,placeholder:preview?'local-test-1':'UID da Firebase Authentication'});row.append(w,action('Associa',()=>{const v=u.value.trim();if(!(preview?validUid(v):validCampaignUid(v))){flash='UID non valido o riservato.';render(active);return;}if(confirm('Associare '+v+' a '+p.name+'?'+(preview?'':' Verifica prima l’identità in Firebase Authentication.')))command({type:'BIND',uid:v,pg:id},'Associazione confermata.');},'primary',locked));}
  list.append(row);
 }
 if(!roster().length)list.append(make('p','Registra prima i personaggi.','muted'));
 page.append(block('Associazioni · '+Object.keys(map).length+'/'+roster().length,list,make('p',preview?'Anteprima: usa UID fittizi, ad esempio local-test-1.':'Copia l’UID dalla console Firebase Authentication e verifica l’account. La plancia non crea utenti e non può verificare l’esistenza dell’UID. L’UID Player Test e il prefisso local-test- non sono ammessi.','muted')));
 if(preview){const [w,u]=field('UID da simulare','text','local-test-1',{autocomplete:'off'});const out=make('p','Nessuna identità simulata.');page.append(block('Simulazione identità locale',w,action('Verifica identità',()=>{const own=ownCharacter(campaign,u.value.trim());out.textContent=own?own.name+' · Livello '+own.level+' · ID '+own.id:'Nessun PG associato.';}),out,make('p','Simulazione locale, non una verifica delle autorizzazioni Firebase.','muted')));}
}
function attendancePanel(session){
 const confirmed=present();
 const {capacity,quorum}=session.sessionPolicy??sessionPolicy(campaign);
 const rows=campaign.invites?roster().filter(([id])=>Object.hasOwn(campaign.invites,id)):roster();
 return block('Presenze · '+confirmed.length+'/'+capacity,makeAttendanceList(rows,confirmed,session.state),
  make('p',session.state==='lobby'?(confirmed.length>=quorum?'Quorum raggiunto · '+quorum+'.':'Quorum '+quorum+' · '+confirmed.length+' adesioni su '+rows.length+' invitati.'):
   'Presenti all’avvio: '+Object.keys(session.startedWith??{}).length+'. Presenze congelate per questa sessione.','muted'));
}
function sessionPage(page){pageHead(page,'Sessione','Lobby, durata reale, partecipanti e ricompense.');const a=campaign.current;const policy=a?.sessionPolicy??sessionPolicy(campaign);if(!a){const [w,title]=field('Titolo della sessione','text','Sessione '+(Object.keys(campaign.sessions).length+1),{required:true,maxLength:120});const f=make('form',undefined,'work-form');const openButton=make('button','Apri lobby','primary');const associated=Object.keys(campaign.owners??{}).length;const minimum=campaign.schemaVersion===2?1:policy.quorum;openButton.disabled=associated<minimum||pending||campaignClockBlocked;f.append(w,openButton);f.addEventListener('submit',e=>{e.preventDefault();command({type:'OPEN_SHARED',id:uid('session'),title:title.value,at:now()},'Lobby aperta.');});page.append(block('Nessuna sessione attiva',make('p','PG attivi: '+roster().length+'/'+policy.capacity+' · associati: '+associated,'muted'),f,make('p','Minimo per aprire: '+minimum+' PG associati. Tutti gli associati ricevono l’invito. Quorum: '+policy.quorum+'.','muted'),action('Gestisci personaggi',()=>openModule('players'))));}else{const state=a.state==='lobby'?'Lobby aperta':review?'Riepilogo':'Sessione in corso';const header=block(a.title,make('p',state,'eyebrow'));if(a.state==='active'){const clock=make('div',fmt(review?review.at-a.startedAt:elapsed(campaign,now())),'work-clock');clock.dataset.liveClock='1';header.append(clock);}page.append(header);if(!review)page.append(attendancePanel(a));else header.append(make('p',present().length+' partecipanti effettivi · '+Object.keys(a.startedWith??{}).length+' presenti all’avvio','muted'));if(a.state==='lobby'){
 const ids=present();
 const disabled=pending||campaignClockBlocked;
 const launch=action('Avvia sessione',()=>command({type:campaign.invites?'START_SHARED':'START',id:a.id,at:now(),present:ids},'Sessione avviata.'),'primary',ids.length<policy.quorum||disabled);
 const actions=[launch];
 if(campaign.schemaVersion===2&&ids.length>0&&ids.length<policy.quorum){
  actions.push(action('Lancia con quorum non raggiunto',()=>{
   if(!confirm('Quorum ordinario: '+policy.quorum+'. Presenti effettivi: '+ids.length+'. Confermi la deroga per questa sessione?'))return;
   command({type:campaign.invites?'START_SHARED_OVERRIDE':'START_OVERRIDE',id:a.id,at:now(),
    present:ids,required:policy.quorum,commandId:crypto.randomUUID()},'Sessione avviata con deroga al quorum.');
  },'',disabled));
 }
 actions.push(action('Annulla lobby',()=>{if(confirm('Annullare la lobby? Nessun EXP verrà assegnato.'))command({type:campaign.invites?'CANCEL_SHARED':'CANCEL_LOBBY',id:a.id,at:now()},'Lobby annullata.');}));
 page.append(group(...actions));
}else if(!review){page.append(group(action('Concludi sessione',()=>{review={at:now(),xp:'0'};campaignClock?.review(true,review.at);render(active);},'primary',!present().length)));}else{const [w,x]=field('EXP complessivi','number',review.xp,{required:true,min:0,step:1});const split=make('div',undefined,'award-list');const summary=make('p');const ok=action('Conferma e archivia',()=>{const c={type:campaign.invites?'FINALIZE_SHARED':'FINALIZE',id:a.id,at:review.at,totalXp:Number(x.value)};if(!x.checkValidity()||!Number.isSafeInteger(c.totalXp)||!present().length)return;if(!confirm('Archiviare definitivamente la sessione e assegnare gli EXP indicati?'))return;command(c,'Sessione archiviata. EXP registrati una sola volta.',()=>{review=null;});},'primary');function estimate(){review.xp=x.value;const total=Number(x.value),valid=x.checkValidity()&&Number.isSafeInteger(total)&&present().length>0;ok.disabled=!valid;split.replaceChildren();if(!valid){summary.textContent='Valore EXP non valido.';return;}const each=Math.floor(total/present().length);for(const [id,p] of roster())split.append(make('div',p.name+' · '+num(present().includes(id)?each:0)+' EXP'));summary.textContent='Distribuiti: '+num(each*present().length)+' EXP · Resto non assegnato: '+num(total-each*present().length)+' EXP';}x.addEventListener('input',estimate);estimate();page.append(block('Riepilogo prima della chiusura',make('p','Verifica gli EXP e seleziona Conferma e archivia per concludere la sessione.'),w,split,summary,group(ok,action('Torna alla sessione',()=>{campaignClock?.review(false,now());review=null;render(active);})),make('p','Il tempo di fine è fissato all’apertura del riepilogo. Se torni alla sessione, il timer riprende dal tempo effettivo.','muted')));}}
 const history=make('div',undefined,'work-list');for(const h of Object.values(campaign.sessions).sort((a,b)=>(b.endedAt??b.cancelledAt??0)-(a.endedAt??a.cancelledAt??0))){const d=make('details',undefined,'history-entry');const sum=make('summary',h.title+' · '+(h.state==='closed'?'Conclusa':'Annullata'));d.append(sum);if(h.quorumException)d.append(make('p','Deroga al quorum · '+h.quorumException.present+' presenti su '+h.quorumException.required+' richiesti.','muted'));if(h.state==='closed'){d.append(make('p',fmt(h.durationMs)+' · '+num(h.totalXp)+' EXP · Resto '+num(h.remainder),'muted'));for(const [id,val] of Object.entries(h.awards??{}))d.append(make('p',(campaign.players[id]?.name??id)+' · '+num(val)+' EXP'));}history.append(d);}if(!history.childElementCount)history.append(make('p','Nessuna sessione archiviata.','muted'));page.append(block('Storico sessioni',history));}
function updateHomeConnection(){
 const freshness=$('home-freshness');
 if(!freshness)return;
 const online=ready&&navigator.onLine;
 freshness.hidden=online&&!pending;
 freshness.textContent=online?'Archivio in aggiornamento.':'Connessione non pronta · Ultimi dati disponibili di questa sessione.';
}
function updateHome(){
 updateMailHome();
 updateHomeConnection();
 const current=campaign.current;
 const previous=Object.values(campaign.sessions).reduce((latest,session)=>
  session.state==='closed'&&(!latest||session.endedAt>latest.endedAt)?session:latest,null);
 const members=roster(),attendance=new Set(present());
 const state=current?(current.state==='lobby'?'Lobby aperta':review?'Riepilogo':'Attiva'):(previous?'Ultima sessione terminata':'Non attiva');
 const values={
  sessionState:state,sessionTitle:current?.title??previous?.title??'Nessuna sessione attiva',
  sessionInfo:members.length+' PG registrati'+(current?' · '+attendance.size+' presenti':''),
  timer:current?.state==='active'?fmt(review?review.at-current.startedAt:elapsed(campaign,now())):
   (!current&&previous&&Number.isFinite(previous.durationMs)?fmt(previous.durationMs):'—:—:—'),
  presence:current?attendance.size+' / '+members.length+' presenti':members.length+' PG registrati',
 };
 for(const [key,value] of Object.entries(values))document.querySelector('[data-field="'+key+'"]').textContent=value;
 $('party-empty').hidden=members.length>0;
 $('home-roster').hidden=!members.length;
 const rows=$('party-rows');
 rows.replaceChildren();
 for(const [id,player] of members){
  const name=make('th',player.name);
  name.scope='row';
  const row=make('tr');
  row.append(name,make('td',num(player.level)),make('td',num(xpTotal(campaign,id))),
   make('td',current?(attendance.has(id)?'Presente':'Assente'):'—'));
  rows.append(row);
 }
 $('home-shortcuts').replaceChildren(...homeShortcuts.map(id=>buttonFor(byId(id),'home-shortcut')));
}
// Production messages remain disabled until account/character authorization is implemented.
function updateMailHome(){const total=deliveryCount(campaign),unread=Object.values(campaign.inboxes??{}).flatMap(Object.values).filter(m=>!m.read).length;for(const [k,v] of Object.entries({messageTitle:total?total+' consegne':'Nessuna comunicazione',messageInfo:unread+' in attesa di presa visione'})){const el=document.querySelector('[data-field="'+k+'"]');if(el)el.textContent=v;}}
function messagePage(page){pageHead(page,'Comunicazioni riservate','Messaggi individuali o broadcast ai PG attivi associati.');
 const eligible=roster().filter(([id])=>campaign.owners?.[id]);const target=make('select');target.setAttribute('aria-label','Destinatario');for(const [id,name] of [['','Seleziona destinatario'],['all','Tutti i PG attivi associati'],...eligible.map(([id,p])=>[id,p.name])]){const opt=make('option',name);opt.value=id;target.append(opt);}
 target.value=mailDraft.to;if(target.selectedIndex<0)target.value='';target.onchange=()=>{mailDraft.to=target.value;};
 const text=make('textarea');text.value=mailDraft.text;text.oninput=()=>{mailDraft.text=text.value;};text.maxLength=500;text.rows=4;text.placeholder='Messaggio (max 500 caratteri)';text.setAttribute('aria-label','Testo messaggio');
 const recipient=make('label','Destinatario','message-field');recipient.append(target);
 const body=make('label','Testo messaggio','message-field');body.append(text);
 const send=action('Invia',()=>{
  if(pending||!ready||!target.value||!text.value.trim())return;
  const ids=target.value==='all'?eligible.map(([id])=>id):[target.value];
  if(!ids.length||ids.some(id=>!eligible.some(([p])=>p===id)))return;
  if(!confirm('Inviare a '+ids.map(id=>campaign.players[id].name).join(', ')+'?'))return;
  command({type:'SEND_MESSAGE',id:'msg-'+crypto.randomUUID(),recipients:ids,text:text.value,at:now()},
   'Comunicazione registrata. La presa visione compare nella cronologia.',
   ()=>{mailDraft={to:'',text:''};});
 },'primary',pending||!ready||!eligible.length);
 target.disabled=text.disabled=pending||!ready;
 if(pending)$('work-notice').textContent='Invio in attesa di conferma…';
 const composer=block('Nuova comunicazione',recipient,body,send,make('p',eligible.length+' PG associati · '+deliveryCount(campaign)+'/1000 consegne archiviate','muted'));
 composer.classList.add('message-compose');page.append(composer);
 page.append(block('Cronologia comunicazioni',makeMessageHistory(campaign,mailboxView)));}



const archiveErrors={
 RESTORE_PROTECTED_HISTORY:'Il backup aggiunge, rimuove o modifica sessioni dello storico protetto. Per il recupero rivolgiti al Product Owner.',
 RESTORE_MIGRATION_REQUIRED:'Attiva lo schema 2 prima di ripristinare questo backup.',
 RESTORE_READBACK:'Esito del ripristino da verificare. Lo stato riletto è diverso dal risultato confermato.',LEGACY_PROGRESS_MISSING:'Backup precedente alla sincronizzazione EXP: non può sostituire questo archivio.',LEGACY_MESSAGES_MISSING:'Backup precedente alle comunicazioni: impossibile sostituire un archivio con messaggi.',LEGACY_LIFECYCLE_MISSING:'Backup precedente al ciclo di vita: non può sostituire un archivio con PG archiviati.',LEGACY_BINDINGS_MISSING:'Backup 06B privo delle associazioni: non può sostituire un archivio con account associati.',INVALID_CAMPAIGN_UID:'Il backup contiene UID non ammessi nella campagna.',INVALID_JSON:'File JSON non valido.',BACKUP_TOO_LARGE:'File troppo grande (limite 4 MiB).',ENVIRONMENT_MISMATCH:'Backup appartenente a un altro ambiente.',DIGEST_MISMATCH:'Impronta SHA-256 non corrispondente.',INVALID_DIGEST:'Impronta non valida.',BACKUP_VERSION:'Formato, versione o ambito non supportati.',REVISION_CONFLICT:'Archivio modificato dopo la verifica. Riparti dal file originale.',RESTORE_SESSION_OPEN:'Chiudi o annulla la sessione corrente prima del ripristino.',RESTORE_SOURCE_SESSION_OPEN:'Backup con sessione aperta: ripristino cloud non ancora supportato.',NOT_READY:'Connessione o sessione non pronta.',REVISION_OVERFLOW:'Limite revisioni raggiunto.'};
function downloadArchive(backup,safety=false){
 const filename=`nightmares-master-${backup.environment}-${safety?'pre-restore-':''}r${backup.archive.revision}-${backup.exportedAt.replace(/[:.]/g,'-')}.json`;
 const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)+'\n'],{type:'application/json'}));const a=make('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);return filename;
}
async function archiveTask(fn){
 if(!authorized||!loaded||!ready||!navigator.onLine||pending||!service)return;
 const g=epoch,adapter=service;pending=true;archiveStatus='Operazione in corso…';render(active);
 const live=()=>g===epoch&&authorized&&service===adapter;
 try{await fn(adapter,live);}
 catch(e){if(live()){archiveDraft=null;archiveStatus=archiveErrors[e.message]??'Operazione non confermata o dati non validi ('+String(e.message).slice(0,100)+'). Verifica lo stato prima di riprovare.';}}
 finally{if(live()){pending=false;render(active);}}
}
function describeArchive(raw){const a=archiveSummary(raw), policy=sessionPolicy(raw);return `Schema ${raw.schemaVersion} · capacità ${policy.capacity} · quorum ${policy.quorum} · revisione ${a.revision} · ${a.players} PG (${a.activePlayers} attivi) · ${Object.keys(raw.bindings??{}).length} associazioni · ${deliveryCount(raw)} consegne · ${a.sessions} sessioni archiviate (${a.closed} concluse) · ${a.current?'Sessione '+(a.current==='lobby'?'in lobby':'attiva'):'Nessuna sessione aperta'}`;}
function archivePage(page){
 pageHead(page,'Archivio','Backup e ripristino per ambiti separati');
 const calendarLink=make('a','Calendario della Ferita');calendarLink.href='#master-calendar-archive';
 const worldLink=make('a','Pressione, Cerchi e prezzi');worldLink.href='#world-backup';
 page.append(block('Scegli i dati da proteggere',
  make('p','Archivio di campagna, calendario, registri privati e Schede Player hanno copie e ripristini distinti.'),
  group(calendarLink,worldLink,action('Backup del Registro PNG',()=>openModule('npc',undefined,false,true))),
  make('p','L’archivio di campagna copre il registro applicativo in RTDB. Un dump RTDB integrale è una procedura amministrativa distinta.'),
  make('p','Gli account Firebase Auth si gestiscono separatamente. Le schede personali v2/v3 si esportano da Impostazioni del Player Companion.','muted')));
 const env=preview?'preview':'campaign', label=preview?'TEST LOCALE':'CAMPAGNA REALE';
 const blocked=pending||!ready||!loaded||!navigator.onLine;
 page.append(block('Esportazione · '+label,make('p',describeArchive(campaign)),make('p','Contiene anagrafica, associazioni UID–PG, sessioni, presenze, livelli, EXP, messaggi, prese visione, inviti e progressione EXP. Non contiene credenziali, token, dati locali del Player Companion o caselle dimostrative. Conserva il file in una posizione privata.','muted'),action('Esporta backup JSON',()=>archiveTask(async(adapter,live)=>{const backup=await makeBackup(await adapter.snapshot(),env);if(live()){archiveManifest=backupManifest('campaign',backup);const file=downloadArchive(backup);archiveStatus='Download richiesto: '+file+'. Verifica che il file sia stato salvato.';}}),'primary',blocked)));
 const file=make('input');file.type='file';file.accept='.json,application/json';file.disabled=blocked;
 file.setAttribute('aria-label','Backup archivio di campagna');
 file.addEventListener('change',()=>{const selected=file.files?.[0];if(!selected)return;archiveDraft=null;archiveTask(async(adapter,live)=>{if(selected.size>MAX_BACKUP_BYTES)throw Error('BACKUP_TOO_LARGE');const backup=await parseBackup(await selected.text(),env);const before=await adapter.snapshot();if(before.current)throw Error('RESTORE_SESSION_OPEN');if(backup.backupVersion<4&&before.progress)throw Error('LEGACY_PROGRESS_MISSING');if(backup.backupVersion<3&&deliveryCount(before))throw Error('LEGACY_MESSAGES_MISSING');if(backup.backupVersion===1&&Object.keys(before.bindings??{}).length)throw Error('LEGACY_BINDINGS_MISSING');if(backup.backupVersion===1&&Object.values(before.players).some(p=>Object.hasOwn(p,'archiveReason')))throw Error('LEGACY_LIFECYCLE_MISSING');if(!preview)ordinaryCloudRestore(before,before,backup);if(live()){archiveDraft={backup,before,safetyFile:null,saved:false,phrase:''};archiveStatus='Backup verificato. Nessuna modifica eseguita.';}});});
 const restorePanel=block('Ripristino · '+label,make('p','Seleziona un backup dello stesso ambiente. Il ripristino sostituisce tutto il registro: non unisce gli storici.','muted'),file);
 if(!preview)restorePanel.append(make('p','Il ripristino ordinario richiede archivio e destinazione senza sessioni aperte. In schema 2 lo storico protetto deve coincidere. Per aggiungere, rimuovere o modificare sessioni archiviate, rivolgiti al Product Owner.','muted'));
 if(archiveDraft){const draft=archiveDraft;restorePanel.append(make('p','STATO CORRENTE: '+describeArchive(draft.before)),make('p','BACKUP: '+describeArchive(draft.backup.archive)),manifestPanel(backupManifest('campaign',draft.backup)));
 if(canonical(draft.before.bindings??{})!==canonical(draft.backup.archive.bindings??{})){restorePanel.append(make('p','ATTENZIONE: il ripristino cambia le autorizzazioni dei giocatori. Verifica gli UID prima di confermare.','work-notice'));for(const [label,s] of [['Prima',draft.before],['Dopo',draft.backup.archive]])for(const [u,pg] of Object.entries(s.bindings??{}))restorePanel.append(make('p',label+': '+u+' → '+s.players[pg].name,'muted'));}
 const lifecycle=s=>Object.fromEntries(Object.entries(s.players).filter(([,p])=>!p.active).map(([id,p])=>[id,p.archiveReason??'legacy']));
 if(canonical(lifecycle(draft.before))!==canonical(lifecycle(draft.backup.archive))){restorePanel.append(make('p','ATTENZIONE: il ripristino cambia lo stato dei personaggi archiviati. Può riportare in vita un PG o rimuoverlo dallo storico.','work-notice'));for(const [label,s] of [['Prima',draft.before],['Dopo',draft.backup.archive]])for(const [id,p] of Object.entries(s.players).filter(([,p])=>!p.active))restorePanel.append(make('p',label+': '+p.name+' — '+(p.archiveReason==='deceased'?'Deceduto':p.archiveReason==='retired'?'Ritirato':'Archiviato'),'muted'));}
 if(draft.before.schemaVersion===2&&draft.backup.archive.schemaVersion===1)restorePanel.append(make('p','L’archivio legacy conserva lo schema e la configurazione correnti. Il roster importato deve rispettarne la capacità.','muted'));
 if(draft.backup.archive.current)restorePanel.append(make('p','La sessione ripristinata mantiene gli orari originali e potrà riprendere nel test locale.','muted'));
 restorePanel.append(action('Scarica copia di sicurezza dello stato corrente',()=>archiveTask(async(adapter,live)=>{const before=await adapter.snapshot();if(canonical(before)!==canonical(draft.before))throw Error('REVISION_CONFLICT');const safety=await makeBackup(before,env);if(live()){draft.safetyFile=downloadArchive(safety,true);draft.saved=false;draft.phrase='';archiveStatus='Download richiesto: '+draft.safetyFile+'. Verifica il file prima di confermare.';}}),'',blocked));
 if(draft.safetyFile){const check=make('input');check.type='checkbox';check.checked=draft.saved;check.disabled=blocked;const lab=make('label',undefined,'attendance-row');lab.append(check,make('span','Ho verificato di aver salvato la copia di sicurezza.'));
 const [wrap,phrase]=field('Digita RIPRISTINA per confermare','text',draft.phrase,{autocomplete:'off',disabled:blocked});
 const go=action('Sostituisci archivio',()=>{if(!ready||!navigator.onLine||pending||!draft.saved||draft.phrase!=='RIPRISTINA'||archiveDraft!==draft)return;if(!confirm('Sostituire integralmente l’archivio (incluse associazioni, messaggi e prese visione) '+label+'?'))return;archiveTask(async(adapter,live)=>{
 if(campaignClockBlocked)throw Error('CLOCK_SESSION_PENDING');
 await reconcileSession(adapter,epoch);
 const restore=()=>adapter.restore(draft.before,draft.backup);
 const next=campaignClock?await campaignClock.guardSession('',restore):await restore();
 if(!live())return;
 const observed=await adapter.snapshot();
 if(!live())return;
 if(canonical(observed)!==canonical(next))throw Error('RESTORE_READBACK');
 archiveDraft=null;archiveManifest=backupManifest('campaign',draft.backup);
 receive(observed);archiveStatus='Ripristino verificato · revisione '+observed.revision+' · Archivio di campagna.';});},'primary',blocked||!draft.saved||draft.phrase!=='RIPRISTINA');
 function enable(){go.disabled=blocked||!draft.saved||draft.phrase!=='RIPRISTINA';}check.onchange=()=>{draft.saved=check.checked;enable();};phrase.oninput=()=>{draft.phrase=phrase.value;enable();};restorePanel.append(lab,wrap,go);}
 restorePanel.append(action('Annulla ripristino',()=>{archiveDraft=null;archiveStatus='Ripristino annullato. Nessuna modifica eseguita.';render(active);},'',blocked));}
 if(archiveDraft&&canonical(archiveDraft.before.inboxes??{})!==canonical(archiveDraft.backup.archive.inboxes??{}))restorePanel.append(make('p','ATTENZIONE: il ripristino sostituisce anche le comunicazioni e le prese visione. Può rendere di nuovo visibili messaggi precedenti; controlla i destinatari e le associazioni.','muted'));
 if(!archiveDraft&&archiveManifest)restorePanel.append(manifestPanel(archiveManifest));
 page.append(restorePanel);const notice=make('p',archiveStatus,'work-notice');notice.setAttribute('role','status');page.append(notice);
}

function tick(){const a=campaign.current;if(a?.state!=='active')return;const value=fmt(review?review.at-a.startedAt:elapsed(campaign,now()));for(const el of document.querySelectorAll('[data-live-clock],[data-field="timer"]'))el.textContent=value;}

$('login-form').addEventListener('submit',async e=>{e.preventDefault();if(!service)return;$('login-button').disabled=true;loginStatus('Verifica credenziali…');try{await service.login($('email').value.trim(),$('password').value);}catch{loginStatus('Accesso non riuscito o non autorizzato.',true);}finally{$('password').value='';$('login-button').disabled=false;}});
$('logout').addEventListener('click',async()=>{
 if(!service||pending||signingOut)return;
 signingOut=true;
 setPrivate(null);
 try{await service.logout();}
 catch{session(false);$('login-button').disabled=true;loginStatus('Disconnessione non confermata: chiudi la scheda.',true);}
 finally{signingOut=false;}
});
if(preview){$('preview-banner').hidden=false;session(true);try{service=previewStore(receive,connection,errorMessage);calendarPanel.connect(previewCalendar());combatPanel.connect(previewCombat());}catch{connection(false);errorMessage('Anteprima non disponibile: apri dal server locale con un browser compatibile.');}}
else if(environment==='campaign'||environment==='emulator'){$('real-banner').hidden=false;if(environment==='emulator')$('real-banner').textContent='Campagna sintetica · emulatori locali';try{const {connect}=await import('./candidate-cloud.js');service=await connect((ok,store,publish,clockFactory)=>{
 if(!ok)setPrivate(null);
 campaignClock?.destroy();
 campaignClock=undefined;
 campaignClockBlocked=Boolean(clockFactory);
 combatPanel.connectClock(undefined,campaignClockBlocked);
 session(ok);
 calendarPanel.connect(clockFactory ? { ...store, narrativeDate:true,
  get narrativeBlocked(){return campaignClockBlocked;},
  async write(expected,mutate,operation){
   if(campaignClock)return campaignClock.calendarWrite(store,expected,mutate,operation);
   if(operation)throw Error('CLOCK_UNAVAILABLE');
   return store.write(expected,value=>{
    const {date,from}=value.clock??{};
    const changed=mutate(value);
    if(changed.clock?.date!==date||changed.clock?.from!==from)throw Error('CLOCK_UNAVAILABLE');
    return changed;
   });
  }
 } : store);
 combatPanel.connect(publish);
 const current=epoch;
 clockFactory?.then(createClock=>{
  if(current!==epoch||!createClock)return;
  try{
   campaignClock=createClock({
    journal:combatPanel.journal,
    session:()=>campaign.current?.state==='active'?campaign.current.id:'',
    archived:id=>campaign.sessions[id],
    now
   });
  }catch{return;}
  campaignClockBlocked=false;
  combatPanel.connectClock(campaignClock);
  campaignClock.wake();
  render(active);
 });
},receive,connection,errorMessage,setPrivate);$('login-button').disabled=false;loginStatus('Accedi con l’account Master.');}catch{loginStatus('Configurazione cloud non disponibile.',true);}}
else{loginStatus('Origine non autorizzata. Apri l’anteprima su localhost con ?preview=1. Non inserire credenziali.',true);}
window.addEventListener('online',()=>{updateHomeConnection();if(authorized&&active==='archive')render(active);calendarPanel.repaint();combatPanel.sync();world.render();synchronizeUtility();if(active==='rituals'&&!ritualPanel)render(active);ritualPanel?.sync();});
window.addEventListener('offline',()=>{updateHomeConnection();if(authorized&&active==='archive')render(active);if(!preview)dmScreen.close();calendarPanel.repaint();combatPanel.sync();world.render();synchronizeUtility();ritualPanel?.sync();});
setInterval(tick,250);
