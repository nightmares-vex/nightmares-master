import { searchRules } from './rules-search.mjs';
import { httpsLink, node, priceView } from './prices-panel.mjs';
import { PRIVATE_PATH } from './world-domain.mjs';

function button(label,callback) {
    const el=node('button',label);
    el.type='button';
    el.onclick=callback;
    return el;
}
function tableMarkup(table) {
    const body=node('tbody');
    const head=node('tr');
    for(const text of table.columns) {
        const heading=node('th',text);
        heading.scope='col';
        head.append(heading);
    }
    for(const row of table.rows) {
        const tr=node('tr');
        for(const value of row)tr.append(node('td',value));
        body.append(tr);
    }
    const header=node('thead');
    header.append(head);
    const markup=node('table');
    markup.append(node('caption',table.title),header,body);
    const wrap=node('div',undefined,'dm-table-wrap');
    wrap.append(markup);
    return wrap;
}

export function createDmScreen(getSession, openModule) {
    const dialog=document.getElementById('dm-dialog');
    const outlet=document.getElementById('dm-links');
    let rules=[];
    let topic;
    let request=0;
    const byId=id=>rules.find(rule=>rule.id===id);
    const history=[];
    let cursor=-1;
    let mode='quick';
    let opener;

    const search=Object.assign(node('input'),{type:'search',placeholder:'Cerca una regola…'});
    search.setAttribute('aria-label','Cerca una regola');
    const filter=node('select');
    filter.setAttribute('aria-label','Categoria delle regole');
    const results=node('nav',undefined,'dm-results');
    results.setAttribute('aria-label','Regole disponibili');
    const answer=node('article',undefined,'dm-answer');
    const back=button('← Indietro',()=>{if(cursor>0){--cursor;renderRule();}});
    const tools=node('div',undefined,'dm-tools');
    tools.append(search,filter,back);
    const columns=node('div',undefined,'dm-columns');
    columns.append(results,answer);

    const levels=node('div',undefined,'dm-levels');
    levels.setAttribute('role','group');
    levels.setAttribute('aria-label','Livello di consultazione');
    const content=node('div');
    const modes=[['quick','Riferimento rapido'],['cases','Casi particolari'],['extended','Regola estesa']];
    const modeButtons=modes.map(([key,label])=>button(label,()=>{mode=key;renderLevel();}));
    levels.append(...modeButtons);

    function selectRule(id) {
        if(history[cursor]!==id){
            history.splice(cursor+1,history.length,id);
            cursor=history.length-1;
        }
        renderRule();
    }
    function renderResults() {
        if(!getSession())return;
        const matches=searchRules(rules,search.value,filter.value);
        results.replaceChildren(...matches.map(rule=>{
            const el=button(rule.title,()=>selectRule(rule.id));
            if(history[cursor]===rule.id)el.setAttribute('aria-current','true');
            return el;
        }));
        if(!matches.length)results.append(node('p','Nessuna regola corrispondente.','muted'));
    }
    function renderLevel() {
        if(!getSession()||!topic)return;
        const rule=topic;
        modeButtons.forEach((control,index)=>control.setAttribute('aria-pressed',String(modes[index][0]===mode)));
        content.replaceChildren();
        if(mode==='quick')content.append(node('p',rule.answer,'dm-essential'));
        if(rule[mode])content.append(node('p',rule[mode]));
        if(mode==='extended') {
            for(const table of rule.tables??[])content.append(tableMarkup(table));
        }
        if(!content.childElementCount)content.append(node('p',
            mode==='cases'?'Nessun caso particolare in questa voce.':'Nessun approfondimento in questa voce.','muted'));
    }
    async function renderRule() {
        const session=getSession();
        const id=history[cursor];
        if(!session||!byId(id))return;
        const ticket=++request;
        const current=()=>ticket===request&&session===getSession()&&dialog.open;
        topic=undefined;
        back.disabled=cursor<1;
        renderResults();
        answer.replaceChildren(node('p','Caricamento regola…','muted'));
        try {
        const data=await session.read(`${PRIVATE_PATH}/compendium/topics/${id}`);
        if(!current())return;
        if(!data)throw Error('Regola non disponibile.');
        const rule={...byId(id),...data};
        topic=rule;
        answer.replaceChildren(node('h3',rule.title),levels,content);
        renderLevel();
        const [label,source]=Array.isArray(rule.source)?rule.source:[rule.source];
        const url=httpsLink(source);
        const citation=node(url?'a':'p',label,'dm-source');
        if(url)Object.assign(citation,{href:url,target:'_blank',rel:'noopener noreferrer'});
        answer.append(citation);
        const related=node('div',undefined,'world-filter');
        related.append(...(rule.related??[]).filter(byId).map(id=>button(byId(id).title,()=>selectRule(id))));
        if(related.childElementCount)answer.append(node('h4','Regole collegate'),related);
        if(rule.module==='prices') {
            const catalog=node('details');
            const target=node('div');
            catalog.append(node('summary','Catalogo prezzi SRD 3.5'),target);
            catalog.ontoggle=async()=>{
                if(!catalog.open||target.childElementCount)return;
                try {
                    const records=await session.read(`${PRIVATE_PATH}/catalog`);
                    if(current())priceView(target,{prices:Object.entries(records??{}).map(([id,row])=>({...row,id}))});
                } catch { if(current())target.textContent='Catalogo non disponibile.'; }
            };
            answer.append(catalog);
        }
        if(rule.module)answer.append(button(rule.module==='prices'?'Apri prezzi di campagna':'Apri registro Pressione',()=>{
            if(current())openModule(rule.module);
        }));
        answer.scrollTop=0;
        } catch { if(current())answer.replaceChildren(node('p','Regola non disponibile.','muted')); }
    }

    function clear() {
        request++;
        topic=undefined;
        rules=[];
        filter.replaceChildren();
        outlet.replaceChildren();
        results.replaceChildren();
        answer.replaceChildren();
        content.replaceChildren();
    }
    function close() {
        if(dialog.open)dialog.close();
        clear();
    }
    search.oninput=renderResults;
    filter.onchange=renderResults;
    document.getElementById('close-dialog').onclick=close;
    dialog.addEventListener('close',()=>{
        if(dialog.open)return;
        clear();
        opener?.focus({preventScroll:true});
        opener=undefined;
    });
    return {
        async open(trigger) {
            const session=getSession();
            if(!session||dialog.open)return;
            opener=trigger;
            const ticket=++request;
            outlet.replaceChildren(tools,columns);
            dialog.showModal();
            search.focus({preventScroll:true});
            try {
                const index=await session.read(`${PRIVATE_PATH}/compendium/index`);
                if(ticket!==request||session!==getSession()||!dialog.open)return;
                rules=Object.entries(index??{}).map(([id,row])=>({...row,id}));
                filter.replaceChildren(new Option('Tutte le categorie',''),
                    ...[...new Set(rules.map(rule=>rule.category))].map(category=>new Option(category,category)));
                search.value='';
                if(byId(history[cursor]))renderRule();
                else if(rules.length)selectRule(rules[0].id);
                else answer.textContent='Compendio non disponibile.';
            } catch { if(ticket===request&&dialog.open)answer.textContent='Compendio non disponibile.'; }
        },
        close,
        reset() {
            opener=undefined;
            search.value=filter.value='';
            history.length=0;
            cursor=-1;
            mode='quick';
            close();
        },
    };
}
