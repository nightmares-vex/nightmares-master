
'use strict';
const masterTabs=[['home','Plancia'],['calendar','Calendario'],['registry','Registro PNG'],['rituals','Rituali']];
const playerTabs=[['home','Home'],['wounds','Ferite'],['stress','Stress'],['magic','Carico Magico']];
const playerExtras=['sheet','campaign','rituals'];
const classes=['Barbaro','Bardo','Chierico','Druido','Guerriero','Ladro','Mago','Monaco','Paladino','Ranger','Stregone'];
const castingAtThree=new Set(['Bardo','Chierico','Druido','Mago','Stregone']);
const params=new URLSearchParams(location.search);
const player=params.get('role')==='player';
const theme=classes.includes(params.get('class'))?params.get('class'):'Mago';
const casting=castingAtThree.has(theme);
const possible=player?[...playerTabs.map(([key])=>key).filter(key=>casting||key!=='magic'),...playerExtras]:masterTabs.map(([key])=>key);
const view=possible.includes(params.get('view'))?params.get('view'):'home';
const role=player?'player':'master';
const selected=theme==='Mago';
const url=(r,v,t=theme)=>'?role='+r+'&amp;view='+v+(r==='player'?'&amp;class='+t:'');
const badge=(text,kind='')=>'<span class="badge '+kind+'">'+text+'</span>';
const link=(text,v,type='')=>'<a class="button '+type+'" href="'+url(role,v)+'">'+text+'</a>';
const demo=(text,type='')=>'<button type="button" class="'+type+'" data-demo="'+text+'">'+text+'</button>';
const cell=(label,value)=>'<div><dt class="row-label">'+label+'</dt><dd>'+value+'</dd></div>';
const info=(title,body)=>'<details><summary>'+title+'</summary><div class="details-body">'+body+'</div></details>';
const panel=(title,body,kind='')=>'<section class="panel '+kind+'"><h2>'+title+'</h2>'+body+'</section>';
const lead=(title,description='',trailing='')=>'<div class="title"><div><h1>'+title+'</h1>'+
  (description?'<p class="muted">'+description+'</p>':'')+'</div>'+trailing+'</div>';
const iconPaths={
  home:'M3 11 12 3l9 8v10h-6v-6H9v6H3Z',wounds:'M3 5h18v14H3Zm1 8h4l2-4 3 8 2-4h5',
  stress:'M12 5c-1-3-5-3-6 0-3 1-3 5-2 7-2 2 0 6 3 6 1 4 5 3 5-1Zm0 0c1-3 5-3 6 0 3 1 3 5 2 7 2 2 0 6-3 6-1 4-5 3-5-1',magic:'M12 2c5 7 7 11 7 13a7 7 0 0 1-14 0c0-2 2-5 4-7 0 3 1 4 2 4 0-3 1-6 1-10Z',
};
const icon=key=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+iconPaths[key]+'"/></svg>';
const periods=[['Soglia',60,'#92a99b'],['Luce',75,'#cbb47b'],['Cenere',115,'#ac8064'],
  ['Veglia',110,'#788ca5'],['Giorni Fuori dal Tempo',5,'#e1d6b7']];
const weekdays=['Soglia','Opera','Vincolo','Custodia','Quiete'];
let ordinal=95, year=427, ephemeral=true, joined=false, declared=false;

