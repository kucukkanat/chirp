const cacheName='chirp-pages-5d3f75a2b700cc'
const files=["assets/coil.js","assets/fonts/body.woff2","assets/fonts/head.woff2","assets/fonts/mono.woff2","assets/hockey.png","assets/icon.png","assets/icon.svg","assets/messages.png","assets/spring.png","connect/index.html","diagnostics/index.html","diagnostics/manifest.webmanifest","diagnostics/scan.css","diagnostics/scan.js","guide.html","hockey/hockey.js","hockey/index.html","hockey/manifest.webmanifest","hockey/physics.js","host.js","index.html","lib/chirp.d.ts","lib/chirp.js","lib/worklet.js","link-meter.css","link-meter.js","llms.txt","messages/index.html","messages/manifest.webmanifest","messages/messages.css","messages/messages.js","offline.js","settings.js","site.css","site.js","spectrum/app.js","spectrum/capture.js","spectrum/index.html","spectrum/manifest.webmanifest","spectrum/probe.js","spectrum/style.css","./","hockey/","messages/","diagnostics/","spectrum/","connect/"]
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(cacheName)
 await cache.addAll(files.map(f=>new Request(new URL(f,self.location.href),{cache:'reload'})))
 await self.skipWaiting()
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 await self.clients.claim()
 const keys=await caches.keys()
 await Promise.all(keys.filter(k=>k.startsWith('chirp-pages-')&&k!==cacheName).map(k=>caches.delete(k)))
})()))
self.addEventListener('fetch',event=>{
 const req=event.request
 if(req.method!=='GET'||!req.url.startsWith(self.registration.scope))return
 event.respondWith(caches.open(cacheName).then(cache=>cache.match(req,{ignoreSearch:true})).then(res=>res||fetch(req)))
})
self.addEventListener('message',event=>{
 if(event.data==='chirp-version')event.ports[0]?.postMessage(cacheName)
})
