// Bun-specific front server for the AOT parity experiment.
//
// RHDH's Express backend listens on BUN_BACKEND_ORIGIN. This server handles
// configured static GET endpoints directly from Bun.serve after warming
// them from the backend, and proxies everything else to the backend. The
// static response cache is only valid for endpoints whose response does not
// change; it is disabled unless BUN_STATIC_PATHS is set.

import { CommonJSModuleLoader } from "@backstage/backend-dynamic-feature-service";
import { precompiled } from "./precompiled-plugins.generated";

const backendOrigin = process.env.BUN_BACKEND_ORIGIN ?? "http://127.0.0.1:7101";
const staticPaths = new Set(
  (process.env.BUN_STATIC_PATHS ?? process.env.BUN_STATIC_HEALTH_PATHS ?? "")
    .split(",")
    .map((path) => path.trim())
    .filter(Boolean),
);
const staticTtlMs = Number(
  process.env.BUN_STATIC_TTL_MS ?? process.env.BUN_STATIC_HEALTH_TTL_MS ?? "0",
);
const staticContentType =
  process.env.BUN_STATIC_CONTENT_TYPE ?? "application/json";

type CachedResponse = {
  status: number;
  headers: [string, string][];
  body: ArrayBuffer;
  expiresAt: number;
};

const staticResponses = new Map<string, CachedResponse>();
const hopByHop = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "accept-encoding",
]);

const originalLoad = CommonJSModuleLoader.prototype.load;
CommonJSModuleLoader.prototype.load = async function (packagePath: string) {
  for (const [name, pluginModule] of precompiled) {
    if (packagePath.includes(name)) {
      return pluginModule;
    }
  }
  return originalLoad.call(this, packagePath);
};

function cacheExpiry() {
  return staticTtlMs > 0 ? Date.now() + staticTtlMs : Number.POSITIVE_INFINITY;
}

async function fetchStatic(path: string) {
  const response = await fetch(`${backendOrigin}${path}`);
  if (response.status !== 200) return undefined;
  if (
    staticContentType &&
    !(response.headers.get("content-type") ?? "").startsWith(staticContentType)
  ) {
    return undefined;
  }
  const body = await response.arrayBuffer();
  const headers: [string, string][] = [];
  const contentType = response.headers.get("content-type");
  if (contentType) headers.push(["content-type", contentType]);
  headers.push(["content-length", String(body.byteLength)]);
  return {
    status: response.status,
    headers,
    body,
    expiresAt: cacheExpiry(),
  };
}

async function warmStaticHealth() {
  const deadline = Date.now() + 120_000;
  for (const path of staticPaths) {
    while (Date.now() < deadline) {
      try {
        const cached = await fetchStatic(path);
        if (cached) {
          staticResponses.set(path, cached);
          break;
        }
      } catch {
        // The backend is still starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!staticResponses.has(path)) {
      console.error(`Bun front: could not warm static health path ${path}`);
    }
  }
}

async function refreshStatic(path: string) {
  try {
    const cached = await fetchStatic(path);
    if (cached) staticResponses.set(path, cached);
  } catch {
    // Keep serving the stale value until the next refresh.
  }
}

function reloadStaticRoutes() {
  if (staticTtlMs !== 0 || staticResponses.size === 0) return;
  const routes: Record<string, Response> = {};
  for (const [path, cached] of staticResponses) {
    routes[path] = new Response(cached.body, {
      status: cached.status,
      headers: cached.headers,
    });
  }
  server.reload({ routes, fetch: handleRequest });
}

async function proxy(request: Request, url: URL) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (!hopByHop.has(name.toLowerCase())) headers.set(name, value);
  }
  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }
  try {
    const upstream = await fetch(
      `${backendOrigin}${url.pathname}${url.search}`,
      init,
    );
    const responseHeaders = new Headers();
    for (const [name, value] of upstream.headers) {
      if (!hopByHop.has(name.toLowerCase())) {
        responseHeaders.append(name, value);
      }
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    return new Response("Bad Gateway", { status: 502 });
  }
}

async function handleRequest(request: Request) {
  const url = new URL(request.url);
  const cached = staticResponses.get(url.pathname);
  if (cached && (request.method === "GET" || request.method === "HEAD")) {
    if (Date.now() >= cached.expiresAt) {
      void refreshStatic(url.pathname);
    } else {
      return new Response(request.method === "HEAD" ? null : cached.body, {
        status: cached.status,
        headers: cached.headers,
      });
    }
  }
  return proxy(request, url);
}

const server = Bun.serve({
  port: 7100,
  hostname: "0.0.0.0",
  fetch: handleRequest,
});

void warmStaticHealth().then(reloadStaticRoutes);
await import("./backend-entry.generated");
