/* pipe-sw.js — 배관 Pro 전용 Service Worker
   · 자기 파일(pipe.html / pipe-manifest.json / pipe-icon-*)만 다룹니다.
   · index.html(공수 앱)·sw.js·manifest.json 은 손대지 않습니다. 요청 가로채기 없이 그대로 네트워크로 보냅니다.
   · 캐시 우선 + 백그라운드 갱신 → 선체 내부/데이터 음영에서도 즉시 실행.
*/
var CACHE = "pipe-pro-v2";
var ASSETS = [
  "./pipe.html",
  "./pipe-manifest.json",
  "./pipe-icon-192.png",
  "./pipe-icon-512.png"
];
var OWN = ["pipe.html", "pipe-manifest.json", "pipe-icon-192.png", "pipe-icon-512.png"];

/* 한 파일이 실패해도 나머지는 반드시 저장 (개별 처리) */
self.addEventListener("install", function(e){
  e.waitUntil((async function(){
    var c = await caches.open(CACHE);
    await Promise.all(ASSETS.map(function(u){
      return c.add(new Request(u, {cache: "reload"})).catch(function(){});
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", function(e){
  e.waitUntil((async function(){
    var keys = await caches.keys();
    await Promise.all(keys.map(function(k){
      if(k.indexOf("pipe-pro-") === 0 && k !== CACHE) return caches.delete(k);
    }));
    await self.clients.claim();
  })());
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
