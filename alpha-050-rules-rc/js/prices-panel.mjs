import { priceCategories,priceKey } from './world-domain.mjs';

export function node(tag,text,cls) {
    const item=document.createElement(tag);
    if(text!==undefined)item.textContent=text;
    if(cls)item.className=cls;
    return item;
}

export function httpsLink(value) {
    try {const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;} catch {return null;}
}

export function control(label,action,disabled=false) {
    const item=node('button',label);
    item.type='button';
    item.disabled=disabled;
    item.onclick=action;
    return item;
}

export function field(label,input) {
    const view=node('label',undefined,'work-field');
    input.setAttribute('aria-label',label);
    view.append(node('span',label),input);
    return view;
}
export function input(type,value,options={}) {
    return Object.assign(node('input'),{type,value},options);
}
export function select(items,value) {
    const el=node('select');
    for (const [key,label] of items) el.append(new Option(label,key,key===value,key===value));
    return el;
}
export function actionForm(fields,verb,action,disabled) {
    const form=node('form',undefined,'world-controls');
    const button=node('button',verb);
    button.disabled=disabled;
    form.append(...fields,button);
    form.onsubmit=event=>{event.preventDefault();action();};
    return form;
}
export function panel(title,...children) {
    const section=node('section',undefined,'panel work-panel');
    section.append(node('h2',title),...children);
    return section;
}
const entries=Object.entries;
const searchWords=value=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];

export function priceSearchRank(row,query,note) {
    const words=searchWords(query);
    if(!words.length)return 0;
    const names=searchWords([row.name,row.en].join(' '));
    if(words.every(word=>names.includes(word)))return 0;
    const context=searchWords([row.category,row.detail,note].join(' '));
    return words.every(word=>names.includes(word)||context.includes(word))?1:-1;
}

function showPrice(original) {
    return original?.replace(/\b(cp|sp|gp|pp)\b/g,unit=>({cp:'mr',sp:'ma',gp:'mo',pp:'mp'})[unit])
        .replace(/\bper day\b/g,'al giorno').replace(/\bper mile\b/g,'al miglio') || 'Da stabilire';
}

export function priceView(target,{prices=[],records={},save=null,status=null,view={}}={}) {
    const search=input('search',view.query??'',{placeholder:'Cerca un oggetto o un servizio…'});
    const categories=node('div',undefined,'world-filter');
    const order=select([['name','Nome A–Z'],['price','Prezzo crescente'],['price-desc','Prezzo decrescente']],view.order??'name');
    const feedback=node('p','', 'muted');
    feedback.role='status';
    const list=node('div',undefined,'world-price-list');
    const catalog=prices.concat(entries(records).filter(([,row])=>row.homebrew)
        .map(([id,row])=>({id,name:row.label,category:row.category,detail:'Voce di campagna'})));
    let { selected='', favorites=false, limit=30 }=view;
    const expanded=view.expanded??=new Set();
    const favorite=control('Solo preferiti',()=>{favorites=!favorites;limit=30;refresh();},!save);
    const add=save&&node('details');
    if(add){
        const label=input('text','',{required:true,maxLength:100});
        const category=select(priceCategories.map(v=>[v,v]),priceCategories[0]);
        add.append(node('summary','Aggiungi voce di campagna'),actionForm(
            [field('Nome',label),field('Categoria',category)],'Crea voce',()=>save(crypto.randomUUID(),
                {homebrew:true,label:label.value,category:category.value}),false));
    }
    function refresh() {
        Object.assign(view,{selected,favorites,limit,query:search.value,order:order.value});
        favorite.setAttribute('aria-pressed',String(favorites));
        categories.replaceChildren(...['',...priceCategories].map(category=>{
            const button=control(category||'Tutte',()=>{selected=category;limit=30;refresh();});
            button.setAttribute('aria-pressed',String(selected===category));
            return button;
        }));
        const matches=catalog.filter(row=>(!selected||row.category===selected)&&(!favorites||records[row.id]?.favorite))
            .map(row=>({row,rank:priceSearchRank(row,search.value,records[row.id]?.note)})).filter(result=>result.rank>=0);
        const effective=row=>records[row.id]?.price || row.original || '';
        matches.sort(({row:a,rank:first},{row:b,rank:second})=>{
            if(first!==second)return first-second;
            const name=a.name.localeCompare(b.name,'it');
            if(order.value==='name')return name;
            const x=priceKey(effective(a)),y=priceKey(effective(b));
            if(x===null||y===null)return (x===null)-(y===null)||name;
            return (order.value==='price' ? x-y : y-x)||name;
        });
        feedback.textContent=matches.length+' risultati';
        list.replaceChildren(...matches.slice(0,limit).map(({row})=>{
            const override=records[row.id]??{};
            const details=node('details',undefined,'world-price-detail');
            details.open=expanded.has(row.id);
            details.ontoggle=()=>{if(details.open)expanded.add(row.id);else expanded.delete(row.id);};
            const heading=node('summary');
            const titles=node('span');
            titles.append(node('strong',row.name),node('small',row.category));
            heading.append(titles,node('strong',showPrice(effective(row)),'world-price'));
            details.append(heading);
            if(row.en&&row.en!==row.name)details.append(node('p',row.en,'muted'));
            if(row.detail)details.append(node('p',row.detail));
            const source=httpsLink(row.source);
            if(source){
                const link=node('a','Fonte SRD 3.5');
                link.href=source;link.target='_blank';link.rel='noopener noreferrer';
                details.append(node('p','Prezzo originale · '+row.original),link);
            }
            if(save){
                const price=input('text',override.price??'',{maxLength:65});
                const note=input('text',override.note??'',{maxLength:500});
                const available=select(['Da verificare','Disponibile','Non disponibile'].map(v=>[v,v]),override.status||'Da verificare');
                const fields=[field('Prezzo di campagna',price),field('Disponibilità',available),field('Note Master',note)];
                const title = override.homebrew?input('text',override.label,{required:true,maxLength:100}):null;
                const category = override.homebrew?select(priceCategories.map(v=>[v,v]),override.category):null;
                if(title)fields.unshift(field('Nome della voce',title),field('Categoria',category));
                details.append(actionForm(fields,'Salva voce',()=>save(row.id,{...override,price:price.value,note:note.value,
                    status:available.value,...(title&&{label:title.value,category:category.value})}),false));
            }
            const card=node('div',undefined,'world-price-card');
            card.append(details);
            if(save){
                const star=control(override.favorite?'★':'☆',()=>save(row.id,{...override,favorite:!override.favorite}));
                star.setAttribute('aria-label',(override.favorite?'Rimuovi preferito · ':'Aggiungi preferito · ')+row.name);
                star.setAttribute('aria-pressed',String(!!override.favorite));
                card.append(star);
            }
            return card;
        }));
        if(matches.length>limit)list.append(control('Mostra altri risultati',()=>{limit+=30;refresh();}));
    }
    search.oninput=()=>{limit=30;refresh();};
    order.onchange=refresh;
    categories.classList.add('world-price-categories');
    categories.setAttribute('role','group');
    categories.setAttribute('aria-label','Categorie dei prezzi');
    const toolbar=node('div',undefined,'world-price-tools');
    toolbar.append(feedback,field('Ordina per',order));
    target.replaceChildren(panel('Prezzi e Servizi',field('Ricerca',search),categories,...(save?[favorite]:[]),toolbar,
        ...(status?[status]:[]),...(add?[add]:[]),list,
        node('p','mo monete d’oro · ma monete d’argento · mr monete di rame · mp monete di platino','muted')));
    refresh();
}
