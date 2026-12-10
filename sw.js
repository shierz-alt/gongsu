/* ══════════════════════════════════════════════════════════════
   조선소 공수 앱 서비스워커
   - 앱 셸(index.html · pipe.html · 아이콘) 프리캐시 → 배 안(오프라인)에서도 실행
   - 내비게이션/HTML: Cache-first (Stale-While-Revalidate)
     · 저장된 셸이 있으면 0ms 로 즉시 표시, 최신본은 백그라운드에서 받아 캐시 갱신
     · 저장본이 없으면(첫 방문) 네트워크에서 받아 캐시
     · 앱이 새 빌드를 감지해 ?v= 로 강제 새로고침할 때만 Network-first(3초 타임아웃)
   - 정적 자산: Stale-While-Revalidate
   - 외부 API/분석(Tallywire·ntfy·날씨) 요청은 손대지 않음 (오프라인 시 조용히 실패)
   ══════════════════════════════════════════════════════════════ */

var CACHE_NAME = "gongsu-shell-v13";
var CACHE_PREFIX = "gongsu-shell-";
var NETWORK_TIMEOUT = 3000;

/* 앱 셸 문서: 경로는 sw.js 위치 기준 상대 경로
   (GitHub Pages 에서는 /gongsu/sw.js 이므로 "./index.html" → /gongsu/index.html) */
var SHELL_PAGES = [
  { path: "./index.html", key: "./index.html", alts: ["./"] },
  { path: "./pipe.html", key: "./pipe.html", alts: [] }
];

/* 프리캐시 자산 (실패해도 install 은 계속) */
var PRECACHE = [
  "./index.html",
  "./pipe.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];

/* Stale-While-Revalidate 대상 정적 자산 (경로는 origin 기준으로 비교) */
var STATIC_URLS = ["./manifest.json", "./icon-192.png", "./icon-512.png"];

function sameOrigin(path) {
  return new URL(path, self.location.href);
}

function isStaticPath(pathname) {
  for (var i = 0; i < STATIC_URLS.length; i++) {
    if (sameOrigin(STATIC_URLS[i]).pathname === pathname) return true;
  }
  return false;
}

function matchesPath(candidate, pathname) {
  return !!candidate && sameOrigin(candidate).pathname === pathname;
}

/* pathname → 셸 페이지 (대표 경로 + 대체 경로 모두 비교: /gongsu/ , /gongsu/index.html) */
function shellFor(pathname) {
  for (var i = 0; i < SHELL_PAGES.length; i++) {
    var page = SHELL_PAGES[i];
    if (matchesPath(page.path, pathname)) return page;
    var alts = page.alts || [];
    for (var j = 0; j < alts.length; j++) {
      if (matchesPath(alts[j], pathname)) return page;
    }
  }
  return null;
}

/* 새 캐시에 없으면 구버전 캐시에서 복사 — 오프라인 중 업데이트해도 앱 셸이 사라지지 않게 */
function copyFromOldCaches(cache, absUrl) {
  return caches.keys().then(function (keys) {
    var chain = Promise.resolve(false);
    keys.forEach(function (key) {
      if (key.indexOf(CACHE_PREFIX) !== 0 || key === CACHE_NAME) return;
      chain = chain.then(function (done) {
        if (done) return done;
        return caches.open(key).then(function (oldCache) {
          return oldCache.match(absUrl, { ignoreSearch: true });
        }).then(function (hit) {
          if (!hit) return false;
          return cache.put(absUrl, hit).then(function () { return true; }).catch(function () { return false; });
        }).catch(function () { return false; });
      });
    });
    return chain;
  }).catch(function () { return false; });
}

/* ── install : 앱 셸 프리캐시 ───────────────────────────────── */
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      var jobs = PRECACHE.map(function (url) {
        var abs = new URL(url, self.location.href).href;
        return fetch(new Request(abs, { cache: "reload" }))
          .then(function (res) {
            if (!res || !res.ok) return false;
            return cache.put(abs, res).then(function () { return true; }).catch(function () { return false; });
          })
          .catch(function () { return false; })
          .then(function (stored) {
            if (stored) return true;
            return copyFromOldCaches(cache, abs); // 개별 실패는 구버전 캐시로 대체
          });
      });
      return Promise.all(jobs);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

/* ── activate : 구버전 캐시 정리 + 즉시 제어 ───────────────── */
self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return Promise.resolve(false);
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

/* ── 전략들 ─────────────────────────────────────────────────── */

/* 앱 셸 문서 : Cache-first + 백그라운드 갱신 (Stale-While-Revalidate)
   → 전파가 약해도 저장된 화면이 즉시 뜨고, 최신본은 뒤에서 받아 다음 실행에 반영 */
function cacheFirstShell(event, request, shell) {
  var cacheKey = new URL(shell.key, self.location.href).href;

  var networkPromise = fetch(request).then(function (res) {
    if (res && res.ok && (res.type === "basic" || res.type === "default")) {
      return caches.open(CACHE_NAME).then(function (cache) {
        return cache.put(cacheKey, res.clone()).catch(function () {});
      }).catch(function () {}).then(function () { return res; });
    }
    return res;
  }).catch(function () {
    return null;
  });

  // iOS/Safari 가 백그라운드 갱신을 중단하지 않도록 수명 연장
  event.waitUntil(networkPromise);

  return readShellCache(request, shell).then(function (cached) {
    if (cached) return cached;
    // 첫 방문(캐시 없음) : 네트워크 응답을 기다렸다가 그대로 사용
    return networkPromise.then(function (res) {
      return res || offlinePage();
    });
  });
}

/* 새 빌드 강제 새로고침(?v=) : Network-first (타임아웃 시 캐시) */
function networkFirst(event, request, shell) {
  var cacheKey = new URL(shell.key, self.location.href).href;

  // ?v= 강제 새로고침은 브라우저 HTTP 캐시까지 건너뛰고 진짜 최신 HTML을 받아온다
  var networkPromise = fetch(request, { cache: "reload" }).then(function (res) {
    if (res && res.ok && (res.type === "basic" || res.type === "default")) {
      return caches.open(CACHE_NAME).then(function (cache) {
        return cache.put(cacheKey, res.clone()).catch(function () {});
      }).catch(function () {}).then(function () { return res; });
    }
    return res;
  }).catch(function () {
    return null;
  });

  event.waitUntil(networkPromise);

  var timeoutPromise = new Promise(function (resolve) {
    setTimeout(function () { resolve("timeout"); }, NETWORK_TIMEOUT);
  });

  var raced = Promise.race([
    networkPromise.then(function (res) { return res ? "network" : "failed"; }),
    timeoutPromise
  ]);

  return raced.then(function (winner) {
    if (winner === "network") return networkPromise;
    // 타임아웃/실패 : 캐시 우선, 캐시가 없으면 늦게라도 온 응답 사용
    return readShellCache(request, shell).then(function (cached) {
      if (cached) return cached;
      return networkPromise.then(function (res) {
        return res || offlinePage();
      });
    });
  });
}

function readShellCache(request, shell) {
  var key = new URL(shell.key, self.location.href).href;
  return caches.open(CACHE_NAME).then(function (cache) {
    return cache.match(key, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      var alts = (shell.alts || []).map(function (alt) { return new URL(alt, self.location.href).href; });
      var chain = Promise.resolve(null);
      alts.forEach(function (alt) {
        chain = chain.then(function (found) {
          if (found) return found;
          return cache.match(alt, { ignoreSearch: true });
        });
      });
      return chain.then(function (found) {
        if (found) return found;
        return cache.match(request, { ignoreSearch: true });
      });
    });
  });
}