function dateText() {
  let day=ordinal+1;
  for (const [period,length] of periods) {
    if (day>length) { day-=length; continue; }
    return 'Giorno '+day+' · '+period+' · '+year+' d.C.'+(ordinal<360?' · '+weekdays[ordinal%5]:'');
  }
}
function wheel() {
  let start=0;
  const arcs=periods.map(([,length,color])=>{
    const result='<circle cx="160" cy="160" r="112" pathLength="365" fill="none" stroke="'+color+
      '" stroke-width="29" stroke-dasharray="'+length+' '+(365-length)+'" stroke-dashoffset="'+(-start)+'" transform="rotate(-90 160 160)"/>';
    start+=length;return result;
  }).join('');
  return '<svg viewBox="0 0 320 320" role="img" aria-label="Ruota calendariale, '+dateText()+'">'+arcs+
    '<path d="M152 18 L168 18 L160 36 Z" fill="#eae7df" transform="rotate('+((ordinal+.5)*360/365)+' 160 160)"/>'+
    '<text text-anchor="middle" x="160" y="146" class="year">'+year+'</text><text text-anchor="middle" x="160" y="171" class="caption">d.C.</text>'+
    '<text text-anchor="middle" x="160" y="197" class="caption">365 giorni</text></svg>';
}
function legend() {
  return '<ul class="legend">'+periods.map(([name,length,color])=>'<li><svg aria-hidden="true" viewBox="0 0 10 10"><rect width="10" height="10" fill="'+color+
    '"/></svg><span>'+name+'</span><small>'+length+' giorni</small></li>').join('')+'</ul>';
}
function strip() {
  let start=0;
  const spans=periods.map(([,length,color])=>{
    const span='<rect x="'+start+'" y="0" width="'+length+'" height="12" fill="'+color+'"/>';
    start+=length;return span;
  }).join('');
  return '<div class="year-strip"><svg viewBox="0 0 365 12" preserveAspectRatio="none" role="img" aria-label="Giorno '+(ordinal+1)+' su 365">'+spans+
    '<line x1="'+(ordinal+.5)+'" x2="'+(ordinal+.5)+'" y1="0" y2="12" stroke="#151619" stroke-width="5"/>'+
    '<line x1="'+(ordinal+.5)+'" x2="'+(ordinal+.5)+'" y1="0" y2="12" stroke="#fff" stroke-width="2"/></svg><small>Giorno '+(ordinal+1)+' di 365</small></div>';
}
const datePanel=()=>panel('Calendario della Ferita','<p class="long-date"><strong>'+dateText()+'</strong></p>'+strip()+
  info('Periodi dell’anno',legend()),'campaign-date');
