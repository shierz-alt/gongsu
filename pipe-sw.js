/* pipe-sw.js — 배관 Pro 전용 Service Worker
   · 자기 파일(pipe.html / pipe-manifest.json / pipe-icon-*)만 다룹니다.
   · index.html(공수 앱)·sw.js·manifest.json 은 손대지 않습니다. 요청 가로채기 없이 그대로 네트워크로 보냅니다.
   · 캐시 우선 + 백그라운드 갱신 → 선체 내부/데이터 음영에서도 즉시 실행.
*/
var CACHE = "pipe-pro-v1";
var ASSETS = [
  "./pipe.html",
  "./pipe-manifest.json",
  "./pipe-icon-192.png",
  "./pipe-icon-512.png"
];
var OWN = ["pipe.html", "pipe-manifest.json", "pipe-icon-192.png", "pipe-icon-512.png"];

self.addEventListener("install", function(e){
  e.waitUntil(
    caches.open(CACHE).then(function(c){
      return c.addAll(ASSETS).catch(function(){});
    }).then(function(){ return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.map(function(k){
        if(k.indexOf("pipe-pro-") === 0 && k !== CACHE) return caches.delete(k);
      }));
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function(e){
  var req = e.request;
  if(req.method !== "GET") return;

  var url;
  try { url = new URL(req.url); } catch(err){ return; }
  if(url.origin !== self.location.origin) return;

  var name = url.pathname.split("/").pop();
  if(OWN.indexOf(name) < 0) return;          /* 공수 앱 등 다른 파일은 그대로 통과 */

  e.respondWith((async function(){
    var cache = await caches.open(CACHE);
    var hit = await cache.match(req);
    if(!hit) hit = await cache.match(req, {ignoreSearch: true});   /* ?v= 캐시버스트 대비 */

    if(hit){
      fetch(req).then(function(res){
        if(res && res.ok) cache.put(req, res.clone());
      }).catch(function(){});
      return hit;
    }

    try {
      var res = await fetch(req);
      if(res && res.ok) cache.put(req, res.clone());
      return res;
    } catch(err){
      var fb = await cache.match("./pipe.html", {ignoreSearch: true});
      if(fb && req.mode === "navigate") return fb;
      throw err;
    }
  })());
});
