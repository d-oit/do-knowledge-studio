/**
 * Precache caches are named per build generation (#1457, Plan 288 increment 1):
 * `dks-static-<generation>`, where the generation is read from the precache
 * manifest (build epoch ms written by scripts/generate-precache-manifest.mjs).
 * Generation-scoped names are what make a rollback window possible: the previous
 * build's cache survives the activate cleanup, so a bad deploy can be rolled
 * back without re-downloading the shell.
 */
const STATIC_CACHE_PREFIX = "dks-static-";

/**
 * How many generation-suffixed precache caches the activate cleanup keeps, newest
 * first. The active generation plus its predecessors within this window survive;
 * older generations are deleted.
 */
const ROLLBACK_GENERATIONS = 2;

/**
 * Prefix of every cache this app owns. Activate only deletes caches under this
 * prefix; anything else in CacheStorage belongs to another tenant of the origin
 * and is left untouched. Mirrors `APP_CACHE_PREFIX` in src/lib/studio/pwa-cache.ts.
 */
const APP_CACHE_PREFIX = "dks-";

/**
 * Model weights and tokenizer files, cached apart from the app shell.
 *
 * The semantic runtime pulls ~25 MB from a CDN on first use. Keeping it in its
 * own cache means clearing the shell (a new build) does not force a re-download,
 * and clearing the model does not evict the app.
 */
const MODEL_CACHE = "dks-model-v1";

/**
 * Total bytes the model cache may hold before the oldest entries are dropped.
 *
 * The model is ~25 MB; the budget leaves room for a second model plus chunked
 * variants without letting a misconfigured host fill the origin's storage
 * quota. Mirrors `MODEL_CACHE_MAX_BYTES` in src/lib/studio/pwa-cache.ts.
 */
const MODEL_CACHE_MAX_BYTES = 120 * 1024 * 1024;

/**
 * Extensions served cache-first.
 *
 * Must cover every extension `scripts/generate-precache-manifest.mjs` can put in
 * the manifest (`MEDIA_EXTENSIONS` + the code extensions): a URL that is
 * precached but not matched here falls through to the network and is missing
 * offline — the exact failure the manifest exists to prevent (`.avif` was
 * precached-but-unserved until this list gained it).
 */
const STATIC_EXTENSIONS = [
  ".js",
  ".mjs",
  ".css",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".gif",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".json",
  ".webmanifest",
  ".txt",
];

// Fallback shell, used only if the generated manifest cannot be fetched.
// The manifest is derived from the selected local or adapter static inventory,
// with fixed shell URLs added by scripts/generate-precache-manifest.mjs.
const PRECACHE_MANIFEST_URL = "/precache-manifest.json";
const FALLBACK_PRECACHE_URLS = [
  "/",
  "/favicon.svg",
  "/logo.svg",
  "/manifest.webmanifest",
];

/**
 * Fetches the generated precache manifest, falling back on any failure.
 *
 * Returns the URL list together with the build generation the worker names its
 * precache cache after. The fixed shell list is used ONLY when the manifest is
 * truly unavailable — fetch failed, non-OK, or no URLs — which are exactly the
 * conditions PR 1 fell back on. A manifest that HAS a valid URL list but no
 * generation (the committed precache-manifest.json written before generations
 * existed) still supplies its URLs: discarding them would change install
 * behavior, so it is named with a default "legacy" generation instead. Real
 * builds stamp an epoch-ms generation via scripts/generate-precache-manifest.mjs.
 */
async function resolvePrecacheManifest() {
  try {
    const response = await fetch(PRECACHE_MANIFEST_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`manifest ${response.status}`);
    const manifest = await response.json();
    if (!Array.isArray(manifest.urls) || manifest.urls.length === 0) {
      throw new Error("manifest has no urls");
    }
    const generation =
      typeof manifest.generation === "string" && manifest.generation.length > 0
        ? manifest.generation
        : "legacy";
    return { urls: manifest.urls, generation };
  } catch (error) {
    // A partial shell still beats none: the runtime cache-first strategy
    // backfills chunks as the user browses.
    console.warn(
      "[sw] precache manifest unavailable, using fallback list:",
      error instanceof Error ? error.message : error
    );
    return { urls: FALLBACK_PRECACHE_URLS, generation: "fallback" };
  }
}

