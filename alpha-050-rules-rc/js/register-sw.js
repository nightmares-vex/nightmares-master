if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController=Boolean(navigator.serviceWorker.controller);
    if(hadController)navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});
    navigator.serviceWorker.register('./sw.js').catch(() => {
        document.documentElement.dataset.offlineReference='unavailable';
    });
}
