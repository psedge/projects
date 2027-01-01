import {
  BLOCK_DEFAULTS, findUrls, FINISHES, LIMITS, NOBODY, PAINTS, POINTS, REACTIONS, SHAPES, SPACE_DEFAULTS, STAGES, STATUSES, TINTS,
  type Board, type Card, type Comment, type Image, type Paint, type Picture, type Plan, type Reply, type Respondable, type Section, type Space, type Status, type Surface, type Thread, type Version,
} from "../shared/types";
import type { Env } from "./index";
import { readLimited, storeImage } from "./media";
import { capturePreview, pullPicture } from "./preview";
import {
  boardEtag, changeBoard, changePlan, changeThread, deleteCardFiles, HttpError, mediaPrefix, readBoard, readPlan, readThread,
} from "./store";

type Input = Record<string, unknown>;

const json = (data: unknown, init?: ResponseInit) => Response.json(data, init);

function text(value: unknown, name: string, max: number, required = false): string {
  if (value !== undefined && typeof value !== "string") throw new HttpError(400, `${name} must be text.`);
  const out = (value ?? "").trim();
  if (required && !out) throw new HttpError(400, `${name} is required.`);
  if (out.length > max) throw new HttpError(400, `${name} is too long (${max} characters at most).`);
  return out;
}

function oneOf<T>(value: unknown, options: readonly T[], name: string): T {
  if (!options.includes(value as T)) throw new HttpError(400, `${name} is not valid.`);
  return value as T;
}

const roomIn = (board: Board, id: unknown) => {
  if (!board.rooms.some((r) => r.id === id)) throw new HttpError(400, "That room does not exist.");
  return id as string;
};

const cardIn = (board: Board, id: string): Card => {
  const card = board.cards.find((c) => c.id === id);
  if (!card) throw new HttpError(404, "That project no longer exists.");
  return card;
};

async function body(request: Request): Promise<Input> {
  const bytes = await readLimited(request.body, 64 * 1024);
  if (!bytes) throw new HttpError(413, "That is too much text.");
  try {
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Input;
  } catch {}
  throw new HttpError(400, "Expected a JSON object.");
}

/** Puts a card before another (or last) in a column, then renumbers that column. */
export function placeCard(board: Board, card: Card, status: Status, beforeId: string | null): void {
  const column = board.cards
    .filter((c) => c.status === status && c.id !== card.id)
    .sort((a, b) => a.order - b.order);
  const at = beforeId ? column.findIndex((c) => c.id === beforeId) : -1;
  column.splice(at < 0 ? column.length : at, 0, card);
  if (card.status !== status) card.statusAt = new Date().toISOString();
  card.status = status;
  column.forEach((c, i) => { c.order = i; });
}

function summarise(card: Card, thread: Thread, plan: Plan): void {
  const comments = thread.entries.filter((e) => e.kind === "comment");
  const newest = comments.toReversed();
  card.comments = comments.length;
  const total = plan.todos.length;
  if (total) card.todo = { done: plan.todos.filter((t) => t.done).length, total };
  else delete card.todo;
  card.cover =
    plan.mockups.at(-1)?.key ??
    newest.flatMap((c) => c.images)[0]?.key ??
    newest.flatMap((c) => c.links).find((l) => l.image)?.image ??
    plan.mood.at(-1)?.key ??
    null;
}

/** Count and cover are recomputed rather than adjusted, so a repeat is harmless. */
async function syncCard(bucket: R2Bucket, id: string): Promise<Board> {
  const [thread, plan] = await Promise.all([readThread(bucket, id), readPlan(bucket, id)]);
  const { doc } = await changeBoard(bucket, (b) => summarise(cardIn(b, id), thread, plan));
  return doc;
}

const length = (value: unknown, name: string, least: number): number => {
  if (typeof value !== "number" || !(value >= least && value <= LIMITS.centimetres)) {
    throw new HttpError(400, `${name} must be between ${least} and ${LIMITS.centimetres} cm.`);
  }
  return Math.round(value * 10) / 10;
};