/* 정적 자산 : Stale-While-Revalidate */
function staleWhileRevalidate(request) {
  return caches.open(CACHE_NAME).then(function (cache) {
    return cache.match(request, { ignoreSearch: true }).then(function (cached) {
      var networkPromise = fetch(request).then(function (res) {
        if (res && res.ok) {
          cache.put(request, res.clone()).catch(function () {});
        }
        return res;
      }).catch(function () {
        return null;
      });
      if (cached) {
        networkPromise.catch(function () {});
        return cached;
      }
      return networkPromise.then(function (res) {
        return res || Response.error();
      });
    });
  });
}

/* 완전 오프라인 + 캐시 없음 → 안내 페이지 */
function offlinePage() {
  var html = "<!DOCTYPE html><html lang='ko'><head><meta charset='utf-8'>" +
    "<meta name='viewport' content='width=device-width, initial-scale=1, viewport-fit=cover'>" +
    "<title>오프라인</title></head>" +
    "<body style='margin:0;background:#0b1120;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,\"Apple SD Gothic Neo\",sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px;'>" +
    "<div><div style='font-size:40px;'>📴</div>" +
    "<h1 style='font-size:17px;margin:12px 0 8px;'>오프라인 상태예요</h1>" +
    "<p style='font-size:13px;color:#94a3b8;line-height:1.6;margin:0 0 18px;'>한 번이라도 앱을 열어두면 여기서 바로 켜져요.<br>전파가 잡히면 다시 시도해 주세요.</p>" +
    "<button onclick='location.reload()' style='background:#38bdf8;color:#0b1120;border:0;border-radius:12px;padding:12px 22px;font-size:14px;font-weight:800;'>다시 시도</button></div></body></html>";
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" }
  });
}

/* ── fetch ─────────────────────────────────────────────────── */
self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }

  // 외부 API·분석 요청은 그대로 네트워크로 (캐시 개입 없음)
  if (url.origin !== self.location.origin) return;

  // 앱이 새 버전을 확인할 때 쓰는 요청(?check=)은 SW 캐시를 거치지 않고 그대로 네트워크로
  if (url.searchParams && url.searchParams.has("check")) return;

  var shell = shellFor(url.pathname);

  // 앱 셸 문서 (내비게이션 포함)
  if (shell) {
    // 새 빌드 감지 후 강제 새로고침(?v=)만 네트워크 우선, 그 외에는 즉시 캐시
    if (url.searchParams && url.searchParams.has("v")) {
      event.respondWith(networkFirst(event, request, shell));
    } else {
      event.respondWith(cacheFirstShell(event, request, shell));
    }
    return;
  }

  // 다른 페이지(예: 파이프 도우미 단독 실행 흐름)는 SW 가 개입하지 않음
  if (request.mode === "navigate") return;

  // 정적 아이콘·매니페스트만 캐시
  if (isStaticPath(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
