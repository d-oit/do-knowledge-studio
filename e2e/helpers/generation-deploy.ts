import { readFile } from 'node:fs/promises';
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { join } from 'node:path';

/**
 * A controlled two-generation deployment for the PWA upgrade specs (#1493).
 *
 * Why this exists: the atomic-upgrade work in Plan 288 shipped across three PRs
 * and was verified only by unit tests over `public/sw.js` plus a text assertion
 * about its source. A unit test proves the function; it cannot prove that a real
 * browser keeps the previous generation's shell alive while a new worker waits,
 * or that a second tab survives another tab's activation. Reproducing that needs
 * two server generations the test can switch between, which is what this module
 * provides.
 *
 * What is real here, and what is simulated:
 *
 * - **Real**: `public/sw.js` is served byte-for-byte (only a generation comment
 *   is appended so the browser sees a new script), the app HTML and every
 *   `/_next/**` asset are proxied from the actual production build under test,
 *   and the browser installs, waits, activates and claims through the real
 *   service-worker lifecycle.
 * - **Simulated**: the two generations differ by one generation-scoped chunk
 *   URL instead of an entire bundle, and the precache list is the fixed shell
 *   plus that chunk rather than the full built inventory. That keeps the test
 *   fast and deterministic while still exercising generation-scoped cache
 *   naming, the rollback window, and fail-closed install — the behaviours the
 *   issue asks for. It is deliberately not a hand-written fake worker.
 *
 * The deployment serves on its own origin (an ephemeral loopback port), so its
 * CacheStorage and IndexedDB are empty at the start of each test and cannot be
 * polluted by another spec's app instance.
 */

/** Path the app registers its worker under. */
const SERVICE_WORKER_PATH = '/sw.js';

/** Path the worker fetches its precache list from. */
const PRECACHE_MANIFEST_PATH = '/precache-manifest.json';

/** Prefix of the generation-scoped chunk each generation precaches. */
const GENERATION_ASSET_PREFIX = '/__deploy/generation-';

/** Extension of the generation chunk: `.js` keeps it on the worker's static path. */
const GENERATION_ASSET_EXTENSION = '.js';

/** Prefix of the URL that is advertised but always 404s, to break an install. */
const MISSING_ASSET_PREFIX = '/__deploy/absent-';

/** Fixed shell URLs, all present in a real build's `public/`. */
const SHELL_URLS = ['/', '/favicon.svg', '/logo.svg', '/manifest.webmanifest'] as const;

/** Where the real app server listens; overridable for a non-default port. */
const UPSTREAM_ORIGIN = process.env.PWA_DEPLOY_UPSTREAM ?? 'http://localhost:3000';

/**
 * The upstream host and port, resolved once.
 *
 * Held as separate constants on purpose. The fixture forwards a request path to
 * the app under test; if it assembled a URL string from the incoming request it
 * would look — to a reader and to static analysis — like a server-side request
 * forgery sink. It is not one: the destination host and port are these
 * constants, and a root-relative path cannot change them. Expressing the request
 * as host + port + path makes that property structural instead of a comment.
 */
const UPSTREAM_URL = new URL(UPSTREAM_ORIGIN);
const UPSTREAM_HOSTNAME = UPSTREAM_URL.hostname;
const UPSTREAM_PORT =
  UPSTREAM_URL.port === ''
    ? UPSTREAM_URL.protocol === 'https:'
      ? '443'
      : '80'
    : UPSTREAM_URL.port;

/** One buffered upstream response. */
interface UpstreamResponse {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
}

/**
 * How long one proxied request may take.
 *
 * Without a bound, an app server that accepts a connection and never answers
 * would hang the spec until Playwright's own timeout, which reports the test as
 * slow rather than the fixture as broken.
 */
const UPSTREAM_TIMEOUT_MS = 10_000;

/** Gap between the two generated generation ids, in epoch milliseconds. */
const GENERATION_STEP_MS = 60 * 60 * 1000;