const roster=[['Neris Quarzol',3,'3.220'],['Iria Falcite',2,'1.280'],['Timo Feltro',2,'1.190'],['Vela Selce',1,'420'],['Miro Vetro',1,'270']];
function masterHome() {
  const people=panel('Personaggi e partecipanti','<table><thead><tr><th scope="col">Personaggio</th><th scope="col">Livello</th><th scope="col">EXP</th><th scope="col">Presenza</th></tr></thead><tbody>'+
    roster.map(([name,level,xp])=>'<tr><th scope="row">'+name+'</th><td>'+level+'</td><td>'+xp+'</td><td>Presente</td></tr>').join('')+'</tbody></table>');
  const conditions=panel('Condizioni locali','<div class="master-metrics"><div class="metric"><span>Pressione Locale</span><b>42 / 100</b></div>'+
    '<div class="metric"><span>Cerchi operativi</span><b>1</b></div></div><div class="condition"><meter min="0" max="100" value="42" aria-label="Pressione Locale">42 / 100</meter></div>'+
    '<p class="muted"><small>Capacità e Carico nel registro Pressione Locale e Cerchi.</small></p><div class="buttons">'+demo('Apri Pressione Locale e Cerchi')+'</div>');
  return lead('Plancia di sessione','',badge('Anteprima locale'))+
    '<section class="panel session-banner spread"><div><p class="eyebrow">Sessione attiva</p><h2>Officina del Vetro</h2><p class="muted">5 PG registrati · 5 presenti</p></div>'+
    '<div><p class="number">00:18:42</p><small>Durata sessione</small></div><div>'+demo('Gestisci sessione','primary')+'</div></section>'+
    '<div class="master-grid"><div class="stack">'+people+
    panel('Comunicazioni','<div class="spread"><div><p><strong>3 consegne</strong></p><p class="muted">1 in attesa di presa visione</p></div>'+demo('Apri Messaggi')+'</div>')+
    '</div><div class="stack">'+panel('Tempo e luogo','<div class="summary"><div><span class="row-label">Data di campagna</span><strong>'+dateText()+
    '</strong></div><div><span class="row-label">Località corrente</span><strong>Officina del Vetro</strong></div></div><div class="buttons">'+link('Apri Calendario','calendar')+'</div>')+
    conditions+'</div></div>'+
    panel('Strumenti di sessione','<div class="quicklinks">'+demo('DM Screen')+demo('Combattimento')+link('Registro PNG','registry')+link('Rituali','rituals')+demo('Viaggi e percorsi')+'</div>');
}
function masterCalendar() {
  const ops=panel('Gestione della data','<div class="buttons">'+[1,5,10].map((n,i)=>'<button type="button" class="'+(i?'':'primary')+
    '" data-day="'+n+'">+'+n+(n===1?' giorno':' giorni')+'</button>').join('')+'</div>'+
    '<form class="inline-form" id="move-days"><label>Altri giorni<input name="days" type="number" min="1" max="3650000" required></label><button>Avanza</button></form>'+
    '<p class="notice-status" id="date-feedback" role="status"></p>'+info('Correggi la data','<p class="muted">Il runtime richiede la conferma del Master.</p>'+demo('Apri correzione')),'calendar-ops');
  const births=panel('Ricorrenze e nascite','<dl class="summary">'+cell('Ultimo avanzamento','Nessun compleanno')+
    cell('Prossimo','Iria Falcite · 41 Luce')+'</dl>'+info('Date di nascita','<p>Iria Falcite · 41 Luce</p><p>Neris Quarzol · Da impostare</p>'));
  const detail=panel('Data della campagna','<p class="number long-date">'+dateText()+'</p>');
  const structure=panel('Struttura dell’anno',wheel()+legend()+'<p class="muted"><small>'+weekdays.join(' · ')+'</small></p>'+
    '<p class="muted"><small>72 settimane ordinarie · 5 giorni senza attribuzione settimanale</small></p><p class="muted"><small>Il Cataclisma segna l’Anno Zero d.C.</small></p>','calendar-wheel');
  return lead('Calendario della Ferita','Gestione del tempo e riferimenti canonici')+
    '<div class="calendar-layout"><div class="stack">'+ops+births+'</div><div class="stack calendar-reference">'+detail+structure+'</div></div>';
}
function masterRegistry() {
  return lead('Registro PNG','Ricerca e dettaglio del registro',demo('Nuovo PNG','primary'))+
    '<div class="master-grid">'+panel('Personaggi','<label>Cerca nel Registro PNG<input type="search" id="registry-filter"></label>'+
    '<table><thead><tr><th scope="col">Nome</th><th scope="col">Luogo</th><th scope="col">Occupazione</th></tr></thead><tbody>'+
    '<tr><td><button type="button" data-png="ada">Ada Cobalto</button></td><td>Officina del Vetro</td><td>Vetraia</td></tr>'+
    '<tr><td><button type="button" data-png="elio">Elio Frassino</button></td><td>Passerella Nord</td><td>Custode</td></tr></tbody></table>'+
    '<p role="status" id="registry-count">2 risultati</p>'+info('Backup del registro','<p>Esportazione, controllo e ripristino nel flusso esistente.</p>'))+
    panel('Ada Cobalto','<dl class="summary">'+cell('Luogo','Officina del Vetro')+cell('Occupazione','Vetraia')+
    '</dl><div class="buttons">'+demo('Modifica scheda')+'</div>','registry-detail')+'</div>';
}
function masterRituals() {
  return lead('Rituali cooperativi','Officina del Vetro · Proposte, quote e attestazione',demo('Configura rituale','primary'))+
    '<div class="master-grid"><div class="stack">'+panel('Risonanza del Vetro','<p>'+badge('Pronto da attestare','good')+'</p>'+
      '<p class="muted">Livello effettivo 2 · Slot 5 · Carico totale 5</p><dl class="summary">'+
      cell('Celebrante · Neris Quarzol · 3','Adesione confermata')+cell('Assistente · Iria Falcite · 2','Adesione confermata')+'</dl>'+
      '<div class="buttons">'+demo('Attesta e risolvi','primary')+demo('Modifica proposta')+demo('Annulla rituale')+'</div>')+
      panel('Eco della Soglia','<p>'+badge('Rituale risolto','good')+'</p><p>Applicazione da dichiarare.</p>')+
      '</div>'+panel('Aiuto contestuale',
      info('Quando servono nuove adesioni?','<p>Dopo una modifica, ogni partecipante aderisce alla revisione corrente.</p>')+
      info('Cosa attesta il Master?','<p>Il Master attesta le condizioni di preparazione. I giocatori applicano la propria quota manualmente e possono dichiararla.</p>'))+'</div>';
}
const stressTrack=()=>'<ol class="stress-track" aria-label="Stress, 3 di 10">'+Array.from({length:10},(_,i)=>
  '<li class="'+(i<3?'filled':'')+'">'+(i+1)+'</li>').join('')+'</ol>';