/** Names the precache cache that holds one build generation's shell. */
function generationCacheName(generation) {
  return STATIC_CACHE_PREFIX + generation;
}

/**
 * Name of the precache cache that runtime writes go to. `null` until resolved.
 *
 * Module-level rather than install-scoped because the fetch handler runs in a
 * different event and the worker can be restarted between install and a fetch.
 */
let activeStaticCacheName = null;

/**
 * Resolves the active precache cache name, memoised after the first resolution.
 *
 * Install sets this directly; the fetch handler cannot rely on install having
 * run in the same worker process (the worker can be restarted), so on first use
 * it re-fetches the manifest and derives the name from its generation.
 */
async function getStaticCacheName() {
  if (activeStaticCacheName !== null) return activeStaticCacheName;
  const manifest = await resolvePrecacheManifest();
  activeStaticCacheName = generationCacheName(manifest.generation);
  return activeStaticCacheName;
}

function isStaticAsset(url) {
  return STATIC_EXTENSIONS.some((ext) => url.pathname.endsWith(ext));
}

/**
 * Hosts that serve the embedding model to transformers.js.
 *
 * Mirrors `MODEL_ASSET_HOSTS` in src/lib/studio/pwa-cache.ts, which the unit
 * tests exercise; this file is plain JS served from public/ and cannot import
 * it. Keep the two lists identical.
 */
const MODEL_HOSTS = new Set([
  "huggingface.co",
  "www.huggingface.co",
  "cdn-lfs.huggingface.co",
  "cdn-lfs.hf.co",
]);

/**
 * Model assets are recognised by host, not extension. Matching on `.json`
 * (a static extension) would route the tokenizer into the shell cache, and
 * `.onnx` is not in that list at all — so the download only survives a reload
 * if it is handled before the static-asset branch.
 */
function isModelAsset(url) {
  return MODEL_HOSTS.has(url.hostname);
}

function isNavigationRequest(request) {
  return (
    request.mode === "navigate" ||
    (request.method === "GET" &&
      request.headers.get("accept")?.includes("text/html"))
  );
}

function isSafeMethod(method) {
  const m = method.toUpperCase();
  return m === "GET" || m === "HEAD";
}

function isUncacheableRequest(request) {
  if (!isSafeMethod(request.method)) return true;
  if (request.headers.get("authorization") || request.headers.get("cookie")) {
    return true;
  }
  const cacheControl = request.headers.get("cache-control") || "";
  const pragma = request.headers.get("pragma") || "";
  if (
    cacheControl.includes("no-store") ||
    cacheControl.includes("no-cache") ||
    pragma.includes("no-cache")
  ) {
    return true;
  }
  return false;
}

function isUncacheableResponse(response) {
  if (!response.ok) return true;
  const cacheControl = response.headers.get("cache-control") || "";
  if (cacheControl.includes("private") || cacheControl.includes("no-store")) {
    return true;
  }
  return false;
}

// ── Install: pre-cache static app shell ──
//
// Fail-closed (#1457, Plan 288): every precache URL must cache successfully
// AND be readable back from the cache before the worker can activate. A
// partial shell never activates — the previous worker stays active with its
// previous cache. This is the atomicity guarantee: a failed upgrade is
// invisible to the user, not a broken offline experience.
//
// User-controlled activation (#1457, Plan 288 increment 2): a successful
// install does NOT call skipWaiting() — the new worker stays "waiting" until
// the page posts { type: "SKIP_WAITING" } (message handler below), so the user
// chooses when an update takes over. The waiting worker's generation cache is
// already fully cached AND read-back verified, so triggering it never activates
// a partial shell.