/** Headers Node's HTTP server owns; forwarding them corrupts the response. */
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/**
 * Also dropped from proxied responses.
 *
 * `content-length` only: the body is re-sent through Node, which frames it
 * itself. `content-encoding` is deliberately forwarded — the proxy passes bytes
 * through untouched, so a gzip response must stay labelled as gzip.
 */
const DROPPED_RESPONSE_HEADERS = new Set([...HOP_BY_HOP_HEADERS, 'content-length']);

/** Worker script response: never cached, so an update check always sees the new bytes. */
const SERVICE_WORKER_HEADERS = {
  'content-type': 'application/javascript; charset=utf-8',
  'cache-control': 'no-cache',
} as const;

/** Immutable generation chunk headers, matching how a real build asset is served. */
const GENERATION_ASSET_HEADERS = {
  'content-type': 'application/javascript; charset=utf-8',
  'cache-control': 'public, max-age=31536000, immutable',
} as const;

/** One generation the deployment can serve. */
interface GenerationState {
  /** Epoch-ms generation id the worker names its precache cache after. */
  readonly id: string;
  /** Distinct body for this generation's chunk. */
  readonly body: string;
}

/** A running simulated deployment the spec switches between generations. */
export interface GenerationDeployment {
  /** Origin the app under test is served from for this deployment. */
  readonly origin: string;
  /** Older generation id. */
  readonly generationA: string;
  /** Newer generation id. */
  readonly generationB: string;
  /** Every request path this deployment has served, in order. */
  readonly requests: readonly string[];
  /** Serves `generation` from now on: new worker bytes and a new manifest. */
  deploy: (generation: string) => void;
  /** Mints the next generation, serves it, and returns its id. */
  deployNext: () => string;
  /** Makes the next install fail by advertising a URL that 404s. */
  breakInstall: (shouldBreak: boolean) => void;
  /** Cache name the worker derives from `generation`. */
  cacheName: (generation: string) => string;
  /** Path of the chunk `generation` precaches. */
  chunkPath: (generation: string) => string;
  /** Absolute URL of the chunk `generation` precaches. */
  chunkUrl: (generation: string) => string;
  /** Stops the server; every pending keep-alive connection is dropped. */
  close: () => Promise<void>;
}

/** Cache-name prefix the worker uses for precached generations (public/sw.js). */
const STATIC_CACHE_PREFIX = 'dks-static-';

/** Builds the state for one generation. */
const createGeneration = (id: string): GenerationState => ({
  id,
  body: `self.__dksDeployGeneration = ${JSON.stringify(id)};\n`,
});

/** Path of the generation-scoped chunk, e.g. `/__deploy/generation-1700000000000.js`. */
const chunkPathFor = (generation: string): string =>
  `${GENERATION_ASSET_PREFIX}${generation}${GENERATION_ASSET_EXTENSION}`;

/**
 * Reads the generation out of a chunk URL, or null when the path is not one.
 *
 * The suffix must be a finite number: the worker's rollback window orders
 * generations numerically, so a non-numeric id would be kept forever and the
 * test would prove the wrong rule.
 */
const generationFromChunkPath = (pathname: string): string | null => {
  if (!pathname.startsWith(GENERATION_ASSET_PREFIX)) return null;
  if (!pathname.endsWith(GENERATION_ASSET_EXTENSION)) return null;
  const id = pathname.slice(
    GENERATION_ASSET_PREFIX.length,
    pathname.length - GENERATION_ASSET_EXTENSION.length,
  );
  return id.length > 0 && Number.isFinite(Number(id)) ? id : null;
};

/**
 * Copies the request headers a proxy must forward, minus the hop-by-hop set.
 *
 * Built as a `Headers` instance rather than a plain record: header names come
 * off the wire, and using one as a computed object key is the dynamic-index
 * assignment static analysis flags as an injection sink. `Headers.set` does the
 * same job with its own validation instead of a property write.
 */