const stat=(label,value)=>'<div class="metric"><small>'+label+'</small><p class="number">'+value+'</p></div>';
const portrait='<img class="portrait" src="ritratto.png" alt="Ritratto illustrato del personaggio">';
function identity(showMetrics) {
  return '<section class="panel identity"><div class="avatar-block">'+portrait+'<div><p class="eyebrow">'+theme+' · livello 3</p>'+
    '<h1>Neris Quarzol</h1><p class="muted">Neutrale · Scheda locale</p>'+
    (showMetrics?'<div class="person-metrics"><span><strong>18</strong> PF max</span><span><strong>10</strong> Soglia di Trauma</span><span><strong>+2</strong> Tempra</span></div>':'')+
    '</div></div></section>';
}
function direct(key, title, fixed, detail) {
  return '<a '+(key==='magic'?'id="direct-magic" ':'')+'class="home-link" href="'+url(role,key)+'"><div class="spread"><h2>'+
    icon(key)+title+'</h2><span class="number">'+fixed+'</span></div>'+detail+'</a>';
}
function playerHome() {
  return identity(true)+'<div class="personal-cards" data-count="'+(casting?'3':'2')+'">'+
    direct('wounds','Ferite','1','<small>0 menomazioni</small>')+direct('stress','Stress','3 / 10',stressTrack())+
    (casting?direct('magic','Carico Magico',selected?'2 / 8':'','<small>'+(selected?'Concentrazione +5':'Tradizione '+theme)+'</small>'+(selected?'<div class="track" aria-hidden="true"><i></i></div>':'')):'')+
    '</div><div class="player-grid">'+datePanel()+
    panel('Campagna','<div class="spread"><p><strong>Officina del Vetro</strong></p>'+badge('Sessione in corso','good')+'</div>'+
    '<p class="muted"><small>3.220 EXP · 1 comunicazione</small></p><div class="buttons">'+link('Apri Campagna','campaign')+link('Rituali','rituals')+'</div>')+'</div>'+
    panel('Anteprima delle classi','<label class="class-preview"><span>Classe del campione</span><select id="theme-select">'+
    classes.map(name=>'<option'+(name===theme?' selected':'')+'>'+name+'</option>').join('')+'</select></label>');
}
function playerSheet() {
  return identity(false)+'<div class="player-grid">'+
    panel('Caratteristiche','<dl class="summary">'+cell('Forza','10')+cell('Destrezza','12')+cell('Costituzione','12')+
    cell('Intelligenza','16')+cell('Saggezza','11')+cell('Carisma','9')+'</dl>','class-panel')+
    panel('Scheda personaggio','<dl class="summary">'+cell('Punti ferita massimi','18')+cell('Tempra','+2')+
    cell('Riflessi','+2')+cell('Volontà','+3')+cell('Concentrazione','+5')+'</dl><div class="buttons">'+demo('Modifica profilo','primary')+'</div>')+'</div>';
}
function playerWounds() {
  const zones=['Testa','Braccio destro','Braccio sinistro','Torso','Gamba destra','Gamba sinistra'];
  const zone=(name,pressed=false)=>'<button type="button" data-zone="'+name+'" aria-pressed="'+pressed+'">'+name+'</button>';
  return lead('Ferite','Neris Quarzol · Scheda locale')+
    '<div class="player-grid"><div class="stack">'+panel('Stato anatomico','<div class="statutory">'+stat('Soglia di Trauma','10')+stat('Tempra','+2')+
    stat('Ferite','1')+'</div><div class="buttons">'+demo('Registra nuovo trauma','primary')+'</div>'+
    '<figure class="anatomy"><div class="stack">'+[zones[0],zones[1],zones[3]].map(name=>zone(name,name==='Testa')).join('')+'</div>'+
    '<img src="anatomia.png" alt="Tavola anatomica del personaggio"><div class="stack">'+[zones[2],zones[4],zones[5]].map(name=>zone(name)).join('')+
    '</div></figure><p class="art-note muted"><small>1 ferita trattata · 0 menomazioni</small></p>','class-panel')+'</div>'+
    '<div class="stack">'+panel('Ferite e azioni disponibili','<h3>Testa</h3><p class="muted">In convalescenza · 1/2 giorni</p>'+demo('Gestisci convalescenza'))+
    panel('Dettaglio anatomico','<p id="zone-detail" role="status">Testa · Ferita trattata</p>')+'</div></div>';
}
function playerStress() {
  return lead('Stress','Neris Quarzol · Scheda locale')+'<div class="player-grid">'+
    panel('Stress attuale','<div class="spread"><p class="number">3 / 10</p>'+badge('In controllo','good')+'</div>'+stressTrack()+
    '<div class="buttons">'+demo('Gestisci Stress','primary')+'</div>','class-panel')+
    panel('Azioni e condizioni','<p class="muted">Consulta la gestione dello Stress nella scheda personale.</p>'+
      info('Recupero e condizioni','<p>Il prototipo conserva separati lettura dello stato e intervento sulla scheda.</p>'))+'</div>';
}
function playerMagic() {
  return lead('Carico Magico','Neris Quarzol · '+theme)+
    '<div class="player-grid"><div class="stack">'+panel('Carico attuale / limite',
    (selected?'<div class="spread"><p class="number">2 / 8</p>'+badge('Entro il limite','good')+'</div><div class="track" aria-hidden="true"><i></i></div>'+
    '<dl class="summary">'+cell('Concentrazione ordinaria','+5')+cell('Contro sovraccarico','+5')+'</dl>':'<p class="muted">Campione di navigazione per questa classe.</p>')+
    info('Dettaglio calcoli','<p>I valori della scheda e i calcoli restano quelli del runtime qualificato.</p>'),'class-panel')+
    panel('Recupero','<div class="buttons">'+demo('1h senza magia')+demo('Riposo sicuro 8h')+'</div>')+'</div>'+
    panel('Lancia incantesimo','<p class="muted">Seleziona lo slot effettivamente utilizzato nella scheda.</p>'+
    '<div class="buttons">'+['0°','1°','2°'].map(text=>demo(text)).join('')+'</div>'+
    info('Altre fonti / rituali','<p>La quota cooperativa continua a essere applicata manualmente.</p>'+link('Rituali','rituals')))+'</div>';
}
function playerCampaign() {
  return lead('Campagna','Officina del Vetro',badge('Sessione in corso','good'))+
    '<div class="player-grid">'+datePanel()+panel('Sessione e account','<p>Partecipazione confermata · Neris Quarzol</p>'+
    info('EXP · 3.220','<p>Storico e totale consultabili dalla campagna.</p>')+
    info('Messaggi · 1','<p>Una comunicazione da leggere.</p>')+
    info('Account','<p>Personaggio associato · Neris Quarzol</p>')+
    '<div class="buttons">'+link('Apri Rituali','rituals','primary')+'</div>')+'</div>';
}
function playerRituals() {
  return lead('Rituali cooperativi','Comunicazioni del tuo personaggio')+
    '<div class="player-grid"><div class="stack">'+
      (ephemeral?'<aside class="panel" data-ephemeral><div class="spread"><p role="status">Proposta rituale non più disponibile.</p>'+
        '<button type="button" data-dismiss>Chiudi</button></div><p class="muted"><small>Nessuna azione ulteriore richiesta.</small></p></aside>':'')+
      '<section class="panel class-panel" data-invite><h2>Risonanza del Vetro</h2><p>'+badge(joined?'Adesione confermata':'Partecipazione richiesta',joined?'good':'wait')+
      '</p><p class="muted">Celebrante · Livello effettivo 2 · Slot 5 · Quota 3</p>'+
      (joined?'':'<div class="buttons"><button type="button" class="primary" data-join>Aderisci al rituale</button></div>')+'</section></div>'+
      '<section class="panel class-panel" data-share><h2>Eco della Soglia</h2><p>'+badge('Rituale risolto','good')+'</p>'+
      '<p class="muted">Assistente · Quota personale 2</p><h3>'+(declared?'Applicazione dichiarata al Master':'Carico personale da applicare')+'</h3>'+
      '<p>Applica la quota manualmente nella scheda, poi invia la dichiarazione.</p>'+
      info('Aiuto per l’applicazione manuale','<p>Se hai riposato dopo la risoluzione, concorda l’applicazione al tavolo.</p>')+
      (declared?'':'<div class="buttons"><button type="button" data-declare>Dichiaro di aver applicato la quota</button></div>')+'</section></div>';
}
const pages=player?{home:playerHome,sheet:playerSheet,wounds:playerWounds,stress:playerStress,magic:playerMagic,campaign:playerCampaign,rituals:playerRituals}:
  {home:masterHome,calendar:masterCalendar,registry:masterRegistry,rituals:masterRituals};