function parseSpace(input: Input): Space {
  if (!Array.isArray(input.blocks) || input.blocks.length > LIMITS.blocks) {
    throw new HttpError(400, `A room can hold up to ${LIMITS.blocks} things.`);
  }
  const surface = (value: unknown, usual: Surface, name: string): Surface => {
    if (value === undefined) return usual;
    const { finish, tint } = (value ?? {}) as Input;
    return { finish: oneOf(finish, FINISHES, name), tint: oneOf(tint, TINTS, name) };
  };
  const usual = BLOCK_DEFAULTS;
  return {
    walls: surface(input.walls, SPACE_DEFAULTS.walls, "Walls"),
    floor: surface(input.floor, SPACE_DEFAULTS.floor, "Floor"),
    width: length(input.width, "Width", 1),
    depth: length(input.depth, "Depth", 1),
    height: length(input.height, "Height", 1),
    locked: oneOf(input.locked ?? false, [true, false], "Lock"),
    version: text(input.version, "Version", 40) || undefined,
    blocks: input.blocks.map((b: Input) => ({
      id: text(b?.id, "Id", 40, true),
      name: text(b.name, "Name", LIMITS.room),
      shape: oneOf(b.shape ?? usual.shape, SHAPES, "Shape"),
      finish: oneOf(b.finish ?? usual.finish, FINISHES, "Finish"),
      paint: oneOf(b.paint, TINTS, "Colour"),
      turn: oneOf(b.turn ?? usual.turn, [0, 90, 180, 270], "Turn"),
      parts: oneOf(b.parts ?? usual.parts, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], "Count"),
      margin: length(b.margin ?? usual.margin, "Margin", 0),
      open: length(b.open ?? usual.open, "Opening", 0),
      filled: oneOf(b.filled ?? usual.filled, [true, false], "Books"),
      stage: oneOf(b.stage ?? usual.stage, STAGES, "Position"),
      flip: oneOf(b.flip ?? usual.flip, [true, false], "Hinges"),
      width: length(b.width, "Width", 1),
      depth: length(b.depth, "Depth", 1),
      height: length(b.height, "Height", 1),
      left: length(b.left, "Distance from the left", 0),
      back: length(b.back, "Distance from the back", 0),
      up: length(b.up, "Height off the floor", 0),
    })),
  };
}

function parseImages(value: unknown, cardId: string): Image[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > LIMITS.imagesPerComment) {
    throw new HttpError(400, `A comment can hold up to ${LIMITS.imagesPerComment} images.`);
  }
  return value.map((item: Input) => {
    const { key, width, height } = item ?? {};
    const size = (n: unknown) => (typeof n === "number" && n > 0 && n < 20000 ? Math.round(n) : 0);
    if (typeof key !== "string" || !key.startsWith(mediaPrefix(cardId)) || !size(width) || !size(height)) {
      throw new HttpError(400, "That image is not valid.");
    }
    return { key, width: size(width), height: size(height) };
  });
}

function addPictures(plan: Plan, section: Section, added: Picture[]): void {
  if (!added.length) throw new HttpError(400, "Add at least one picture.");
  if (plan[section].length + added.length > LIMITS.pictures) {
    throw new HttpError(409, `That would be over ${LIMITS.pictures} pictures. Remove a few first.`);
  }
  plan[section].push(...added);
}

const authorOf = (input: Input) => text(input.author, "Name", LIMITS.author) || NOBODY;

/** Changes the reactions or comments on a mock-up, a mood board picture or a thread post. */
async function respond(bucket: R2Bucket, id: string, kind: string, itemId: string, change: (item: Respondable) => void): Promise<Response> {
  const { board } = await readBoard(bucket);
  cardIn(board, id);
  if (kind === "pictures") {
    const { doc: plan } = await changePlan(bucket, id, (p) => {
      const picture = [...p.mockups, ...p.mood].find((x) => x.id === itemId);
      if (!picture) throw new HttpError(404, "That picture is no longer there.");
      change(picture);
    });
    return json({ board, plan });
  }
  const { doc: thread } = await changeThread(bucket, id, (t) => {
    const post = t.entries.find((e): e is Comment => e.kind === "comment" && e.id === itemId);
    if (!post) throw new HttpError(404, "That post is no longer in the thread.");
    change(post);
  });
  return json({ board, thread });
}

