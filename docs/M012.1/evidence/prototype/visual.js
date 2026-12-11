
'use strict';
const masterTabs = [['home','Plancia'],['calendar','Calendario'],['registry','Registro PNG'],['rituals','Rituali']];
const playerTabs = [['home','Home'],['sheet','Scheda'],['mechanics','Meccaniche'],['campaign','Campagna'],['rituals','Rituali']];
const query = new URLSearchParams(location.search);
const player = query.get('role') === 'player';
const tabs = player ? playerTabs : masterTabs;
const requested = query.get('view');
const view = tabs.some(([id]) => id === requested) ? requested : 'home';
const url = (role, page) => '?role=' + role + '&amp;view=' + page;
const here = page => url(player ? 'player' : 'master', page);
const mark = (text, kind='') => '<span class="badge '+kind+'">'+text+'</span>';
const action = (label, kind='') => '<button type="button" class="'+kind+'" data-demo="'+label+'">'+label+'</button>';
const link = (label,id,kind='') => '<a class="button '+kind+'" href="'+here(id)+'">'+label+'</a>';
const panel = (name, body, className='') => '<section class="panel '+className+'"><h2>'+name+'</h2>'+body+'</section>';
const lead = (title, desc='', trailing='') => '<div class="heading"><div><h1>'+title+'</h1>'+
  (desc ? '<p class="muted">'+desc+'</p>' : '')+'</div>'+trailing+'</div>';
const info = (title, content) => '<details><summary>'+title+'</summary><div class="details-body">'+content+'</div></details>';
const row = (label, value) => '<div class="line"><span>'+label+'</span><strong>'+value+'</strong></div>';
const swatch = (fill) => '<svg class="swatch" viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" fill="'+fill+'"/></svg>';

