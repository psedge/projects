import type { Board, Image, PinChoice, Plan, Reaction, Section, Space, Status, Thread, Todo } from "../shared/types";

export class ApiError extends Error {}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body && !(body instanceof Blob) ? { "content-type": "application/json" } : undefined,
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Could not reach the board. Check your connection.");
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(data.error ?? `The server answered ${response.status}.`);
  }
  return response.json() as Promise<T>;
}

type Changed = { board: Board };
type Made = { board: Board; id: string };
type Planned = { board: Board; plan: Plan };
type Posted = { board: Board; thread: Thread };

export type CardInput = { title: string; roomId: string; points: number; status: Status };
export type CardPatch = Partial<{ title: string; description: string; roomId: string; points: number; blockedReason: string }>;

let etag = "";
export const api = {
  /** Resolves to null when nothing changed since the last call. */
  async board(): Promise<Board | null> {
    const response = await fetch("/api/board", { headers: etag ? { "if-none-match": etag } : {} }).catch(() => {
      throw new ApiError("Could not reach the board. Check your connection.");
    });
    if (response.status === 304) return null;
    if (response.status === 403) throw new ApiError("Your IP address is no longer on the allow list.");
    if (!response.ok) throw new ApiError(`The server answered ${response.status}.`);
    etag = response.headers.get("etag") ?? "";
    return response.json() as Promise<Board>;
  },
  addCard: (card: CardInput) => send<Made>("POST", "/api/cards", card),
  patchCard: (id: string, patch: CardPatch) => send<Changed>("PATCH", `/api/cards/${id}`, patch),
  moveCard: (id: string, status: Status, beforeId: string | null) =>
    send<Changed>("POST", `/api/cards/${id}/move`, { status, beforeId }),
  deleteCard: (id: string) => send<Changed>("DELETE", `/api/cards/${id}`),
  thread: (id: string) => send<Thread>("GET", `/api/cards/${id}/thread`),
  upload: (id: string, file: Blob) => send<{ key: string }>("POST", `/api/cards/${id}/media`, file),
  comment: (id: string, comment: { author: string; body: string; images: Image[] }) =>
    send<Posted>("POST", `/api/cards/${id}/comments`, comment),
  deleteComment: (id: string, commentId: string) => send<Posted>("DELETE", `/api/cards/${id}/comments/${commentId}`),
  plan: (id: string) => send<Plan>("GET", `/api/cards/${id}/plan`),
  addPictures: (id: string, section: Section, images: Image[]) => send<Planned>("POST", `/api/cards/${id}/pictures`, { section, images }),
  deletePicture: (id: string, pictureId: string) => send<Planned>("DELETE", `/api/cards/${id}/pictures/${pictureId}`),
  markPicture: (id: string, pictureId: string, mark: Partial<Record<Reaction, boolean>> & { note?: string }) =>
    send<Planned>("PATCH", `/api/cards/${id}/pictures/${pictureId}`, mark),
  addTodo: (id: string, todo: Todo) => send<Planned>("POST", `/api/cards/${id}/todos`, todo),
  patchTodo: (id: string, todoId: string, patch: Partial<Pick<Todo, "text" | "done">>) => send<Planned>("PATCH", `/api/cards/${id}/todos/${todoId}`, patch),
  deleteTodo: (id: string, todoId: string) => send<Planned>("DELETE", `/api/cards/${id}/todos/${todoId}`),
  pull: (id: string, url: string) => send<Planned | { choices: PinChoice[] }>("POST", `/api/cards/${id}/pins`, { url }),
  take: (id: string, pin: PinChoice) => send<Planned>("POST", `/api/cards/${id}/pins`, pin),
  saveSpace: (id: string, space: Space) => send<Planned>("PUT", `/api/cards/${id}/space`, space),
  addRoom: (name: string) => send<Made>("POST", "/api/rooms", { name }),
  patchRoom: (id: string, patch: { name?: string; paint?: string }) => send<Changed>("PATCH", `/api/rooms/${id}`, patch),
  deleteRoom: (id: string) => send<Changed>("DELETE", `/api/rooms/${id}`),
};
