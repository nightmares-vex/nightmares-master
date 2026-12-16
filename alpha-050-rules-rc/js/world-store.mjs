import { PLACE_PATH, PRESSURE_PATH } from './world-domain.mjs';
import { canonical } from '../../alpha-020-b06d2-rc/js/backup.js';

export class WorldRevisionConflict extends Error {
    constructor() {
        super('Registro aggiornato da un’altra finestra. Rivedi i dati e riprova.');
    }
}

export function pressureForStorage(data) {
    const places=Object.fromEntries(Object.entries(data.places).map(([id,place])=>[id,{...place,events:{}}]));
    for(const [id,{place,...event}] of Object.entries(data.history))places[place].events[id]=event;
    return {current:data.current,places};
}

function pressureFromStorage(data) {
    if(!data)return data;
    const history={};
    const places=Object.fromEntries(Object.entries(data.places??{}).map(([place,{events,...row}])=>{
        for(const [id,event] of Object.entries(events??{})){
            if(Object.hasOwn(history,id)||['__proto__','constructor','prototype'].includes(id))throw Error('Storico non valido.');
            history[id]={...event,place};
        }
        return [place,row];
    }));
    return {current:data.current,places,history};
}

function documentState(raw, normalize, path) {
    const revision = raw?.revision ?? 0;
    if (!Number.isSafeInteger(revision) || revision < 0) throw Error('Revisione del registro non valida.');
    const data=path===PRESSURE_PATH?pressureFromStorage(raw?.data):raw?.data;
    return { revision, data: normalize(data) };
}

export function worldStore(path, normalize, cloud) {
    async function read() {
        if (!cloud.ready()) throw Error('Connessione non pronta.');
        const raw = await cloud.read(path);
        if (!cloud.ready()) throw Error('Connessione non pronta.');
        return documentState(raw,normalize,path);
    }
    return {
        read,
        watch(receive,error) {
            let generation=0;
            const stop=cloud.watch(`${path}/revision`,async()=>{
                const ticket=++generation;
                try {
                    const raw=await cloud.read(path);
                    if(ticket===generation&&cloud.ready())receive(documentState(raw,normalize,path));
                } catch { if(ticket===generation&&cloud.ready())error(); }
            },error);
            return ()=>{++generation;stop();};
        },
        async write(expected,mutate,shared) {
            if(!cloud.ready())throw Error('Connessione non pronta.');
            const current=documentState(await cloud.read(path),normalize,path);
            if(!cloud.ready())throw Error('Connessione non pronta.');
            const result=mutate(current.data);
            if(result===null)return current;
            if(current.revision!==expected)throw new WorldRevisionConflict();
            const data=normalize(result);
            const next={revision:current.revision+1,data};
            const changes={[path]:path===PRESSURE_PATH?{revision:next.revision,data:pressureForStorage(data)}:next};
            if(path===PRESSURE_PATH){
                if(shared!==undefined){
                    if(shared!==null&&!data.current)throw Error('Seleziona prima la località corrente.');
                    changes[PLACE_PATH]=shared;
                    if(shared!==null)changes[path].sharingRevision=next.revision;
                }else if(current.data.current!==data.current){
                    changes[PLACE_PATH]=null;
                }
            }
            await cloud.update(changes);
            return next;
        },
    };
}

async function hash(data) {
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(data)));
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function makeWorldBackup(data,kind,realm) {
    const body={kind,realm,version:1,data};
    return { ...body, sha256:await hash(body) };
}
export async function loadWorldBackup(file,kind,realm,normalize) {
    if (!file || file.size>2*1024*1024) throw Error('Backup assente o troppo grande.');
    const { sha256, ...body }=JSON.parse(await file.text());
    if (body.kind!==kind || body.realm!==realm || body.version!==1 || sha256!==await hash(body)) {
        throw Error('Backup non compatibile o impronta non valida.');
    }
    return normalize(body.data);
}