const forwardableRequestHeaders = (request: IncomingMessage): Headers => {
  const forwarded = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    const lower = name.toLowerCase();
    if (lower === 'host' || HOP_BY_HOP_HEADERS.has(lower)) continue;
    // Node types each header as string | string[]; Playwright only ever sends
    // one value per name, so joining keeps a repeated header honest.
    if (typeof value === 'string') forwarded.set(name, value);
    else if (Array.isArray(value)) forwarded.set(name, value.join(', '));
  }
  return forwarded;
};

/** Writes a buffered response with the given status and headers. */
const send = (
  response: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: string,
): void => {
  response.writeHead(status, headers);
  response.end(body);
};

/**
 * Starts the simulated deployment and resolves once it is listening.
 *
 * The promise resolves with an origin the caller can `page.goto()`; each call
 * gets an ephemeral port, so parallel specs never share storage.
 */
export const startGenerationDeployment = async (): Promise<GenerationDeployment> => {
  const serviceWorkerSource = await readFile(
    join(process.cwd(), 'public', 'sw.js'),
    'utf8',
  );

  const baseGeneration = Date.now();
  const generations = new Map<string, GenerationState>([
    [String(baseGeneration), createGeneration(String(baseGeneration))],
    [
      String(baseGeneration + GENERATION_STEP_MS),
      createGeneration(String(baseGeneration + GENERATION_STEP_MS)),
    ],
  ]);

  const requests: string[] = [];
  let current = String(baseGeneration);
  let installShouldFail = false;

  /** Serves the worker script; the generation comment is what makes bytes differ. */
  const serveServiceWorker = (response: ServerResponse): void => {
    send(
      response,
      200,
      SERVICE_WORKER_HEADERS,
      `${serviceWorkerSource}\n// deploy generation: ${current}\n`,
    );
  };

  /** Serves the precache list for the current generation. */
  const serveManifest = (response: ServerResponse): void => {
    const urls: string[] = [...SHELL_URLS, chunkPathFor(current)];
    // Fail-closed install is proved by a URL the server refuses; the worker must
    // abort without activating, leaving the previous generation in control.
    if (installShouldFail) urls.push(`${MISSING_ASSET_PREFIX}${current}.js`);
    send(
      response,
      200,
      { 'content-type': 'application/json', 'cache-control': 'no-store' },
      JSON.stringify({ generation: current, urls }),
    );
  };

  /** Serves a generation chunk, or 404s for a generation this deploy never had. */
  const serveGenerationAsset = (
    response: ServerResponse,
    generation: string,
  ): void => {
    const state = generations.get(generation);
    if (state === undefined) {
      send(response, 404, { 'content-type': 'text/plain' }, 'unknown generation');
      return;
    }
    send(response, 200, GENERATION_ASSET_HEADERS, state.body);
  };

  /**
   * Performs one upstream request to the app under test.
   *
   * `hostname` and `port` are module constants; `path` is the only value taken
   * from the incoming request, and a path cannot change the destination host.
   * Only GET/HEAD reach here (the app is client-side), so there is no body to
   * forward, and the response is buffered because every asset this spec needs is
   * small.
   */
  const requestUpstream = (
    request: IncomingMessage,
    url: URL,
  ): Promise<UpstreamResponse> =>
    new Promise<UpstreamResponse>((resolve, reject) => {
      const forwardedHeaders = forwardableRequestHeaders(request);
      const upstreamRequest = httpRequest(
        {
          hostname: UPSTREAM_HOSTNAME,
          port: UPSTREAM_PORT,
          path: `${url.pathname}${url.search}`,
          method: request.method,
          // `http.request` wants a header bag, and `Headers` is not one.
          // `Object.fromEntries` builds the bag without a computed-key
          // assignment, which is the pattern static analysis flags.
          headers: Object.fromEntries(forwardedHeaders.entries()),
          timeout: UPSTREAM_TIMEOUT_MS,
        },
        (upstreamResponse) => {
          const chunks: Buffer[] = [];
          upstreamResponse.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
          });
          upstreamResponse.on('end', () => {
            resolve({
              status: upstreamResponse.statusCode ?? 502,
              headers: upstreamResponse.headers,
              body: Buffer.concat(chunks),
            });
          });
          upstreamResponse.on('error', reject);
        },
      );
      upstreamRequest.on('timeout', () => {
        upstreamRequest.destroy(new Error('upstream timeout'));
      });
      upstreamRequest.on('error', reject);
      upstreamRequest.end();
    });

  /**
   * Proxies everything else to the real app server.
   *
   * Buffered rather than streamed: every response this spec needs is small
   * (documents, chunks, fonts), and a buffer keeps the header handling above
   * honest. Only GET/HEAD reach here — the app is client-side, so a write
   * method would mean the fixture, not the app, is what is under test.
   */
  const proxyToApp = async (
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<void> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      send(response, 405, { 'content-type': 'text/plain' }, 'fixture serves GET/HEAD only');
      return;
    }
    const upstream = await requestUpstream(request, url);
    // Node's flat name/value list: the upstream's header names are not ours to
    // use as computed object keys.
    const forwardedResponseHeaders: string[] = [];
    for (const [name, value] of Object.entries(upstream.headers)) {
      if (DROPPED_RESPONSE_HEADERS.has(name.toLowerCase())) continue;
      if (typeof value === 'string') forwardedResponseHeaders.push(name, value);
      else if (Array.isArray(value)) {
        for (const entry of value) forwardedResponseHeaders.push(name, entry);
      }
    }
    response.writeHead(upstream.status, forwardedResponseHeaders);
    response.end(request.method === 'HEAD' ? '' : upstream.body);
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'deploy'}`);
    requests.push(url.pathname);

    if (url.pathname === SERVICE_WORKER_PATH) {
      serveServiceWorker(response);
      return;
    }
    if (url.pathname === PRECACHE_MANIFEST_PATH) {
      serveManifest(response);
      return;
    }
    const generation = generationFromChunkPath(url.pathname);
    if (generation !== null) {
      serveGenerationAsset(response, generation);
      return;
    }
    if (url.pathname.startsWith(MISSING_ASSET_PREFIX)) {
      send(response, 404, { 'content-type': 'text/plain' }, 'not found');
      return;
    }
    void proxyToApp(request, response, url).catch((error: unknown) => {
      // A write failure after the response started cannot be turned into a 502;
      // tearing the socket down is the only truthful signal left.
      if (response.headersSent) {
        response.destroy();
        return;
      }
      // The detail goes to the test runner's log, never into the response body:
      // an exception message is attacker-influenced text, and reflecting it into
      // an HTTP response is the sink static analysis is right to flag even in a
      // loopback fixture.
      console.error('[generation-deploy] proxy failed for', url.pathname, error);
      send(response, 502, { 'content-type': 'text/plain' }, 'fixture proxy failed');
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('generation deploy fixture failed to bind a port');
  }
  const origin = `http://127.0.0.1:${address.port}`;
  const generationA = String(baseGeneration);
  const generationB = String(baseGeneration + GENERATION_STEP_MS);

  return {
    origin,
    generationA,
    generationB,
    requests,
    deploy: (generation: string) => {
      if (!generations.has(generation)) {
        throw new Error(`deploy: unknown generation ${generation}`);
      }
      current = generation;
    },
    deployNext: () => {
      const next = String(Number(current) + GENERATION_STEP_MS);
      if (!generations.has(next)) generations.set(next, createGeneration(next));
      current = next;
      return next;
    },
    breakInstall: (shouldBreak: boolean) => {
      installShouldFail = shouldBreak;
    },
    cacheName: (generation: string) => `${STATIC_CACHE_PREFIX}${generation}`,
    chunkPath: chunkPathFor,
    chunkUrl: (generation: string) => `${origin}${chunkPathFor(generation)}`,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
};
