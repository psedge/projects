import { DurableObject } from "cloudflare:workers";
import type { LiveEvent } from "../shared/types";
import type { Env } from "./index";

/**
 * Tells every open page that something changed. It holds connections only: the
 * data stays in R2, and pages fetch what they need. It sleeps between messages,
 * with the connections kept open, so an idle board costs nothing.
 */
export class Live extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answers the pages' health checks without waking up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  announce(event: LiveEvent): void {
    const message = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(message); } catch {} // Already closing. The page will reconnect and catch up.
    }
  }

  override webSocketMessage(): void {} // Pages only listen.

  override webSocketClose(socket: WebSocket): void {
    try { socket.close(1000); } catch {}
  }
}

const everyone = (env: Env) => env.LIVE.get(env.LIVE.idFromName("board"));

export function listen(request: Request, env: Env, url: URL): Promise<Response> | Response {
  // Browsers let any website open a socket to any address, so check who is asking.
  if (request.headers.get("origin") !== url.origin) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return Response.json({ error: "Connect with a WebSocket." }, { status: 426 });
  return everyone(env).fetch(request);
}

/** Never throws: the change is already saved, and pages also check for themselves now and then. */
export async function announce(request: Request, env: Env, url: URL): Promise<void> {
  const [, , resource, id, sub] = url.pathname.split("/");
  if (sub === "media") return; // An upload shows nowhere until something uses it.
  try {
    await everyone(env).announce({ card: resource === "cards" ? (id ?? null) : null, from: request.headers.get("x-client")?.slice(0, 40) ?? "" });
  } catch (error) {
    console.warn("Could not announce a change", error);
  }
}