self.addEventListener("install", (event) => {
  event.waitUntil(
    resolvePrecacheManifest()
      .then(async (manifest) => {
        const cacheName = generationCacheName(manifest.generation);
        const cache = await caches.open(cacheName);
        const failures = [];

        // Cache every URL, collecting failures instead of swallowing them.
        await Promise.all(
          manifest.urls.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch((error) => {
              failures.push({
                url,
                reason: error instanceof Error ? error.message : String(error),
              });
            })
          )
        );

        // Fail closed: any missing URL aborts the install. The old worker
        // stays active — the new worker never activates.
        if (failures.length > 0) {
          const summary = failures.map((f) => `${f.url} (${f.reason})`).join("; ");
          throw new Error(
            `Precache incomplete: ${failures.length}/${manifest.urls.length} failed: ${summary}`
          );
        }

        // Read-back verification: prove every URL is readable from the cache.
        // cache.add() resolving means the response was stored, but a quota
        // eviction or corrupted entry could still leave the shell incomplete.
        for (const url of manifest.urls) {
          const cached = await cache.match(url);
          if (!cached) {
            throw new Error(`Precache verification failed: ${url} not readable after write`);
          }
        }

        // Publish the cache name only now that the shell is fully verified, so
        // a failed install never points runtime writes at a partial cache.
        activeStaticCacheName = cacheName;
      })
      .catch((error) => {
        // Install aborted — the previous worker remains active and its cache
        // remains untouched by this failure. skipWaiting() is never called on
        // this path; activation is user-triggered via the message handler below.
        console.error(
          "[sw] install aborted (previous worker stays active):",
          error instanceof Error ? error.message : error
        );
        throw error;
      })
  );
});

// ── Message: user-triggered activation ──
//
// Increment 2 (#1457, Plan 288): install no longer auto-activates (above). The
// page posts { type: "SKIP_WAITING" } to the waiting worker when the user
// chooses to apply an update; only then does the new worker activate and take
// over the clients. Any other message is ignored. Because the worker only
// reaches the "waiting" state after a fail-closed, read-back-verified install,
// a triggered activation can never promote a partial shell.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// ── Activate: generation-aware rollback cleanup ──
//
// Safe because install is fail-closed (#1457, Plan 288): this handler only runs
// after the new generation's cache is fully cached AND read-back verified. A
// partial shell never reaches this point — the old worker stays active.
//
// Generation-based naming (#1457, Plan 288 increment 1) turns cleanup into a
// rollback window: of the generation-suffixed precache caches, only the
// ROLLBACK_GENERATIONS newest (highest generation) are kept, so the previous
// build's shell survives this activate and a bad deploy can be rolled back
// without a re-download. Caches whose suffix is NOT a finite number — the
// "fallback" cache and legacy fixed names like "dks-static-v6" — are always
// kept: deleting a cache the naming scheme does not understand is how offline
// shells get destroyed by accident. Every other cache under the app's "dks-"
// prefix that is not kept is deleted. Caches outside that prefix are left
// untouched — a tightening over the old delete-everything cleanup, which could
// evict caches this app does not own.

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        const keep = new Set([MODEL_CACHE]);
        const generations = [];

        for (const name of cacheNames) {
          if (!name.startsWith(STATIC_CACHE_PREFIX)) continue;
          const suffix = name.slice(STATIC_CACHE_PREFIX.length);
          const generation = Number(suffix);
          if (suffix.trim() !== "" && Number.isFinite(generation)) {
            generations.push({ name, generation });
          } else {
            // Non-numeric suffix ("fallback", legacy "v6"): never auto-delete.
            keep.add(name);
          }
        }

        // Newest generations first; only the rollback window survives.
        generations.sort((a, b) => b.generation - a.generation);
        for (const entry of generations.slice(0, ROLLBACK_GENERATIONS)) {
          keep.add(entry.name);
        }

        return Promise.all(
          cacheNames
            .filter((name) => name.startsWith(APP_CACHE_PREFIX) && !keep.has(name))
            .map((name) => caches.delete(name))
        );
      })
      .then(() => self.clients.claim())
  );
});

// ── Strategies ──

/**
 * Stores a response without letting the write decide the outcome.
 *
 * `cache.put` rejects for responses the Cache API refuses to store — a
 * redirected response, a `Vary: *` header, a full quota. When the write shared a
 * try block with the fetch, that rejection was caught and reported as a 503:
 * transformers.js surfaced "Service unavailable", the embedding model never
 * loaded, and every render of the semantic path fell back to BM25 — while the
 * bytes had actually arrived. A cache is an optimisation. A failed write is
 * logged, and the response is returned either way.
 */
async function cacheWrite(cache, request, response) {
  try {
    await cache.put(request, response.clone());
  } catch (error) {
    console.warn("[sw] cache write failed", request.url, error);
  }
}