/** Changes the words of a post. Links it still has keep the preview taken when they were posted. */
async function reword(env: Env, url: URL, id: string, commentId: string, message: string): Promise<Response> {
  const bucket = env.BUCKET;
  cardIn((await readBoard(bucket)).board, id);
  const postIn = (t: Thread): Comment => {
    const post = t.entries.find((e): e is Comment => e.kind === "comment" && e.id === commentId);
    if (!post) throw new HttpError(404, "That post is no longer in the thread.");
    if (!message && !post.images.length) throw new HttpError(400, "Write something, or delete the post.");
    return post;
  };
  const before = postIn(await readThread(bucket, id));
  const wanted = findUrls(message).slice(0, LIMITS.linksPerComment);
  const config = { allowPrivate: env.PREVIEW_ALLOW_PRIVATE === "1", ownHost: url.host };
  const fresh = await Promise.all(wanted.filter((l) => !before.links.some((k) => k.url === l)).map((l) => capturePreview(bucket, id, l, config)));
  const { doc: thread, result: dropped } = await changeThread(bucket, id, (t) => {
    const post = postIn(t);
    const known = [...post.links, ...fresh];
    const links = wanted.flatMap((l) => known.find((k) => k.url === l) ?? []);
    if (post.body !== message) Object.assign(post, { body: message, links, edited: new Date().toISOString() });
    return known.filter((k) => !post.links.includes(k)).flatMap((k) => k.image ?? []);
  });
  const board = await syncCard(bucket, id);
  if (dropped.length) await bucket.delete(dropped);
  return json({ board, thread });
}

