import { handleApi } from "./api";
import { deniedPage, isAllowed } from "./firewall";
import { announce, listen, type Live } from "./live";
import { serveMedia } from "./media";
import { HttpError } from "./store";

export { Live } from "./live";

export interface Env {
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  LIVE: DurableObjectNamespace<Live>;
  /** Comma-separated addresses or CIDR ranges. Empty means nobody gets in. */
  ALLOWED_IPS: string;
  /** Tests only: lets link previews reach a local fixture server. */
  PREVIEW_ALLOW_PRIVATE?: string;
}

const HEADERS = {
  "content-security-policy":
    // Pinterest's image host is there so a board's pins can be shown before you choose any.
    "default-src 'self'; img-src 'self' blob: data: https://i.pinimg.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};

/**
 * The IP check trusts anything sent from home, which includes requests that
 * some other website makes from a browser at home. Only our own page may write.
 */
function isCrossSite(request: Request, url: URL): boolean {
  if (request.method === "GET" || request.method === "HEAD") return false;
  const site = request.headers.get("sec-fetch-site");
  if (site) return site !== "same-origin";
  const origin = request.headers.get("origin");
  return origin !== null && origin !== url.origin;
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  // wrangler dev serves plain http on localhost; everywhere else must be encrypted.
  if (url.protocol === "http:" && url.hostname !== "localhost") {
    url.protocol = "https:";
    return Response.redirect(url.href, 308);
  }
  const ip = request.headers.get("cf-connecting-ip");
  const isApi = url.pathname.startsWith("/api/");

  if (!isAllowed(ip, env.ALLOWED_IPS)) {
    return isApi
      ? Response.json({ error: "This address is not on the allow list." }, { status: 403 })
      : deniedPage(ip);
  }
  if (isCrossSite(request, url)) {
    return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  }

  if (isApi) {
    try {
      if (url.pathname === "/api/live") return await listen(request, env, url);
      const response = await handleApi(request, env, url);
      if (request.method !== "GET" && response.ok) ctx.waitUntil(announce(request, env, url));
      return response;
    } catch (error) {
      if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
      console.error(error);
      return Response.json({ error: "Something went wrong on the server." }, { status: 500 });
    }
  }
  if (url.pathname.startsWith("/media/")) return serveMedia(env.BUCKET, url.pathname.slice(1));
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env, ctx) {
    const response = await route(request, env, ctx);
    if (response.webSocket) return response;
    const out = new Response(response.body, response);
    for (const [name, value] of Object.entries(HEADERS)) out.headers.set(name, value);
    if (!out.headers.has("cache-control")) out.headers.set("cache-control", "no-cache");
    return out;
  },
} satisfies ExportedHandler<Env>;