const periods = [
  ['Soglia',60,'#92a99b'],['Luce',75,'#cbb47b'],['Cenere',115,'#ac8064'],
  ['Veglia',110,'#788ca5'],['Giorni Fuori dal Tempo',5,'#e1d6b7'],
];
const weekdays = ['Soglia','Opera','Vincolo','Custodia','Quiete'];
let ordinal = 95, year = 427, joined = false, declared = false;
function dateText() {
  let day = ordinal + 1;
  for (const [period,length] of periods) {
    if (day > length) { day -= length; continue; }
    return 'Giorno '+day+' · '+period+' · '+year+' d.C.' + (ordinal < 360 ? ' · '+weekdays[ordinal%5] : '');
  }
}
function wheel() {
  let start=0;
  const arcs = periods.map(([period, length, color]) => {
    const arc = '<circle cx="160" cy="160" r="112" pathLength="365" fill="none" stroke="'+color+
      '" stroke-width="29" stroke-dasharray="'+length+' '+(365-length)+'" stroke-dashoffset="'+(-start)+
      '" transform="rotate(-90 160 160)" aria-hidden="true"/>';
    start += length;
    return arc;
  }).join('');
  return '<svg viewBox="0 0 320 320" role="img" aria-label="Ruota calendariale, '+dateText()+'">'+arcs+
    '<path d="M152 18 L168 18 L160 36 Z" fill="#f3ede1" transform="rotate('+((ordinal+.5)*360/365)+' 160 160)"/>'+
    '<text x="160" y="146" text-anchor="middle" class="wheel-year">'+year+'</text>'+
    '<text x="160" y="172" text-anchor="middle" class="wheel-caption">d.C.</text>'+
    '<text x="160" y="197" text-anchor="middle" class="wheel-caption">365 giorni</text></svg>';
}
function legend() {
  return '<ul class="legend">'+periods.map(([name,days,color]) =>
    '<li>'+swatch(color)+'<span>'+name+'</span><small>'+days+' giorni</small></li>').join('')+'</ul>';
}
function strip() {
  let start = 0;
  const blocks = periods.map(([name,length,fill]) => {
    const rect = '<rect x="'+start+'" y="0" width="'+length+'" height="12" fill="'+fill+'" />';
    start += length;
    return rect;
  }).join('');
  return '<svg class="year" viewBox="0 0 365 12" preserveAspectRatio="none" role="img" aria-label="Progressione dell’anno. Giorno '+(ordinal+1)+' di 365.">'+
    blocks+'<line x1="'+(ordinal+.5)+'" x2="'+(ordinal+.5)+'" y1="0" y2="12" stroke="#15191e" stroke-width="5"/>'+
    '<line x1="'+(ordinal+.5)+'" x2="'+(ordinal+.5)+'" y1="0" y2="12" stroke="#ffffff" stroke-width="2"/></svg>'+
    '<p class="muted"><small>Giorno '+(ordinal+1)+' di 365</small></p>';
}
function datePanel() {
  return '<section class="panel current emphasis"><h2>Data della campagna</h2><p class="value" id="sample-date">'+dateText()+'</p>'+strip()+'<p class="muted"><small>Ultima data ricevuta dal Master</small></p>'+
    info('Periodi dell’anno',legend())+'</section>';
}
function masterHome() {
  return lead('Plancia di sessione','Sessione di prova · Officina del Vetro',mark('● Sessione attiva','good'))+
    '<div class="cards">'+panel('Sessione','<p class="value">5 presenti</p><p class="muted">Registro di sessione</p>')+
    panel('Calendario','<p>'+dateText()+'</p><div class="actions">'+link('Apri Calendario','calendar')+'</div>')+
    panel('Rituali','<p class="value">1 da attestare</p><div class="actions">'+link('Apri Rituali','rituals')+'</div>')+'</div>'+
    '<div class="columns">'+panel('Registro e strumenti','<div class="summary">'+row('Personaggi presenti','5')+row('Messaggi da rileggere','1')+
      row('Voci del Registro PNG','2')+'</div><div class="actions">'+link('Apri Registro PNG','registry','primary')+'</div>')+
    panel('Pressione Locale e Cerchi','<p>Consulta i due pannelli operativi esistenti dalla loro vista.</p><p class="muted">Il prototipo conserva l’accesso dalla plancia.</p>')+'</div>';
}
function masterCalendar() {
  const ops = '<div class="panel time-ops"><div class="pane-title"><h2>Gestione della data</h2>'+mark('Master')+'</div>'+
    '<div class="actions">'+[1,5,10].map((n,i)=>'<button type="button" class="'+(i?'':'primary')+
      '" data-day="'+n+'">+'+n+' '+(i?'giorni':'giorno')+'</button>').join('')+'</div>'+
    '<form class="form-row" id="move-days"><label>Altri giorni<input name="days" type="number" min="1" max="3650000" required></label><button>Avanza</button></form>'+
    '<p class="operation" id="feedback" role="status"></p>'+
    info('Correggi la data','<p class="muted">La correzione della data corrente richiede conferma.</p><div class="actions">'+action('Apri correzione')+'</div>')+'</div>';
  const births = panel('Compleanni','<div class="summary">'+row('Ultimo avanzamento','Nessun compleanno')+
    row('Prossimo','Iria Falcite · 41 Luce')+'</div>');
  const dates = panel('Date di nascita',info('Iria Falcite · 41 Luce','<p class="muted">Data consultabile nella simulazione.</p>')+
    info('Neris Quarzol · Da impostare','<p class="muted">Il form esistente resta nella sezione di gestione.</p>'));
  const reference = '<div class="panel ref"><h2>Struttura dell’anno</h2>'+wheel()+legend()+
    '<p class="muted"><small>'+weekdays.join(' · ')+'</small></p><p class="muted"><small>72 settimane ordinarie · 5 giorni senza attribuzione settimanale</small></p>'+
    '<p class="muted"><small>Il Cataclisma segna l’Anno Zero d.C.</small></p></div>';
  return lead('Calendario della Ferita','Gestione della data e ricorrenze')+
    '<div class="columns calendar"><div class="stack reference"><section class="panel current emphasis"><h2>Data della campagna</h2><p class="value" id="sample-date">'+dateText()+
    '</p><p class="muted">Data di campagna · anteprima locale</p></section>'+reference+'</div><div class="stack managed">'+ops+
    births+dates+'</div></div>';
}
function masterRegistry() {
  return lead('Registro PNG','Ricerca e consultazione del registro condiviso',action('Nuovo PNG','primary'))+
    '<div class="columns">'+panel('Personaggi','<label>Cerca nel registro<input id="registry-filter" placeholder="Nome del PNG"></label>'+
    '<table><thead><tr><th scope="col">Nome</th><th scope="col">Luogo</th><th scope="col">Occupazione</th></tr></thead><tbody>'+
    '<tr><td>Ada Cobalto</td><td>Officina del Vetro</td><td>Vetraia</td></tr>'+
    '<tr><td>Elio Frassino</td><td>Passerella Nord</td><td>Custode</td></tr></tbody></table><p id="registry-empty" hidden>Nessun risultato.</p>')+
    panel('Ada Cobalto','<p class="muted">Dettaglio dimostrativo</p><div class="summary">'+row('Luogo','Officina del Vetro')+
    row('Occupazione','Vetraia')+'</div><div class="actions">'+action('Modifica')+'</div>')+'</div>';
}
function masterRituals() {
  return lead('Rituali cooperativi','Proposte, risoluzione e dichiarazioni dei partecipanti',action('Configura rituale','primary'))+
    '<div class="columns">'+panel('Proposte e quote',
    '<article class="stack-sm"><div class="spread"><h3>Risonanza del Vetro</h3>'+mark('Pronto da attestare','good')+'</div>'+
    '<p class="muted">Livello effettivo 2 · Slot 5 · Carico totale 5</p><div class="summary">'+
    row('Celebrante · Neris Quarzol · 3','Adesione confermata')+row('Assistente · Iria Falcite · 2','Adesione confermata')+'</div>'+
    '<div class="actions">'+action('Attesta e risolvi','primary')+action('Modifica proposta')+action('Annulla rituale')+'</div></article>')+
    '<div class="stack">'+panel('Guida alla risoluzione',
    info('Come funziona l’attestazione?','<p>Il Master attesta le condizioni previste. Le quote sono applicate manualmente dai giocatori, che possono dichiararne l’applicazione.</p>')+
    info('Quando si richiede una nuova adesione?','<p>Una modifica della proposta crea una revisione che richiede nuove adesioni.</p>'))+
    panel('Rituale risolto','<h3>Eco della Soglia</h3>'+mark('Applicazione da dichiarare','warn')+
    '<p class="operation" role="status" id="feedback"></p>')+'</div></div>';
}
function identity(heading='Neris Quarzol') {
  return '<section class="panel hero"><img class="portrait" src="ritratto.png" alt="Ritratto illustrato di Neris Quarzol">'+
    '<div><p class="overline">Mago · Livello 3</p><h1>'+heading+'</h1><p class="muted" id="sheet-caption">Scheda locale</p>'+
    (view==='home'?'<div class="actions">'+link('Apri scheda','sheet','primary')+'</div>':'')+'</div></section>';
}
function mechanics() {
  return '<section class="panel mechanics"><h2>Meccaniche personali</h2>'+
    '<a href="'+here('mechanics')+'">Ferite <strong>1</strong></a><a href="'+here('mechanics')+'">Stress <strong>3 / 10</strong></a>'+
    '<a href="'+here('mechanics')+'">Carico Magico <strong>2 / 8</strong></a></section>';
}
function campaignBlocks() {
  return panel('Campagna',mark('● Connesso','good')+'<p class="muted">Officina del Vetro</p>'+
    info('EXP · 3.220','<p>Storico e totale consultabili dalla campagna.</p>')+
    info('Messaggi','<p>1 comunicazione da leggere.</p>')+
    info('Account','<p>Personaggio associato · Neris Quarzol</p>')+
    '<div class="actions">'+link('Apri Rituali','rituals')+'</div>');
}
function playerHome() {
  return identity()+'<div class="columns"><div class="stack">'+datePanel()+mechanics()+'</div><div class="stack">'+
    panel('Scheda a colpo d’occhio','<div class="sheet-stats"><div><small>PF max</small><p class="value">18</p></div>'+
      '<div><small>Tempra</small><p class="value">+2</p></div><div><small>Trauma</small><p class="value">10</p></div></div>')+
    campaignBlocks()+'</div></div>';
}
function playerSheet() {
  return identity('Scheda personaggio')+'<div class="columns">'+
    panel('Caratteristiche','<div class="summary">'+row('Forza','10')+row('Destrezza','12')+row('Costituzione','12')+
      row('Intelligenza','16')+row('Saggezza','11')+row('Carisma','9')+'</div>')+
    panel('Valori operativi','<div class="summary">'+row('Punti ferita massimi','18')+row('Tempra','+2')+
      row('Riflessi','+2')+row('Volontà','+3')+row('Concentrazione','+5')+'</div><div class="actions">'+action('Modifica profilo')+'</div>')+'</div>';
}
function playerMechanics() {
  return lead('Meccaniche personali','Neris Quarzol · Disponibili dalla scheda locale')+
    '<div class="cards">'+panel('Ferite','<p class="value">1</p><p class="muted">Ferita registrata · trattata</p>')+
    panel('Stress','<p class="value">3 / 10</p><p class="muted">In controllo</p>')+
    panel('Carico Magico','<p class="value">2 / 8</p><p class="muted">Mago · concentrazione +5</p>')+'</div>'+
    panel('Carico e procedure',info('Recupero','<p>Consulta le azioni locali esistenti nella scheda.</p>')+
      info('Sovraccarico','<p>Il risultato e i passaggi in sospeso restano visibili nel flusso personale.</p>'));
}
function playerCampaign() {
  return lead('Campagna','Officina del Vetro')+'<div class="columns"><div class="stack">'+datePanel()+
    panel('Stato della connessione','<p>'+mark('Offline · esempio','warn')+'</p>'+
      '<p class="muted">La scheda personale resta disponibile. Messaggi, inviti ed EXP verranno riletti alla riconnessione.</p>')+
    '</div>'+campaignBlocks()+'</div>';
}
function playerRituals() {
  return lead('Rituali cooperativi','Comunicazioni e quote del tuo personaggio')+'<div class="columns"><div class="stack">'+
    panel('Risonanza del Vetro','<p>'+mark(joined?'Adesione confermata':'Partecipazione richiesta',joined?'good':'warn')+
      '</p><p class="muted">Celebrante · Livello effettivo 2 · Slot 5 · Quota 3</p>'+
      (joined?'<p>La conferma vale per questa proposta.</p>':'<div class="actions"><button type="button" class="primary" data-ritual="join">Aderisci al rituale</button></div>'))+
    panel('Proposta annullata','<p>'+mark('Rituale annullato','bad')+'</p><p class="muted">Nessuna azione richiesta. Stato campione per la revisione.</p>')+
    '</div>'+panel('Eco della Soglia','<p>'+mark('Rituale risolto','good')+'</p><p class="muted">Assistente · Quota personale 2</p>'+
      '<div class="stack-sm"><p><strong>'+ (declared?'Applicazione dichiarata al Master':'Carico personale da applicare')+
      '</strong></p><p>Applica la quota manualmente nella scheda e poi invia la dichiarazione al Master.</p>'+
      info('Aiuto per l’applicazione manuale','<label class="check"><input type="checkbox" id="no-rest">Nessun riposo tra risoluzione e applicazione</label>'+
        '<button type="button" data-ritual="inspect">Verifica sulla scheda</button><p class="operation" id="assist-feedback" role="status"></p>')+
      (declared?'':'<button type="button" data-ritual="declare">Dichiaro di aver applicato la quota</button>')+
      '<p class="muted">La dichiarazione comunica al Master quanto riferisci.</p><p id="feedback" class="operation" role="status"></p></div>')+'</div>';
}
const pages = player ?
  {home:playerHome,sheet:playerSheet,mechanics:playerMechanics,campaign:playerCampaign,rituals:playerRituals} :
  {home:masterHome,calendar:masterCalendar,registry:masterRegistry,rituals:masterRituals};