export async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const bucket = env.BUCKET;
  const [, , resource, id, sub, subId, leaf, leafId] = url.pathname.split("/");
  const route = `${request.method} ${resource}${id ? "/:id" : ""}${sub ? `/${sub}` : ""}${subId ? "/:sub" : ""}${leaf ? `/${leaf}` : ""}${leafId ? "/:leaf" : ""}`;

  switch (route) {
    case "GET board": {
      const known = request.headers.get("if-none-match")?.replace(/^W\/|"/g, "");
      if (known && known === (await boardEtag(bucket))) return new Response(null, { status: 304 });
      const { board, etag } = await readBoard(bucket);
      return json(board, { headers: { etag: `"${etag}"` } });
    }

    case "POST cards": {
      const input = await body(request);
      const { doc, result } = await changeBoard(bucket, (board) => {
        const now = new Date().toISOString();
        const card: Card = {
          id: String(board.nextId++),
          title: text(input.title, "Title", LIMITS.title, true),
          description: text(input.description, "Description", LIMITS.description),
          roomId: roomIn(board, input.roomId),
          points: oneOf(input.points, POINTS, "Effort"),
          status: oneOf(input.status ?? "idea", STATUSES, "Status"),
          order: 0, blockedReason: "", createdAt: now, statusAt: now, comments: 0, cover: null,
        };
        // New cards go on top, next to the form that made them.
        const first = board.cards.find((c) => c.status === card.status && c.order === 0);
        board.cards.push(card);
        placeCard(board, card, card.status, first?.id ?? null);
        return card.id;
      });
      return json({ board: doc, id: result }, { status: 201 });
    }

    case "PATCH cards/:id": {
      const input = await body(request);
      const { doc } = await changeBoard(bucket, (board) => {
        const card = cardIn(board, id!);
        if ("title" in input) card.title = text(input.title, "Title", LIMITS.title, true);
        if ("description" in input) card.description = text(input.description, "Description", LIMITS.description);
        if ("blockedReason" in input) card.blockedReason = text(input.blockedReason, "Reason", LIMITS.reason);
        if ("roomId" in input) card.roomId = roomIn(board, input.roomId);
        if ("points" in input) card.points = oneOf(input.points, POINTS, "Effort");
      });
      return json({ board: doc });
    }

    case "POST cards/:id/move": {
      const input = await body(request);
      const to = oneOf(input.status, STATUSES, "Status");
      authorOf(input); // Refuse a bad name before anything moves.
      const beforeId = typeof input.beforeId === "string" ? input.beforeId : null;
      const { doc, result: from } = await changeBoard(bucket, (board) => {
        const card = cardIn(board, id!);
        const previous = card.status;
        placeCard(board, card, to, beforeId);
        if (to !== "blocked") card.blockedReason = "";
        return previous;
      });
      if (from !== to) {
        await changeThread(bucket, id!, (t) => {
          t.entries.push({ kind: "move", id: crypto.randomUUID(), at: new Date().toISOString(), from, to, author: authorOf(input) });
        });
      }
      return json({ board: doc });
    }

    case "DELETE cards/:id": {
      const { doc } = await changeBoard(bucket, (board) => {
        cardIn(board, id!);
        board.cards = board.cards.filter((c) => c.id !== id);
      });
      await deleteCardFiles(bucket, id!);
      return json({ board: doc });
    }

    case "GET cards/:id/thread": {
      return json(await readThread(bucket, id!));
    }

    case "POST cards/:id/media": {
      cardIn((await readBoard(bucket)).board, id!);
      const bytes = await readLimited(request.body, LIMITS.imageBytes);
      if (!bytes) throw new HttpError(413, "That image is over 8 MB.");
      const key = await storeImage(bucket, id!, bytes);
      if (!key) throw new HttpError(415, "Use a JPEG, PNG, GIF, WebP or AVIF image.");
      return json({ key }, { status: 201 });
    }

    case "POST cards/:id/comments": {
      const input = await body(request);
      cardIn((await readBoard(bucket)).board, id!);
      const message = text(input.body, "Comment", LIMITS.body);
      const images = parseImages(input.images, id!);
      if (!message && !images.length) throw new HttpError(400, "Write something or add an image.");
      const author = authorOf(input);
      const config = { allowPrivate: env.PREVIEW_ALLOW_PRIVATE === "1", ownHost: url.host };
      const links = await Promise.all(
        findUrls(message).slice(0, LIMITS.linksPerComment).map((l) => capturePreview(bucket, id!, l, config)),
      );
      const comment: Comment = {
        kind: "comment", id: crypto.randomUUID(), at: new Date().toISOString(), author, body: message, images, links,
      };
      const { doc: thread } = await changeThread(bucket, id!, (t) => { t.entries.push(comment); });
      return json({ board: await syncCard(bucket, id!), thread }, { status: 201 });
    }

    case "DELETE cards/:id/comments/:sub": {
      const { doc: thread, result: removed } = await changeThread(bucket, id!, (t) => {
        const found = t.entries.find((e): e is Comment => e.kind === "comment" && e.id === subId);
        if (!found) throw new HttpError(404, "That comment no longer exists.");
        t.entries = t.entries.filter((e) => e !== found);
        return found;
      });
      const board = await syncCard(bucket, id!);
      const keys = [...removed.images.map((i) => i.key), ...removed.links.flatMap((l) => l.image ?? [])];
      if (keys.length) await bucket.delete(keys);
      return json({ board, thread });
    }

    case "GET cards/:id/plan": {
      return json(await readPlan(bucket, id!));
    }

    case "POST cards/:id/pictures": {
      const input = await body(request);
      const section = oneOf<Section>(input.section, ["mockups", "mood"], "Section");
      cardIn((await readBoard(bucket)).board, id!);
      const added = parseImages(input.images, id!).map((i): Picture => ({ ...i, id: crypto.randomUUID(), title: "", source: "" }));
      const { doc: plan } = await changePlan(bucket, id!, (p) => addPictures(p, section, added));
      return json({ board: await syncCard(bucket, id!), plan }, { status: 201 });
    }

    case "POST cards/:id/pins": {
      const input = await body(request);
      const link = text(input.url, "Link", 2000, true);
      if (findUrls(link)[0] !== link) throw new HttpError(400, "Paste a full link, starting with https://");
      const image = text(input.image, "Picture", 2000);
      if (image && !/^https?:\/\//.test(image)) throw new HttpError(400, "Picture is not valid.");
      cardIn((await readBoard(bucket)).board, id!);
      const config = { allowPrivate: env.PREVIEW_ALLOW_PRIVATE === "1", ownHost: url.host };
      const known = image ? { image, title: text(input.title, "Title", 200) } : null;
      const pulled = await pullPicture(bucket, id!, link, known, config);
      if ("problem" in pulled) throw new HttpError(422, pulled.problem);
      if ("choices" in pulled) return json({ choices: pulled.choices });
      const { doc: plan } = await changePlan(bucket, id!, (p) => addPictures(p, "mood", [pulled.picture]));
      return json({ board: await syncCard(bucket, id!), plan }, { status: 201 });
    }

    case "DELETE cards/:id/pictures/:sub": {
      const { doc: plan, result: key } = await changePlan(bucket, id!, (p) => {
        const found = [...p.mockups, ...p.mood].find((x) => x.id === subId);
        if (!found) throw new HttpError(404, "That picture is already gone.");
        p.mockups = p.mockups.filter((x) => x !== found);
        p.mood = p.mood.filter((x) => x !== found);
        return found.key;
      });
      const board = await syncCard(bucket, id!);
      await bucket.delete(key);
      return json({ board, plan });
    }

    case "PATCH cards/:id/pictures/:sub":
    case "PATCH cards/:id/comments/:sub": {
      const input = await body(request);
      if (sub === "comments" && "body" in input) return reword(env, url, id!, subId!, text(input.body, "Comment", LIMITS.body));
      const name = authorOf(input);
      return respond(bucket, id!, sub!, subId!, (item) => {
        // Each reaction is switched on its own, so two people reacting at once both count.
        for (const r of REACTIONS) {
          if (!(r in input)) continue;
          const on = oneOf(input[r], [true, false], "Reaction");
          // A reaction left without a name is taken over by the next person to add theirs.
          const names = (item.marks?.[r] ?? []).filter((n) => n !== name && !(on && n === NOBODY));
          item.marks = { ...item.marks, [r]: on ? [...names, name] : names };
        }
      });
    }

    case "POST cards/:id/pictures/:sub/replies":
    case "POST cards/:id/comments/:sub/replies": {
      const input = await body(request);
      const reply: Reply = {
        id: text(input.id, "Id", 40) || crypto.randomUUID(), at: new Date().toISOString(), author: authorOf(input),
        body: text(input.body, "Comment", LIMITS.reply, true).replace(/\s+/g, " "),
      };
      return respond(bucket, id!, sub!, subId!, (item) => {
        const replies = item.replies ?? [];
        if (replies.some((r) => r.id === reply.id)) throw new HttpError(409, "That comment is already there.");
        if (replies.length >= LIMITS.replies) throw new HttpError(409, `That already has ${LIMITS.replies} comments.`);
        item.replies = [...replies, reply];
      });
    }

    case "PATCH cards/:id/pictures/:sub/replies/:leaf":
    case "PATCH cards/:id/comments/:sub/replies/:leaf": {
      const input = await body(request);
      const message = text(input.body, "Comment", LIMITS.reply, true).replace(/\s+/g, " ");
      return respond(bucket, id!, sub!, subId!, (item) => {
        const reply = item.replies?.find((r) => r.id === leafId);
        if (!reply) throw new HttpError(404, "That comment is already gone.");
        if (reply.body !== message) Object.assign(reply, { body: message, edited: new Date().toISOString() });
      });
    }

    case "DELETE cards/:id/pictures/:sub/replies/:leaf":
    case "DELETE cards/:id/comments/:sub/replies/:leaf": {
      return respond(bucket, id!, sub!, subId!, (item) => {
        if (!item.replies?.some((r) => r.id === leafId)) throw new HttpError(404, "That comment is already gone.");
        item.replies = item.replies.filter((r) => r.id !== leafId);
      });
    }

    case "POST cards/:id/todos": {
      const input = await body(request);
      cardIn((await readBoard(bucket)).board, id!);
      // The page picks the id, so a new item can be ticked before the save returns.
      const todo = { id: text(input.id, "Id", 40) || crypto.randomUUID(), text: text(input.text, "To-do", LIMITS.todo, true), done: false };
      const { doc: plan } = await changePlan(bucket, id!, (p) => {
        if (p.todos.some((t) => t.id === todo.id)) throw new HttpError(409, "That to-do is already there.");
        if (p.todos.length >= LIMITS.todos) throw new HttpError(409, `A list can hold up to ${LIMITS.todos} to-dos.`);
        p.todos.push(todo);
      });
      return json({ board: await syncCard(bucket, id!), plan }, { status: 201 });
    }

    case "PATCH cards/:id/todos/:sub": {
      const input = await body(request);
      const { doc: plan } = await changePlan(bucket, id!, (p) => {
        const todo = p.todos.find((t) => t.id === subId);
        if (!todo) throw new HttpError(404, "That to-do is no longer on the list.");
        if ("text" in input) todo.text = text(input.text, "To-do", LIMITS.todo, true);
        if ("done" in input) todo.done = oneOf(input.done, [true, false], "Done");
      });
      return json({ board: "done" in input ? await syncCard(bucket, id!) : (await readBoard(bucket)).board, plan });
    }

    case "DELETE cards/:id/todos/:sub": {
      const { doc: plan } = await changePlan(bucket, id!, (p) => {
        if (!p.todos.some((t) => t.id === subId)) throw new HttpError(404, "That to-do is already gone.");
        p.todos = p.todos.filter((t) => t.id !== subId);
      });
      return json({ board: await syncCard(bucket, id!), plan });
    }

    case "PUT cards/:id/space": {
      const space = parseSpace(await body(request));
      const { board } = await readBoard(bucket);
      cardIn(board, id!);
      const { doc: plan } = await changePlan(bucket, id!, (p) => { p.space = space; });
      return json({ board, plan });
    }

    case "POST cards/:id/versions": {
      const input = await body(request);
      const { version: from, ...space } = parseSpace((input.space ?? {}) as Input);
      const version: Version = {
        id: text(input.id, "Id", 40) || crypto.randomUUID(), name: text(input.name, "Name", LIMITS.versionName, true),
        at: new Date().toISOString(), author: authorOf(input), space,
      };
      const { board } = await readBoard(bucket);
      cardIn(board, id!);
      const { doc: plan } = await changePlan(bucket, id!, (p) => {
        if (p.versions.some((v) => v.id === version.id)) throw new HttpError(409, "That version is already there.");
        if (p.versions.length >= LIMITS.versions) throw new HttpError(409, `A project can keep up to ${LIMITS.versions} versions. Delete one first.`);
        p.versions.push(p.versions.some((v) => v.id === from) ? { ...version, from } : version);
        p.space = { ...space, version: version.id };
      });
      return json({ board, plan }, { status: 201 });
    }

    case "DELETE cards/:id/versions/:sub": {
      const { board } = await readBoard(bucket);
      cardIn(board, id!);
      const { doc: plan } = await changePlan(bucket, id!, (p) => {
        if (!p.versions.some((v) => v.id === subId)) throw new HttpError(404, "That version is already gone.");
        p.versions = p.versions.filter((v) => v.id !== subId);
      });
      return json({ board, plan });
    }

    case "DELETE cards/:id/space": {
      const { board } = await readBoard(bucket);
      cardIn(board, id!);
      const { doc: plan } = await changePlan(bucket, id!, (p) => { p.space = null; });
      return json({ board, plan });
    }

    case "PUT rooms/:id/space": {
      const space = parseSpace(await body(request));
      const { doc } = await changeBoard(bucket, (board) => {
        const room = board.rooms.find((r) => r.id === id);
        if (!room) throw new HttpError(404, "That room no longer exists.");
        room.space = { ...space, version: undefined }; // Versions belong to a project.
      });
      return json({ board: doc });
    }

    case "POST rooms": {
      const input = await body(request);
      const { doc, result } = await changeBoard(bucket, (board) => {
        const name = text(input.name, "Room name", LIMITS.room, true);
        if (board.rooms.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
          throw new HttpError(409, "There is already a room with that name.");
        }
        const used = new Set<Paint>(board.rooms.map((r) => r.paint));
        const paint = input.paint === undefined
          ? (PAINTS.find((p) => !used.has(p)) ?? PAINTS[board.rooms.length % PAINTS.length]!)
          : oneOf(input.paint, PAINTS, "Paint");
        const room = { id: crypto.randomUUID().slice(0, 8), name, paint };
        board.rooms.push(room);
        return room.id;
      });
      return json({ board: doc, id: result }, { status: 201 });
    }

    case "PATCH rooms/:id": {
      const input = await body(request);
      const { doc } = await changeBoard(bucket, (board) => {
        const room = board.rooms.find((r) => r.id === id);
        if (!room) throw new HttpError(404, "That room no longer exists.");
        if ("name" in input) room.name = text(input.name, "Room name", LIMITS.room, true);
        if ("paint" in input) room.paint = oneOf(input.paint, PAINTS, "Paint");
      });
      return json({ board: doc });
    }

    case "DELETE rooms/:id": {
      const { doc } = await changeBoard(bucket, (board) => {
        if (board.cards.some((c) => c.roomId === id)) {
          throw new HttpError(409, "Move this room's projects somewhere else first.");
        }
        if (board.rooms.length === 1) throw new HttpError(409, "Keep at least one room.");
        board.rooms = board.rooms.filter((r) => r.id !== id);
      });
      return json({ board: doc });
    }
  }
  throw new HttpError(404, "Not found.");
}
