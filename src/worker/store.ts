import { upgradePlan, type Board, type Plan, type Thread } from "../shared/types";

/**
 * R2 as a small document database.
 *
 *   db/board.json          rooms and cards
 *   db/threads/<id>.json   one thread per card
 *   db/plans/<id>.json     mock-ups, mood board, measurements, their versions and to-dos
 *   media/<card>/<file>    mock-ups and captured preview images
 *
 * R2 is strongly consistent, and conditional writes give compare-and-swap, so
 * two people editing at once retry instead of overwriting each other.
 */

const BOARD = "db/board.json";
const planKey = (id: string) => `db/plans/${id}.json`;
const threadKey = (id: string) => `db/threads/${id}.json`;
export const mediaPrefix = (id: string) => `media/${id}/`;

const emptyBoard = (): Board => ({
  nextId: 1,
  rooms: [
    { id: "kitchen", name: "Kitchen", paint: "ochre" },
    { id: "living", name: "Living room", paint: "clay" },
    { id: "bedroom", name: "Bedroom", paint: "lilac" },
    { id: "bathroom", name: "Bathroom", paint: "teal" },
    { id: "hallway", name: "Hallway", paint: "putty" },
    { id: "garden", name: "Garden", paint: "fern" },
  ],
  cards: [],
});

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const MAX_ATTEMPTS = 8;

/**
 * Read, change, write if unchanged. Also retries thrown errors, because R2
 * rejects writes to one key that arrive faster than about one a second.
 */
async function mutate<T, R>(
  bucket: R2Bucket, key: string, initial: () => T, change: (doc: T) => R,
): Promise<{ doc: T; result: R; etag: string }> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 120 * attempt + Math.random() * 200));
    const current = await bucket.get(key);
    const doc = current ? await current.json<T>() : initial();
    const result = change(doc); // An HttpError thrown here is final and must escape.
    const onlyIf = current
      ? { etagMatches: current.etag }
      : new Headers({ "if-none-match": "*" });
    try {
      const saved = await bucket.put(key, JSON.stringify(doc), {
        onlyIf, httpMetadata: { contentType: "application/json" },
      });
      if (saved) return { doc, result, etag: saved.etag };
    } catch (error) {
      console.warn("R2 write failed, retrying", key, error);
    }
  }
  throw new HttpError(503, "The board is busy. Try again in a moment.");
}

export async function readBoard(bucket: R2Bucket): Promise<{ board: Board; etag: string }> {
  const object = await bucket.get(BOARD);
  if (!object) return { board: emptyBoard(), etag: "empty" };
  return { board: await object.json<Board>(), etag: object.etag };
}

export const boardEtag = async (bucket: R2Bucket) => (await bucket.head(BOARD))?.etag ?? "empty";

export const changeBoard = <R>(bucket: R2Bucket, change: (board: Board) => R) =>
  mutate(bucket, BOARD, emptyBoard, change);

export async function readThread(bucket: R2Bucket, id: string): Promise<Thread> {
  const object = await bucket.get(threadKey(id));
  return object ? object.json<Thread>() : { entries: [] };
}

export const changeThread = <R>(bucket: R2Bucket, id: string, change: (thread: Thread) => R) =>
  mutate<Thread, R>(bucket, threadKey(id), () => ({ entries: [] }), change);

const emptyPlan = (): Plan => ({ mockups: [], mood: [], space: null, todos: [], versions: [] });

export async function readPlan(bucket: R2Bucket, id: string): Promise<Plan> {
  const object = await bucket.get(planKey(id));
  return object ? upgradePlan(await object.json<Plan>()) : emptyPlan();
}

export const changePlan = <R>(bucket: R2Bucket, id: string, change: (plan: Plan) => R) =>
  mutate(bucket, planKey(id), emptyPlan, (plan) => {
    Object.assign(plan, upgradePlan(plan));
    return change(plan);
  });

export async function deleteCardFiles(bucket: R2Bucket, id: string): Promise<void> {
  await bucket.delete([threadKey(id), planKey(id)]);
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: mediaPrefix(id), cursor });
    if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