/**
 * Drops the oldest model entries until the cache fits its budget.
 *
 * `cache.keys()` returns insertion order, so the first entries are the least
 * recently added. Bytes are read from `content-length`; an entry that does not
 * report one counts as zero, which can only make eviction more conservative.
 */
async function evictModelCacheOverBudget(cache) {
  // Every Cache API call here can reject (quota, invalidated cache, private
  // mode). This runs inside `respondWith`, so an unhandled rejection would
  // break the response the model loading depends on — the same defect as a
  // failed write masking a good fetch, one layer up. Eviction is maintenance:
  // log it and let the caller proceed.
  try {
    let total = 0;
    const entries = [];
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      const bytes = Number(response?.headers.get("content-length") ?? 0) || 0;
      entries.push({ request, bytes });
      total += bytes;
    }
    for (const entry of entries) {
      if (total <= MODEL_CACHE_MAX_BYTES) break;
      await cache.delete(entry.request);
      total -= entry.bytes;
    }
  } catch (error) {
    console.warn("[sw] model cache eviction failed", error);
  }
}

/**
 * Opens a named cache, or returns null when the Cache API is unavailable.
 *
 * `caches.open` rejects when storage is blocked or the origin is out of quota.
 * Returning null lets every caller fall through to the network instead of
 * rejecting a response it already had.
 */
async function openCache(name) {
  try {
    return await caches.open(name);
  } catch (error) {
    console.warn("[sw] cache unavailable", name, error);
    return null;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request).catch(() => undefined);
  if (cached) return cached;

  let response;
  try {
    response = await fetch(request);
  } catch {
    return new Response("Offline — resource not cached", {
      status: 503,
      statusText: "Service Unavailable",
    });
  }
  if (
    response.ok &&
    !isUncacheableRequest(request) &&
    !isUncacheableResponse(response)
  ) {
    const cache = await openCache(await getStaticCacheName());
    if (cache !== null) await cacheWrite(cache, request, response);
  }
  return response;
}

/**
 * Cache-first for model weights: the bytes are immutable per revision, so a
 * network round trip would only cost latency. A failed fetch returns 503 and
 * (deliberately) caches nothing, so the next attempt retries instead of
 * pinning an error response for the life of the cache.
 */
async function modelFirst(request) {
  const cache = await openCache(MODEL_CACHE);
  const cached = cache ? await cache.match(request).catch(() => undefined) : undefined;
  if (cached) return cached;

  let response;
  try {
    response = await fetch(request);
  } catch {
    // A real network failure, not a cache write failure: the distinction is the
    // whole point of separating them.
    return new Response("Offline — model not cached", {
      status: 503,
      statusText: "Service Unavailable",
    });
  }
  if (cache !== null && !isUncacheableResponse(response)) {
    await cacheWrite(cache, request, response);
    await evictModelCacheOverBudget(cache);
  }
  return response;
}

async function navigationFallback(request) {
  let response;
  try {
    response = await fetch(request);
  } catch {
    const cached = await caches.match("/").catch(() => undefined);
    return cached || new Response("Offline — page not available", {
      status: 503,
      statusText: "Service Unavailable",
    });
  }
  if (
    response.ok &&
    !isUncacheableRequest(request) &&
    !isUncacheableResponse(response)
  ) {
    const cache = await openCache(await getStaticCacheName());
    if (cache !== null) await cacheWrite(cache, request, response);
  }
  return response;
}

// ── Fetch handler ──

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-HTTP(S) and chrome-extension requests
  if (!url.protocol.startsWith("http")) return;

  // Pass non-GET/HEAD or uncacheable requests straight to network without SW strategy caching
  if (isUncacheableRequest(request)) {
    event.respondWith(fetch(request));
    return;
  }

  // Embedding model assets: cache-first, so a warm cache needs no CDN.
  if (isModelAsset(url)) {
    event.respondWith(modelFirst(request));
    return;
  }

  // Page navigations: network-first with / fallback
  if (isNavigationRequest(request)) {
    event.respondWith(navigationFallback(request));
    return;
  }

  // Static assets: cache-first
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Default: network-first pass-through (no caching)
  event.respondWith(fetch(request));
});
