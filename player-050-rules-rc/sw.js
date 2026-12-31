const PREFIX='twotn-player-rules:'+self.registration.scope+':';
const CACHE=PREFIX+'210-rc1-q01-final-ui-player-assisted-backup-compact-restore';
const ASSETS=['./index.html','./campaign.mjs','./calendar.mjs','./calendar-panel.mjs','./combat-indicator.mjs','./deployment.mjs','./invite-dialog.mjs','./mail-dialog.mjs','./ritual-notices.mjs','./ritual-exchange.mjs','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
const INDEX=new URL('./index.html',self.registration.scope).href;
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);try{await cache.addAll(ASSETS.map(url=>new Request(new URL(url,self.registration.scope),{cache:'reload'})))}catch(e){await caches.delete(CACHE);throw e}})()));
// First install activates naturally. Upgrades wait for explicit user consent (or closing all old clients).
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting()});
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);await self.clients.claim()})()));
self.addEventListener('fetch',event=>{const r=event.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==self.location.origin||!u.href.startsWith(self.registration.scope))return;
 if(r.mode==='navigate'){event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match(INDEX)||fetch(r)})());return}
 if(ASSETS.some(path=>new URL(path,self.registration.scope).href===u.href)){event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match(r)||fetch(r)})());}
});
