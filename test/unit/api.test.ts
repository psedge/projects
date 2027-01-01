import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, Card, Comment, Thread } from "../../src/shared/types";

const ORIGIN = "https://projects.test";
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

const worker = (exports as unknown as { default: Fetcher }).default;

function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return worker.fetch(`${ORIGIN}${path}`, {
    method,
    headers: { "cf-connecting-ip": "127.0.0.1", ...headers },
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  });
}
const ok = async <T>(response: Promise<Response>): Promise<T> => {
  const r = await response;
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json<T>();
};
const add = (title: string, extra = {}) =>
  ok<{ board: Board; id: string }>(call("POST", "/api/cards", { title, roomId: "kitchen", points: 3, ...extra }));
const column = (board: Board, status: string) =>
  board.cards.filter((c) => c.status === status).sort((a, b) => a.order - b.order).map((c) => c.title);
const find = (board: Board, id: string): Card => board.cards.find((c) => c.id === id)!;

beforeEach(async () => {
  const { objects } = await env.BUCKET.list();
  if (objects.length) await env.BUCKET.delete(objects.map((o) => o.key));
});
afterEach(() => vi.unstubAllGlobals());

describe("access", () => {
  it.each(["/", "/index.html", "/assets/x.js", "/api/board", "/media/1/x.png"])(
    "blocks %s from a strange address", async (path) => {
      const r = await call("GET", path, undefined, { "cf-connecting-ip": "203.0.113.9" });
      expect(r.status).toBe(403);
    });

  it("blocks writes started by another website, even from home", async () => {
    const card = { title: "x", roomId: "kitchen", points: 1 };
    expect((await call("POST", "/api/cards", card, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await call("POST", "/api/cards", card, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("POST", "/api/cards", card, { origin: ORIGIN })).status).toBe(201);
  });

  it("sends plain http to https", async () => {
    const r = await worker.fetch("http://projects.test/?card=HOME-1", { redirect: "manual" });
    expect(r.status).toBe(308);
    expect(r.headers.get("location")).toBe("https://projects.test/?card=HOME-1");
  });

  it("sets security headers", async () => {
    const r = await call("GET", "/api/board");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("board", () => {
  it("starts with rooms and no cards, and answers 304 when unchanged", async () => {
    await add("Fix tap");
    const r = await call("GET", "/api/board");
    expect((await r.json<Board>()).cards).toHaveLength(1);
    const again = await call("GET", "/api/board", undefined, { "if-none-match": r.headers.get("etag")! });
    expect(again.status).toBe(304);
  });

  it("orders cards within and across columns, and logs only column changes", async () => {
    const c = await add("C");
    await add("B");
    const a = await add("A"); // New cards go on top: A, B, C.
    let { board } = await ok<{ board: Board }>(call("POST", `/api/cards/${c.id}/move`, { status: "idea", beforeId: a.id }));
    expect(column(board, "idea")).toEqual(["C", "A", "B"]);
    ({ board } = await ok<{ board: Board }>(call("POST", `/api/cards/${a.id}/move`, { status: "doing", beforeId: null })));
    expect(column(board, "idea")).toEqual(["C", "B"]);
    expect(column(board, "doing")).toEqual(["A"]);
    expect((await ok<Thread>(call("GET", `/api/cards/${c.id}/thread`))).entries).toHaveLength(0);
    expect((await ok<Thread>(call("GET", `/api/cards/${a.id}/thread`))).entries).toMatchObject([
      { kind: "move", from: "idea", to: "doing" },
    ]);
  });

  it("clears the blocked reason once unblocked", async () => {
    const { id } = await add("Boiler", { status: "blocked" });
    let { board } = await ok<{ board: Board }>(call("PATCH", `/api/cards/${id}`, { blockedReason: "Waiting on part" }));
    expect(find(board, id).blockedReason).toBe("Waiting on part");
    ({ board } = await ok<{ board: Board }>(call("POST", `/api/cards/${id}/move`, { status: "doing" })));
    expect(find(board, id).blockedReason).toBe("");
  });

  it("keeps every card when several are added at once", async () => {
    const made = await Promise.all(["a", "b", "c", "d"].map((t) => add(t)));
    expect(new Set(made.map((m) => m.id)).size).toBe(4);
    const board = await ok<Board>(call("GET", "/api/board"));
    expect(board.cards.map((c) => c.order).sort()).toEqual([0, 1, 2, 3]);
  });

  it.each([
    [{ title: "" }], [{ title: "x".repeat(161) }], [{ points: 4 }], [{ roomId: "moon" }], [{ status: "nope" }],
  ])("rejects %j", async (bad) => {
    const r = await call("POST", "/api/cards", { title: "ok", roomId: "kitchen", points: 1, ...bad });
    expect(r.status).toBe(400);
  });

  it("will not delete a room that is in use", async () => {
    await add("Tile");
    expect((await call("DELETE", "/api/rooms/kitchen")).status).toBe(409);
    expect((await call("DELETE", "/api/rooms/garden")).status).toBe(200);
    expect((await call("POST", "/api/rooms", { name: "kitchen" })).status).toBe(409);
  });
});

describe("threads", () => {
  it("stores mock-ups, uses the newest as cover, and cleans up", async () => {
    const { id } = await add("Shelves");
    const { key } = await ok<{ key: string }>(call("POST", `/api/cards/${id}/media`, PNG));
    const posted = await ok<{ board: Board; thread: Thread }>(call("POST", `/api/cards/${id}/comments`, {
      author: "Sam", body: "Option one", images: [{ key, width: 1, height: 1 }],
    }));
    expect(find(posted.board, id)).toMatchObject({ comments: 1, cover: key });

    const served = await call("GET", `/${key}`);
    expect(served.headers.get("content-type")).toBe("image/png");
    await served.arrayBuffer();

    const comment = posted.thread.entries[0] as Comment;
    const after = await ok<{ board: Board }>(call("DELETE", `/api/cards/${id}/comments/${comment.id}`));
    expect(find(after.board, id)).toMatchObject({ comments: 0, cover: null });
    expect((await call("GET", `/${key}`)).status).toBe(404);
  });

  it("refuses files that are not images, and images from another card", async () => {
    const { id } = await add("One");
    const other = await add("Two");
    const svg = new TextEncoder().encode("<svg onload=alert(1)>");
    expect((await call("POST", `/api/cards/${id}/media`, svg)).status).toBe(415);
    const { key } = await ok<{ key: string }>(call("POST", `/api/cards/${other.id}/media`, PNG));
    const r = await call("POST", `/api/cards/${id}/comments`, { images: [{ key, width: 1, height: 1 }] });
    expect(r.status).toBe(400);
  });

  it("deleting a card deletes its thread and pictures", async () => {
    const { id } = await add("Gone");
    await call("POST", `/api/cards/${id}/media`, PNG);
    await call("POST", `/api/cards/${id}/comments`, { body: "hi" });
    expect((await call("DELETE", `/api/cards/${id}`)).status).toBe(200);
    expect((await env.BUCKET.list()).objects.map((o) => o.key)).toEqual(["db/board.json"]);
  });
});

describe("link previews", () => {
  const post = async (body: string) => {
    const { id } = await add("Tap");
    const out = await ok<{ board: Board; thread: Thread }>(call("POST", `/api/cards/${id}/comments`, { body }));
    return { id, card: find(out.board, id), links: (out.thread.entries[0] as Comment).links };
  };

  it("captures once, at posting time, and keeps its own copy of the picture", async () => {
    const fetcher = vi.fn(async (input: string) =>
      input.endsWith(".png")
        ? new Response(PNG, { headers: { "content-type": "image/png" } })
        : input.endsWith("/old")
          ? new Response(null, { status: 301, headers: { location: "/tap" } })
          : new Response(`<head><meta property="og:title" content="Brass tap"><meta property="og:image" content="/tap.png"></head>`,
              { headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", fetcher);
    const { id, card, links } = await post("This one: https://shop.example.com/old");
    expect(links).toMatchObject([{ title: "Brass tap", captured: true, url: "https://shop.example.com/old" }]);
    expect(links[0]!.image).toMatch(/^media\//);
    expect(card.cover).toBe(links[0]!.image);
    expect(fetcher).toHaveBeenCalledTimes(3);

    // The shop goes away. The snapshot does not.
    fetcher.mockRejectedValue(new Error("gone"));
    const thread = await ok<Thread>(call("GET", `/api/cards/${id}/thread`));
    expect((thread.entries[0] as Comment).links).toEqual(links);
    expect(fetcher).toHaveBeenCalledTimes(3);
    const picture = await call("GET", `/${links[0]!.image}`);
    expect(picture.status).toBe(200);
    await picture.arrayBuffer();
  });

  it("still posts when the site is down or refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 403 })));
    const { links } = await post("https://www.grumpy.example.com/x");
    expect(links).toMatchObject([{ site: "grumpy.example.com", captured: false, image: null }]);
  });

  it("does not follow a redirect into the local network", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://192.168.1.1/" } }));
    vi.stubGlobal("fetch", fetcher);
    const { links } = await post("https://sneaky.example.com/");
    expect(links[0]!.captured).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
