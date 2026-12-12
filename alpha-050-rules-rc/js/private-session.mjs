export function watchPrivateSession({sdk, db, user, databaseURL, onSession, fetcher=fetch}) {
    let active;
    let pending;
    let stopped=false;
    const accessPath=`masterAccess/v1/${user.uid}`;

    function clear() {
        pending?.abort();
        pending=undefined;
        if(!active)return;
        active=undefined;
        onSession(null);
    }

    async function request(controller,path,method='GET',data) {
        const signal=controller.signal;
        if(signal.aborted)throw Error('Sessione non disponibile.');
        const token=await user.getIdToken();
        if(signal.aborted)throw Error('Sessione non disponibile.');
        const resource=path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
        const url=new URL(databaseURL);
        url.pathname=`/${resource}.json`;
        url.searchParams.set('auth',token);
        let response;
        try {
            response=await fetcher(url,{method,signal,cache:'no-store',credentials:'omit',redirect:'error',
                referrerPolicy:'no-referrer',...(data&&{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
        } catch {
            if(pending===controller)clear();
            throw Error('Connessione non disponibile.');
        }
        if(response.status===401||response.status===403){
            // RTDB also rejects revision conflicts with permission_denied. Recheck access separately.
            if(method==='GET'&&pending===controller)clear();
            throw Error(method==='GET'?'Accesso non disponibile.':'Salvataggio rifiutato. Aggiorna il registro.');
        }
        if(!response.ok||signal.aborted)throw Error('Archivio non disponibile.');
        const result=await response.json();
        if(signal.aborted)throw Error('Sessione non disponibile.');
        return result;
    }

    async function activate(snapshot) {
        clear();
        if(stopped||snapshot.val()!==true)return;
        const controller=new AbortController();
        pending=controller;
        try {
            const allowed=await request(controller,accessPath);
            if(pending!==controller||allowed!==true)return;
            const session={
                ready:()=>active===session&&!controller.signal.aborted,
                read:path=>request(controller,path),
                update:changes=>request(controller,'','PATCH',changes),
                watch(path,changed,error) {
                    return sdk.onValue(sdk.ref(db,path),()=>{if(session.ready())changed();},()=>{
                        if(session.ready()){clear();error?.();}
                    });
                },
            };
            active=session;
            onSession(session);
        } catch { if(pending===controller)clear(); }
    }
    const stop=sdk.onValue(sdk.ref(db,accessPath),activate,clear);
    return ()=>{stopped=true;stop();clear();};
}