document.body.classList.toggle('player', player);
document.querySelector('#top').innerHTML = '<div class="top"><div class="brand"><img src="congrega.png" alt="Simbolo della Congrega">'+
  '<div><strong>Nightmares</strong><span>'+(player?'Player Companion':'Master Companion')+'</span></div></div>'+
  '<nav class="switch" aria-label="Prototipi"><a '+(!player?'aria-current="page"':'')+' href="'+url('master','home')+
  '">Master</a><a '+(player?'aria-current="page"':'')+' href="'+url('player','home')+'">Player</a></nav></div>';
document.querySelector('#nav').innerHTML = '<ul>'+tabs.map(([id,label])=>
  '<li><a '+(id===view?'aria-current="page"':'')+' href="'+here(id)+'">'+label+'</a></li>').join('')+'</ul>';
const content = document.querySelector('#content');
function render() { content.innerHTML = '<div class="stack">'+pages[view]()+'</div>'; }
render();

function advance(days) {
  const day = year * 365 + ordinal + days;
  if (!Number.isSafeInteger(day) || day >= 10000*365) {
    document.querySelector('#feedback').textContent = 'Data fuori intervallo.';
    return;
  }
  year = Math.floor(day/365); ordinal = day%365;
  const focused = document.activeElement?.dataset.day;
  render();
  if (focused) content.querySelector('[data-day="'+focused+'"]')?.focus();
  else content.querySelector('#move-days button')?.focus();
  document.querySelector('#feedback').textContent = 'Data aggiornata nella simulazione.';
}
document.addEventListener('submit', event => {
  if (event.target.id !== 'move-days') return;
  event.preventDefault();
  advance(event.target.elements.days.valueAsNumber);
});
document.addEventListener('input', ({target}) => {
  if (target.id !== 'registry-filter') return;
  let visible=0;
  for (const row of content.querySelectorAll('tbody tr')) {
    row.hidden=!row.cells[0].textContent.toLowerCase().includes(target.value.toLowerCase());
    if (!row.hidden) visible++;
  }
  document.querySelector('#registry-empty').hidden=visible>0;
});
document.addEventListener('click', ({target}) => {
  const button = target.closest('button');
  if (!button) return;
  if (button.dataset.day) { advance(Number(button.dataset.day)); return; }
  const task = button.dataset.ritual;
  if (task==='inspect') {
    const assist = document.querySelector('#no-rest').checked;
    document.querySelector('#assist-feedback').textContent = assist ?
      'Nella scheda puoi aprire la registrazione manuale della quota.' :
      'Se c’è stato un riposo, concorda l’applicazione al tavolo.';
  }
  if (task==='join' || task==='declare') {
    const section = button.closest('section');
    const order = Array.from(content.querySelectorAll('section')).indexOf(section);
    if (task==='join') joined=true;
    else declared=true;
    render();
    const label = content.querySelectorAll('section')[order]?.querySelector('h2');
    label?.setAttribute('tabindex','-1');
    label?.focus();
    document.querySelector('#feedback').textContent = task==='join' ? 'Adesione confermata nella simulazione.' :
      'Applicazione dichiarata al Master nella simulazione.';
  }
  if (button.dataset.demo) {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', button.dataset.demo);
    dialog.innerHTML = '<h2>'+button.dataset.demo+'</h2><p class="muted">Anteprima grafica. L’operazione applicativa è illustrata nel dossier.</p>'+
      '<form method="dialog" class="actions"><button autofocus>Chiudi</button></form>';
    dialog.addEventListener('close', () => { dialog.remove(); button.focus(); }, {once:true});
    document.body.append(dialog);
    dialog.showModal();
  }
});
