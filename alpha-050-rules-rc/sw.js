const scope=self.registration.scope;
const prefix='twotn-master-rules:'+scope+':';
const version=prefix+'210-rc1-q01-final-ui-master';
const index=new URL('index.html',scope).href;
const assets=new Set([
    'index.html','ux.css','rules.css','manifest.webmanifest','icon-192.png','icon-512.png',
    'js/register-sw.js','js/dm-screen.mjs','js/rules-search.mjs',
    'js/prices-panel.mjs','js/world-domain.mjs',
    'js/travel-panel.mjs','js/travel-data.mjs','js/travel-domain.mjs',
    'js/utility-panel.mjs','js/name-data.mjs','js/name-generator.mjs','js/trauma-calculator.mjs',
    'js/dragon-data.mjs','js/dragon-generator.mjs',
    'js/npc-panel.mjs','js/npc-domain.mjs','js/npc-backup.mjs','js/npc-store.mjs',
    'js/backup-manifest.mjs',
    'js/ritual-panel.mjs','js/ritual-domain.mjs',
].map(path=>new URL(path,scope).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
    const cache=await caches.open(version);
    try { await cache.addAll([...assets].map(url=>new Request(url,{cache:'reload'}))); }
    catch(error) { await caches.delete(version);throw error; }
    await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==version)await caches.delete(key);
    await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
    const request=event.request;
    if(request.method!=='GET')return;
    if(request.mode==='navigate'&&request.url.startsWith(scope))event.respondWith((async()=>{
        try { return await fetch(request); }
        catch { return (await caches.open(version)).match(index); }
    })());
    else if(assets.has(request.url))event.respondWith((async()=>{
        const cache=await caches.open(version);
        return (await cache.match(request))||fetch(request);
    })());
});