document.body.className=role;
document.body.dataset.view=view;
document.body.dataset.theme=theme.toLowerCase();
document.body.dataset.casting=String(casting);
document.querySelector('#top').innerHTML='<div class="top"><div class="'+(player?'player-head':'brand')+'">'+
  '<div class="brand"><img src="congrega.png" alt="Simbolo della Congrega">'+(player?'': '<div><p class="eyebrow">The World of the Nightmares</p><strong>Master Companion</strong></div>')+'</div>'+
  (player?portrait+'<div><p class="eyebrow">'+theme+' · 3</p><strong class="character-name">Neris Quarzol</strong></div>':'')+'</div>'+
  '<nav class="switch" aria-label="Viste e prototipi">'+(player?link('Scheda','sheet')+link('Campagna','campaign'):'')+
  '<a class="button" '+(!player?'aria-current="page"':'')+' href="'+url('master','home')+'">Master</a>'+
  '<a class="button" '+(player?'aria-current="page"':'')+' href="'+url('player','home')+'">Player</a></nav></div>';
const nav=document.querySelector(player?'#personal-nav':'#master-nav');
nav.hidden=false;
if (!player) nav.className='master-nav';
function navLink([key,name]) {
  return '<a '+(key===view?'aria-current="page" ':'')+'href="'+url(role,key)+'">'+(player?icon(key):'')+name+'</a>';
}
nav.innerHTML=player?playerTabs.filter(([key])=>casting||key!=='magic').map(navLink).join(''):
  '<div class="rail"><p class="eyebrow">Sessione e registri</p><ul>'+masterTabs.map(tab=>'<li>'+navLink(tab)+'</li>').join('')+'</ul></div>';
