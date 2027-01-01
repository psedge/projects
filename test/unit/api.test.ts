import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board, Card, Comment, Plan, Respondable, Thread } from "../../src/shared/types";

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

describe("plans", () => {
  const FEED = `<rss><channel><title>Board</title>
    <item><title>Plaster &amp;amp; oak</title><link>https://www.pinterest.com/pin/11/</link>
    <description>&lt;img src=&quot;https://i.pinimg.com/236x/aa/bb/cc/one.jpg&quot;&gt;</description></item>
    <item><title> </title><link>https://www.pinterest.com/pin/22/</link><description>no picture</description></item></channel></rss>`;
  const image = () => new Response(PNG, { headers: { "content-type": "image/png" } });
  type Changed = { board: Board; plan: Plan };

  it("keeps mock-ups apart from the mood board, and prefers mock-ups for the cover", async () => {
    const { id } = await add("Kitchen");
    const upload = async () => (await ok<{ key: string }>(call("POST", `/api/cards/${id}/media`, PNG))).key;
    const [mood, mockup] = [await upload(), await upload()];
    const put = (section: string, key: string) =>
      ok<Changed>(call("POST", `/api/cards/${id}/pictures`, { section, images: [{ key, width: 1, height: 1 }] }));
    await put("mockups", mockup);
    const both = await put("mood", mood);
    expect(both.plan).toMatchObject({ mockups: [{ key: mockup }], mood: [{ key: mood }] });
    expect(find(both.board, id).cover).toBe(mockup);

    const gone = await ok<Changed>(call("DELETE", `/api/cards/${id}/pictures/${both.plan.mockups[0]!.id}`));
    expect(find(gone.board, id).cover).toBe(mood);
    expect((await call("GET", `/${mockup}`)).status).toBe(404);
    // A later comment must not lose the cover.
    const after = await ok<{ board: Board }>(call("POST", `/api/cards/${id}/comments`, { body: "hi" }));
    expect(find(after.board, id)).toMatchObject({ cover: mood, comments: 1 });
  });

  it("keeps a to-do list, and counts it on the card", async () => {
    const { id } = await add("Shelf");
    const todos = `/api/cards/${id}/todos`;
    const first = await ok<Changed>(call("POST", todos, { id: "a", text: " Buy brackets " }));
    expect(first.plan.todos).toEqual([{ id: "a", text: "Buy brackets", done: false }]);
    await ok(call("POST", todos, { id: "b", text: "Find the studs" }));
    const ticked = await ok<Changed>(call("PATCH", `${todos}/a`, { done: true }));
    expect(find(ticked.board, id).todo).toEqual({ done: 1, total: 2 });
    expect((await ok<Changed>(call("PATCH", `${todos}/b`, { text: "Find studs" }))).plan.todos[1]).toEqual({ id: "b", text: "Find studs", done: false });
    for (const bad of [{ text: "" }, { done: "yes" }]) expect((await call("PATCH", `${todos}/a`, bad)).status).toBe(400);
    expect((await call("POST", todos, { id: "a", text: "Again" })).status).toBe(409);
    expect((await call("PATCH", `${todos}/zzz`, { done: true })).status).toBe(404);
    await ok(call("DELETE", `${todos}/a`));
    expect(find((await ok<Changed>(call("DELETE", `${todos}/b`))).board, id).todo).toBeUndefined();
  });

  it("takes named reactions and several comments, on mock-ups, mood pictures and posts", async () => {
    const { id } = await add("Hall");
    const { key } = await ok<{ key: string }>(call("POST", `/api/cards/${id}/media`, PNG));
    const { plan } = await ok<Changed>(call("POST", `/api/cards/${id}/pictures`, { section: "mood", images: [{ key, width: 1, height: 1 }] }));
    const made = await ok<Changed>(call("POST", `/api/cards/${id}/pictures`, { section: "mockups", images: [{ key, width: 1, height: 1 }] }));
    const { thread } = await ok<{ thread: Thread }>(call("POST", `/api/cards/${id}/comments`, { body: "A post", author: "Sam" }));
    for (const item of [`pictures/${plan.mood[0]!.id}`, `pictures/${made.plan.mockups[0]!.id}`, `comments/${thread.entries[0]!.id}`]) {
      const path = `/api/cards/${id}/${item}`;
      const go = async (...args: [string, string, unknown?]) => {
        const r = await ok<{ plan?: Plan; thread?: Thread }>(call(...args));
        return [...(r.plan?.mockups ?? []), ...(r.plan?.mood ?? []), ...(r.thread?.entries ?? [])].find((x) => item.endsWith(x.id)) as Respondable;
      };
      expect((await go("PATCH", path, { heart: true })).marks).toEqual({ heart: ["Someone"] });
      // Putting a name to it replaces the nameless one, and a repeat changes nothing.
      await go("PATCH", path, { heart: true, author: "Robin" });
      await go("PATCH", path, { heart: true, author: "Robin" });
      expect((await go("PATCH", path, { heart: true, star: true, author: "Sam" })).marks).toEqual({ heart: ["Robin", "Sam"], star: ["Sam"] });
      expect((await go("PATCH", path, { heart: false, author: "Robin" })).marks!.heart).toEqual(["Sam"]);

      await go("POST", `${path}/replies`, { id: "a", author: "Robin", body: "Love\nthis" });
      expect((await go("POST", `${path}/replies`, { id: "b", body: "Too dark" })).replies).toMatchObject([{ author: "Robin", body: "Love this" }, { author: "Someone", body: "Too dark" }]);
      expect((await go("DELETE", `${path}/replies/a`)).replies).toMatchObject([{ id: "b" }]);

      expect((await call("PATCH", path, { heart: 1 })).status).toBe(400);
      expect((await call("POST", `${path}/replies`, { id: "b", body: "Again" })).status).toBe(409);
      for (const bad of ["", "x".repeat(301)]) expect((await call("POST", `${path}/replies`, { body: bad })).status).toBe(400);
      expect((await call("DELETE", `${path}/replies/zzz`)).status).toBe(404);
      expect((await call("PATCH", `${path}zzz`, { star: true })).status).toBe(404);
    }
  });

  it("rewords posts and comments, and keeps everything else", async () => {
    const { id } = await add("Hall");
    const made = await ok<{ thread: Thread }>(call("POST", `/api/cards/${id}/comments`, { body: "Pain it", author: "Sam" }));
    const path = `/api/cards/${id}/comments/${made.thread.entries[0]!.id}`;
    await ok(call("PATCH", path, { heart: true, author: "Robin" }));
    await ok(call("POST", `${path}/replies`, { id: "a", author: "Robin", body: "Yes pleas" }));
    await ok(call("PATCH", `${path}/replies/a`, { body: "Yes\nplease" }));
    const { thread } = await ok<{ thread: Thread }>(call("PATCH", path, { body: " Paint it " }));
    expect(thread.entries).toMatchObject([{ body: "Paint it", author: "Sam", edited: expect.any(String), marks: { heart: ["Robin"] }, replies: [{ author: "Robin", body: "Yes please", edited: expect.any(String) }] }]);
    for (const bad of ["", 4, "x".repeat(100000)]) expect([400, 413]).toContain((await call("PATCH", path, { body: bad })).status);
    expect((await call("PATCH", `${path}/replies/a`, { body: "" })).status).toBe(400);
    expect((await call("PATCH", `${path}/replies/zzz`, { body: "Hi" })).status).toBe(404);
    expect((await call("PATCH", `${path}zzz`, { body: "Hi" })).status).toBe(404);
  });

  it("keeps reactions and notes saved before they had names", async () => {
    const { id } = await add("Lamp");
    const old = { id: "p", key: "k", width: 1, height: 1, title: "", source: "", reactions: ["star"], note: "Not sure about wood" };
    await env.BUCKET.put(`db/plans/${id}.json`, JSON.stringify({ mockups: [], mood: [old], space: null }));
    const note = { author: "Someone", body: "Not sure about wood" };
    const read = await ok<Plan>(call("GET", `/api/cards/${id}/plan`));
    expect(read.mood[0]).toMatchObject({ marks: { star: ["Someone"] }, replies: [note] });
    const path = `/api/cards/${id}/pictures/p`;
    await ok(call("PATCH", path, { star: true, author: "Robin" }));
    const { plan } = await ok<Changed>(call("POST", `${path}/replies`, { author: "Robin", body: "Me neither" }));
    expect(plan.mood[0]).toMatchObject({ marks: { star: ["Robin"] }, replies: [note, { body: "Me neither" }] });
    expect(plan.mood[0]).not.toHaveProperty("note");
  });

  it("records who moved a card", async () => {
    const { id } = await add("Shelf");
    await ok(call("POST", `/api/cards/${id}/move`, { status: "doing", author: "Robin" }));
    expect((await ok<Thread>(call("GET", `/api/cards/${id}/thread`))).entries).toMatchObject([{ from: "idea", to: "doing", author: "Robin" }]);
  });

  it("lists a Pinterest board, then copies only the chosen pin", async () => {
    const { id } = await add("Kitchen");
    const fetcher = vi.fn(async (input: string) => (input.endsWith(".rss") ? new Response(FEED) : image()));
    vi.stubGlobal("fetch", fetcher);
    const url = "https://uk.pinterest.com/someone/warm-kitchens/";
    const { choices } = await ok<{ choices: { url: string; image: string; title: string }[] }>(call("POST", `/api/cards/${id}/pins`, { url }));
    expect(fetcher.mock.calls[0]![0]).toBe("https://www.pinterest.com/someone/warm-kitchens.rss");
    expect(choices).toEqual([{ url: "https://www.pinterest.com/pin/11/", image: "https://i.pinimg.com/736x/aa/bb/cc/one.jpg", title: "Plaster & oak" }]);
    const { plan } = await ok<Changed>(call("POST", `/api/cards/${id}/pins`, choices[0]));
    expect(plan.mood).toMatchObject([{ title: "Plaster & oak", source: "https://www.pinterest.com/pin/11/", width: 1, height: 1 }]);
  });

  it("follows a pin.it short link to a board", async () => {
    const { id } = await add("Kitchen");
    vi.stubGlobal("fetch", vi.fn(async (input: string) =>
      input.startsWith("https://pin.it/") ? new Response(null, { status: 302, headers: { location: "https://www.pinterest.com/someone/hall/" } })
        : input.endsWith(".rss") ? new Response(FEED) : new Response("<html>")));
    const out = await ok<{ choices: unknown[] }>(call("POST", `/api/cards/${id}/pins`, { url: "https://pin.it/abc" }));
    expect(out.choices).toHaveLength(1);
  });

  it("explains itself when a link has no picture, and refuses local addresses", async () => {
    const { id } = await add("Kitchen");
    const fetcher = vi.fn(async () => new Response("<head><title>Words</title></head>", { headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", fetcher);
    const r = await call("POST", `/api/cards/${id}/pins`, { url: "https://words.example.com/" });
    expect(r.status).toBe(422);
    expect(await r.text()).toContain("no main picture");
    fetcher.mockClear();
    expect((await call("POST", `/api/cards/${id}/pins`, { url: "https://ok.example.com/", image: "http://192.168.1.1/x.png" })).status).toBe(422);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps a layout on a room, and lets a project go back to it", async () => {
    const { id, board } = await add("Kitchen");
    const room = find(board, id).roomId;
    const space = { width: 420, depth: 340, height: 240, blocks: [] };
    const saved = await ok<Changed>(call("PUT", `/api/rooms/${room}/space`, space));
    expect(saved.board.rooms.find((r) => r.id === room)!.space).toMatchObject({ ...space, locked: false });
    const renamed = await ok<Changed>(call("PATCH", `/api/rooms/${room}`, { name: "Galley" }));
    expect(renamed.board.rooms.find((r) => r.id === room)).toMatchObject({ name: "Galley", space });
    expect((await ok<Changed>(call("PUT", `/api/cards/${id}/space`, { ...space, width: 300 }))).plan.space).toMatchObject({ width: 300 });
    expect((await ok<Changed>(call("DELETE", `/api/cards/${id}/space`))).plan.space).toBeNull();
    expect((await call("PUT", `/api/rooms/${room}/space`, { ...space, width: 0 })).status).toBe(400);
    expect((await call("PUT", "/api/rooms/nowhere/space", space)).status).toBe(404);
  });

  it("keeps named versions of a design, and what each came from", async () => {
    const { id, board } = await add("Kitchen");
    const path = `/api/cards/${id}/versions`;
    const space = { width: 400, depth: 300, height: 240, blocks: [] };
    const first = (await ok<Changed>(call("POST", path, { id: "a", name: "First", author: "Sam", space: { ...space, version: "gone" } }))).plan;
    expect(first).toMatchObject({ space: { width: 400, version: "a" }, versions: [{ id: "a", name: "First", author: "Sam", space }] });
    expect(first.versions[0]!.from).toBeUndefined();
    await ok(call("PUT", `/api/cards/${id}/space`, { ...first.space, width: 500 }));
    const { plan } = await ok<Changed>(call("POST", path, { name: "Second", space: { ...space, width: 500, version: "a" } }));
    expect(plan.versions.map((v) => [v.name, v.from, v.space.width])).toEqual([["First", undefined, 400], ["Second", "a", 500]]);
    expect((await call("POST", path, { id: "a", name: "Again", space })).status).toBe(409);
    for (const bad of [{ name: "", space }, { name: "No room" }, { name: "x".repeat(61), space }]) expect((await call("POST", path, bad)).status).toBe(400);
    expect((await call("POST", "/api/cards/999/versions", { name: "Lost", space })).status).toBe(404);
    const room = (await ok<Changed>(call("PUT", `/api/rooms/${find(board, id).roomId}/space`, plan.space))).board.rooms.find((r) => r.id === find(board, id).roomId);
    expect(room!.space!.version).toBeUndefined();
    expect((await ok<Changed>(call("DELETE", `${path}/a`))).plan.versions).toHaveLength(1);
    expect((await call("DELETE", `${path}/a`)).status).toBe(404);
  });

  it("saves a room, rejects nonsense, and deletes the lot with the card", async () => {
    const { id } = await add("Kitchen");
    const block = { id: "a", name: "Island", paint: "putty", width: 120, depth: 80, height: 90, left: 10, back: 0, up: 0 };
    const space = { width: 400, depth: 300.04, height: 240, blocks: [block] };
    const { plan } = await ok<Changed>(call("PUT", `/api/cards/${id}/space`, space));
    // Older rooms have no finishes, and get sensible ones.
    expect(plan.space).toMatchObject({ ...space, depth: 300, floor: { finish: "oak" }, blocks: [{ ...block, shape: "box", turn: 0 }] });
    const dressed = { ...space, walls: { finish: "zellige", tint: "sage" }, blocks: [{ ...block, shape: "drawers", finish: "walnut", turn: 90, parts: 3, margin: 10, open: 40, filled: false }] };
    expect((await ok<Changed>(call("PUT", `/api/cards/${id}/space`, dressed))).plan.space).toMatchObject({ ...dressed, depth: 300 });
    for (const bad of [{ width: 0 }, { height: "tall" }, { blocks: [{ ...block, left: -1 }] }, { blocks: null }, { walls: { finish: "gold", tint: "sage" } }, { locked: "yes" }, { blocks: [{ ...block, parts: 99 }] }]) {
      expect((await call("PUT", `/api/cards/${id}/space`, { ...space, ...bad })).status).toBe(400);
    }
    await call("DELETE", `/api/cards/${id}`);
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

describe("live updates", () => {
  const connect = (headers: Record<string, string> = {}) =>
    worker.fetch(`${ORIGIN}/api/live`, { headers: { "cf-connecting-ip": "127.0.0.1", upgrade: "websocket", origin: ORIGIN, ...headers } });

  it("tells open pages which card changed, and who changed it", async () => {
    const response = await connect();
    expect(response.status).toBe(101);
    const socket = response.webSocket!;
    const heard: string[] = [];
    socket.addEventListener("message", (e) => heard.push(e.data as string));
    socket.accept();
    const { id } = await add("Lamp");
    await ok(call("PATCH", `/api/cards/${id}`, { title: "Big lamp" }, { "x-client": "page-1" }));
    await call("PATCH", `/api/cards/${id}`, { points: 4 }); // Refused, so nothing to tell.
    await call("GET", `/api/cards/${id}/plan`);
    await vi.waitFor(() => expect(heard.length).toBe(2));
    expect(heard.map((m) => JSON.parse(m))).toEqual([{ card: null, from: "" }, { card: id, from: "page-1" }]);
    socket.send("ping");
    await vi.waitFor(() => expect(heard[2]).toBe("pong"));
    socket.close();
  });

  it("refuses other websites, outside addresses and plain requests", async () => {
    expect((await connect({ origin: "https://evil.example" })).status).toBe(403);
    expect((await connect({ "cf-connecting-ip": "203.0.113.9" })).status).toBe(403);
    expect((await call("GET", "/api/live", undefined, { origin: ORIGIN })).status).toBe(426);
    expect((await call("GET", "/api/live")).status).toBe(403);
  });
});