const content=document.querySelector('#content');
function render() { content.innerHTML='<div class="stack">'+pages[view]()+'</div>'; }
render();

function advance(days) {
  const next=year*365+ordinal+days;
  if (!Number.isSafeInteger(days)||days<1||next>=10000*365) {
    content.querySelector('#date-feedback').textContent='Data fuori intervallo.';
    return;
  }
  const action=document.activeElement?.dataset.day;
  year=Math.floor(next/365);
  ordinal=next%365;
  render();
  content.querySelector(action?'[data-day="'+action+'"]':'#move-days button')?.focus();
  content.querySelector('#date-feedback').textContent='Data aggiornata nella simulazione locale.';
}
content.addEventListener('submit',event=>{
  if (event.target.id!=='move-days') return;
  event.preventDefault();
  advance(event.target.elements.days.valueAsNumber);
});
content.addEventListener('input',event=>{
  if (event.target.id!=='registry-filter') return;
  let visible=0;
  for (const row of content.querySelectorAll('tbody tr')) {
    row.hidden=!row.textContent.toLowerCase().includes(event.target.value.trim().toLowerCase());
    if (!row.hidden) visible++;
  }
  content.querySelector('#registry-count').textContent=visible+(visible===1?' risultato':' risultati');
});
content.addEventListener('change',event=>{
  if(event.target.id==='theme-select') location.search='?role=player&view=home&class='+encodeURIComponent(event.target.value);
});
content.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button) return;
  if (button.dataset.day) { advance(Number(button.dataset.day)); return; }
  if (button.hasAttribute('data-dismiss')||button.hasAttribute('data-join')||button.hasAttribute('data-declare')) {
    const share=button.hasAttribute('data-declare');
    if (button.hasAttribute('data-dismiss')) ephemeral=false;
    if (button.hasAttribute('data-join')) joined=true;
    if (share) declared=true;
    render();
    const heading=content.querySelector(share?'[data-share] h2':'[data-invite] h2');
    heading.setAttribute('tabindex','-1');
    heading.focus();
    return;
  }
  if (button.dataset.zone) {
    for (const zone of content.querySelectorAll('[data-zone]')) zone.setAttribute('aria-pressed',String(zone===button));
    content.querySelector('#zone-detail').textContent=button.dataset.zone+(button.dataset.zone==='Testa'?' · Ferita trattata':' · Integro');
    return;
  }
  if (button.dataset.png) {
    const detail=content.querySelector('.registry-detail');
    const data=button.dataset.png==='ada'?['Ada Cobalto','Officina del Vetro','Vetraia']:['Elio Frassino','Passerella Nord','Custode'];
    detail.innerHTML='<h2>'+data[0]+'</h2><dl class="summary">'+cell('Luogo',data[1])+cell('Occupazione',data[2])+'</dl>'+
      '<div class="buttons">'+demo('Modifica scheda')+'</div>';
    return;
  }
  if (!button.dataset.demo) return;
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-label',button.dataset.demo);
  dialog.innerHTML='<h2>'+button.dataset.demo+'</h2><p>Anteprima locale del controllo. Le operazioni applicative restano nel runtime.</p>'+
    '<div class="buttons"><button type="button" autofocus>Chiudi</button></div>';
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{dialog.remove();button.focus();},{once:true});
  document.body.append(dialog);
  dialog.showModal();
});
